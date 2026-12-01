import { z } from 'zod';
import { stat } from 'node:fs/promises';

import { defineTool } from './define-tool';
import { resolveSafePath } from '../utils/safe-path';
import { spawn } from 'node:child_process';
import { isPositiveInteger } from '../utils/reliability';
import { relative } from 'node:path';
import { runRipgrep } from '../utils/ripgrep';

type SearchCodeArgs = z.output<
    typeof searchCodeParameters
>;

interface SearchMatch {
    path: string;
    line: number;
    text: string;
}

interface SearchCodeResult {
    matches: SearchMatch[];
    truncated: boolean;
}

const ALLOWED_EXTENSIONS = [
    'ts',
    'tsx',
    'js',
    'jsx',
    'json',
    'md',
];

const SENSITIVE_NAMES = [
    'credentials.json',
    'secrets.json',
    'service-account.json',
    '.env',
    '.env.*'
];

export const searchCodeParameters = z.strictObject({
    // TODO 1:
    // query：非空白字符串，最大长度 200
    // 禁止 NUL、换行和回车字符
    query: z.string()
        .regex(/\S/)
        .max(200)
        .refine(
            value => !/[\0\n\r]/.test(value),
            'Query cannot contain NUL or newline characters'
        ),

    // TODO 2:
    // path：非空白字符串，默认 src
    path: z.string()
        .regex(/\S/)
        .refine(value => !value.includes('\0'))
        .default('src'),
    // TODO 3:
    // ignoreCase：boolean，默认 false
    ignoreCase: z.boolean().default(false),
    // TODO 4:
    // maxResults：整数，范围 1~100，默认 30
    maxResults: z.int().min(1).max(100).default(30).describe('Maximum number of matching lines to return')
});

export const ripgrepMatchSchema = z.object({
    type: z.literal('match'),
    data: z.object({
        // TODO
        path: z.object({
            text: z.string().nonempty()
        }),
        lines: z.object({
            text: z.string()
        }),
        line_number: z.int().positive()

    }),
});

export function buildRipgrepArgs(
    args: SearchCodeArgs,
    safePath: string
): string[] {
    // TODO 5:
    // 构造固定参数：
    // JSON 输出、字面量搜索、
    // 禁止外部配置、不跟随链接、
    // 最大文件大小 64K
    const { query, ignoreCase } = args;
    const fixedArgs = [
        '--json',
        '--fixed-strings',
        '--no-config',
        '--no-follow',
        '--max-filesize=64K',
    ];

    // TODO 6:
    // 根据 ignoreCase 添加对应参数
    ignoreCase && fixedArgs.push('--ignore-case');

    // TODO 7:
    // 根据 ALLOWED_EXTENSIONS 添加 glob 白名单
    fixedArgs.push(
        '--iglob',
        `*.{${ALLOWED_EXTENSIONS.join(',')}}`
    );
    // TODO 8:
    // 添加敏感文件排除规则
    // 包括 .env 和 .env.*
    for (const fileName of SENSITIVE_NAMES) {
        fixedArgs.push('--iglob', `!${fileName}`)
    }
    // TODO 9:
    // 添加 -- 分隔符、query、safePath
    fixedArgs.push('--');
    fixedArgs.push(query);
    fixedArgs.push(safePath);
    // TODO 10:
    // 返回完整参数数组
    return fixedArgs;
}

export function parseRipgrepOutput(
    stdout: string,
    maxResults: number
): SearchCodeResult {
    // TODO 1:
    // 校验 maxResults 为 1~100 的安全整数
    if (maxResults < 1 || maxResults > 100 || !Number.isSafeInteger(maxResults)) {
        throw new Error(`Invalid maxResults: ${maxResults}`);
    }
    const matches: SearchMatch[] = [];

    let truncated = false;

    // TODO 2:
    // 将 stdout 按行拆分
    const lines = stdout.split('\n');

    // TODO 3:
    // 遍历每一行
    // 跳过空白行
    // 使用 JSON.parse 解析事件
    for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        // TODO 4:
        // 忽略非 match 事件
        if (event?.type !== 'match') {
            continue;
        }
        // TODO 5:
        // 校验 match 事件的数据结构
        // data.path.text 为非空字符串
        // data.lines.text 为字符串
        // data.line_number 为正安全整数
        const { data } = ripgrepMatchSchema.parse(event);
        // TODO 6:
        // 检查全局结果数量限制
        // 发现额外的有效 match 时
        // 将 truncated 设置为 true 并结束遍历
        if (matches.length >= maxResults) {
            truncated = true;
            break;
        }
        // TODO 7:
        // 将路径转换为项目相对路径
        // 移除代码行末尾的换行符
        // 构造 SearchMatch 并添加到 matches
        const searchMatch: SearchMatch = {
            line: data.line_number,
            text: data.lines.text.replace(/\r?\n$/, ''),
            path: relative(process.cwd(), data.path.text)

        };
        matches.push(searchMatch);
    }

    return {
        matches,
        truncated,
    };
}

export const searchCodeTool = defineTool({
    name: 'search_code',

    // TODO 1:
    // 编写工具描述，让 LLM 知道：
    // 这是一个字面量代码搜索工具
    // 仅允许搜索 src 目录及其子目录
    // 返回匹配文件、行号和代码内容
    // 结果可能被截断
    description: 'Search for literal text in source files under src. ' +
        'Returns matching file paths, line numbers, and code snippets. ' +
        'Use this tool to locate relevant code before reading entire files. ' +
        'Results may be truncated.',

    parameters: searchCodeParameters,

    async execute(args, signal): Promise<SearchCodeResult> {
        // TODO 2:
        // 解构参数
        const { path, maxResults } = args;
        // TODO 3:
        // 检查取消
        signal?.throwIfAborted();
        // 使用 resolveSafePath 校验搜索路径
        const safePath = await resolveSafePath(path);
        // TODO 4:
        // 检查取消
        signal?.throwIfAborted();
        // 使用 stat 判断是否为目录
        const stats = await stat(safePath);
        // TODO 5:
        // 检查取消
        signal?.throwIfAborted();
        // 如果不是目录，抛出 Error
        if (!stats.isDirectory()) {
            throw new Error('The path is not a valid directory!');
        }
        // 使用 buildRipgrepArgs 构造参数
        const ripgrepArgs = buildRipgrepArgs(args, safePath);
        // TODO 6:
        // 调用 runRipgrep
        // 传递 signal
        // 使用默认输出预算
        const result = await runRipgrep(ripgrepArgs, {
            signal
        })

        // TODO 7:
        // 检查取消
        signal?.throwIfAborted();
        // TODO 8:
        // 使用 parseRipgrepOutput 解析结果
        const codeResult = parseRipgrepOutput(result.stdout, maxResults);
        // 返回 SearchCodeResult
        return codeResult;
    },
});
