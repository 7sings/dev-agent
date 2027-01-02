import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { z } from 'zod';
import { parseThinkingEnv } from '../core/reasoning.js';
import type { LLMConfig } from '../types.js';

export const configPath = join(homedir(), 'dev-agent.jsonc');
const template = `{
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
  "maxIterations": 20,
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

const schema = z.strictObject({
    defaultModel: z.string(),
    models: z.array(profile).min(1),
    maxIterations: z.int().positive().default(20),
    llmTimeoutMs: z.int().positive().max(2147483647).default(180000),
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

export function resolveModel(item: Profile, env = process.env): LLMConfig | undefined {
    const variable = /^\$\{([A-Za-z_]\w*)\}$/.exec(item.apiKey)?.[1];
    const apiKey = variable ? env[variable]?.trim() : item.apiKey;
    if (!apiKey) return undefined;
    return { model: item.model, baseURL: item.baseURL, apiKey,
        ...(item.thinking ? { thinking: { type: item.thinking } } : {}) };
}
