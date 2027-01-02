import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { z } from 'zod';
import { parseThinkingEnv } from '../core/reasoning.js';
import type { LLMConfig } from '../types.js';

export const configPath = join(homedir(), 'dev-agent.jsonc');
export const template = `{
  // /model 切换本次会话。修改 defaultModel 可永久更改默认值。
  "defaultModel": "flash",
  "models": [
    {
      "name": "flash",
      "model": "deepseek-v4-flash",
      "baseURL": "https://api.deepseek.com",
      // 推荐设置同名环境变量。也可以把整个占位符替换为自己的 API Key。
      "apiKey": "\${DEEPSEEK_API_KEY}"
    },
    {
      "name": "pro",
      "model": "deepseek-v4-pro",
      "baseURL": "https://api.deepseek.com",
      "apiKey": "\${DEEPSEEK_API_KEY}"
    }
  ],
  // 相对路径以启动目录为基准。read 只读，create 可新建，write 还可编辑，写入仍需审批。
  "workspace": ".",
  "fileAccess": "read",
  "maxIterations": 20,
  "maxRepeatedToolCalls": 2,
  "reserveFinalIteration": false,
  "llmMaxRetries": 2,
  "toolTimeoutMs": 10000,
  "maxToolConcurrency": 4,
  "noColor": false,
  "context": {
    "contextWindow": 327680,
    "reservedOutputTokens": 40960,
    "safetyMargin": 20480,
    "maxToolOutputLength": 16384,
    "maxToolContentLength": 4096
  },
  // 启用后会将指定目录下的代码发送给 Embedding 服务。默认使用本机 Ollama。
  "rag": {
    "enabled": false,
    "directory": "src",
    "baseURL": "http://127.0.0.1:11434/v1",
    "model": "bge-m3",
    "apiKey": "ollama",
    "modelId": "",
    "topK": 3,
    "chunkSize": 1200,
    "overlap": 100,
    "maxFiles": 1000,
    "maxFileSize": 65536,
    "maxTotalBytes": 10485760,
    "cache": true,
    "rebuild": false,
    "timeoutMs": 180000
  },
  "llmTimeoutMs": 180000,
  "trace": false,
  "autoReview": false
}
`;

const profile = z.strictObject({
    name: z.string().regex(/^(?!\d+$)[\w.-]+$/),
    model: z.string().trim().regex(/^\S+$/),
    baseURL: z.url({ protocol: /^https?$/ }).refine(value => {
        const url = new URL(value);
        return !url.username && !url.password && !url.search && !url.hash;
    }),
    apiKey: z.string().trim().min(1),
    thinking: z.enum(['enabled', 'disabled']).optional(),
});
export type Profile = z.infer<typeof profile>;

const timeout = z.int().positive().max(2147483647);
const context = z.strictObject({
    contextWindow: z.int().positive().default(327680),
    reservedOutputTokens: z.int().nonnegative().default(40960),
    safetyMargin: z.int().nonnegative().default(20480),
    maxToolOutputLength: z.int().nonnegative().default(16384),
    maxToolContentLength: z.int().nonnegative().default(4096),
}).refine(c => c.contextWindow > c.reservedOutputTokens + c.safetyMargin);

const rag = z.strictObject({
    enabled: z.boolean().default(false),
    directory: z.string().trim().min(1).default('src'),
    baseURL: profile.shape.baseURL.default('http://127.0.0.1:11434/v1'),
    model: profile.shape.model.default('bge-m3'),
    apiKey: profile.shape.apiKey.default('ollama'),
    modelId: z.string().default(''),
    topK: z.int().min(1).max(5).default(3),
    chunkSize: z.int().positive().default(1200),
    overlap: z.int().nonnegative().default(100),
    maxFiles: z.int().positive().default(1000),
    maxFileSize: z.int().positive().default(65536),
    maxTotalBytes: z.int().positive().default(10485760),
    cache: z.boolean().default(true),
    rebuild: z.boolean().default(false),
    timeoutMs: timeout.default(180000),
}).refine(r => r.overlap < r.chunkSize);
export type RagSettings = z.infer<typeof rag>;

const schema = z.strictObject({
    workspace: z.string().trim().min(1).default('.'),
    fileAccess: z.enum(['read', 'create', 'write']).default('read'),
    maxRepeatedToolCalls: z.int().positive().default(2),
    reserveFinalIteration: z.boolean().default(false),
    llmMaxRetries: z.int().nonnegative().default(2),
    toolTimeoutMs: timeout.default(10000),
    maxToolConcurrency: z.int().positive().default(4),
    noColor: z.boolean().default(false),
    context: context.prefault({}),
    rag: rag.prefault({}),
    defaultModel: z.string(),
    models: z.array(profile).min(1),
    maxIterations: z.int().positive().default(20),
    llmTimeoutMs: timeout.default(180000),
    trace: z.boolean().default(false),
    autoReview: z.boolean().default(false),
});

export function parseConfig(raw: string, env: NodeJS.ProcessEnv) {
    const parsed = ts.parseConfigFileTextToJson('dev-agent.jsonc', raw);
    if (parsed.error) throw new Error(`JSONC 语法错误，位置 ${parsed.error.start ?? 0}`);
    const result = schema.safeParse(parsed.config);
    if (!result.success) {
        const key = result.error.issues[0]?.path.join('.') || '根对象';
        throw new Error(`配置格式错误，请检查 ${key}`);
    }
    const settings = result.data;
    if (env.RAG_EXPERIMENT !== undefined) settings.rag.enabled = env.RAG_EXPERIMENT === '1';
    if (env.RAG_MODEL_ID) settings.rag.modelId = env.RAG_MODEL_ID;
    const names = new Set(settings.models.map(item => item.name));
    if (names.size !== settings.models.length || names.has('env')) {
        throw new Error('模型名称不能重复，env 为保留名称');
    }
    if (!names.has(settings.defaultModel)) throw new Error('defaultModel 未匹配到模型名称');

    // 环境变量作为完整的独立配置，避免跨供应商复用密钥。
    if (env.LLM_MODEL && env.LLM_BASE_URL && env.LLM_API_KEY) {
        const legacy = profile.safeParse({
            name: 'env', model: env.LLM_MODEL, baseURL: env.LLM_BASE_URL,
            apiKey: env.LLM_API_KEY, thinking: parseThinkingEnv(env.LLM_THINKING)?.type,
        });
        if (!legacy.success) throw new Error('请检查 LLM_MODEL、LLM_BASE_URL 和 LLM_API_KEY');
        settings.models.unshift(legacy.data);
        settings.defaultModel = 'env';
    }
    return settings;
}

export async function loadConfig(path = configPath, env = process.env) {
    try {
        await writeFile(path, template, { flag: 'wx', mode: 0o600 });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    return parseConfig(await readFile(path, 'utf8'), env);
}

export function selectProfile(models: Profile[], choice: string) {
    return /^\d+$/.test(choice) ? models[Number(choice) - 1] : models.find(m => m.name === choice);
}

export function resolveApiKey(item: { apiKey: string }, env = process.env) {
    const variable = /^\$\{([A-Za-z_]\w*)\}$/.exec(item.apiKey)?.[1];
    return variable ? env[variable]?.trim() : item.apiKey;
}

export function resolveModel(item: Profile, env = process.env): LLMConfig | undefined {
    const apiKey = resolveApiKey(item, env);
    if (!apiKey) return undefined;
    return { model: item.model, baseURL: item.baseURL, apiKey,
        ...(item.thinking ? { thinking: { type: item.thinking } } : {}) };
}
