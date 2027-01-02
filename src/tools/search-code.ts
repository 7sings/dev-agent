import type { Workspace } from '../core/workspace.js';
import { z } from 'zod';
import { stat } from 'node:fs/promises';

import { defineTool } from './define-tool';
import { resolveSourcePath } from './source-path.js';
import {
    isReadableTextFile, isWorkspaceAccessAllowed, READ_EXTENSIONS, workspaceExclusionGlobs,
} from '../core/workspace-policy.js';
import { relative, resolve } from 'node:path';
import { isPathInside } from '../utils/safe-path.js';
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

const searchPath = z.string()
    .regex(/\S/)
    .refine(value => !value.includes('\0'));

export const searchCodeParameters = z.strictObject({

    // query：非空白字符串，最大长度 200
    // 禁止 NUL、换行和回车字符
    query: z.string()
        .regex(/\S/)
        .max(200)
        .refine(
            value => !/[\0\n\r]/.test(value),
            'Query cannot contain NUL or newline characters'
        ),


    path: searchPath.default('src'),

    // ignoreCase：boolean，默认 false
    ignoreCase: z.boolean().default(false),

    // maxResults：整数，范围 1~100，默认 30
    maxResults: z.int().min(1).max(100).default(30).describe('Maximum number of matching lines to return')
});

export const ripgrepMatchSchema = z.object({
    type: z.literal('match'),
    data: z.object({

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


    // 根据 ignoreCase 添加对应参数
    if (ignoreCase) {
        fixedArgs.push('--ignore-case');
    }


    // 排除项放在类型白名单之后，避免被后面的包含规则覆盖。
    fixedArgs.push('--iglob', `*.{${READ_EXTENSIONS.join(',')}}`);
    for (const glob of workspaceExclusionGlobs()) {
        fixedArgs.push('--iglob', '!' + glob);
    }

    // 添加 -- 分隔符、query、safePath
    fixedArgs.push('--');
    fixedArgs.push(query);
    fixedArgs.push(safePath);

    // 返回完整参数数组
    return fixedArgs;
}

export function parseRipgrepOutput(
    stdout: string,
    maxResults: number,
    root = process.cwd(),
): SearchCodeResult {

    // 校验 maxResults 为 1~100 的安全整数
    if (maxResults < 1 || maxResults > 100 || !Number.isSafeInteger(maxResults)) {
        throw new Error(`Invalid maxResults: ${maxResults}`);
    }
    const matches: SearchMatch[] = [];

    let truncated = false;


    // 将 stdout 按行拆分
    const lines = stdout.split('\n');


    // 遍历每一行
    // 跳过空白行
    // 使用 JSON.parse 解析事件
    for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);

        // 忽略非 match 事件
        if (event?.type !== 'match') {
            continue;
        }

        // 校验 match 事件的数据结构
        // data.path.text 为非空字符串
        // data.lines.text 为字符串
        // data.line_number 为正安全整数
        const { data } = ripgrepMatchSchema.parse(event);

        const target = resolve(root, data.path.text);
        if (!isPathInside(root, target)) continue;
        const filePath = relative(root, target);
        if (!isWorkspaceAccessAllowed(filePath, 'read') || !isReadableTextFile(filePath)) continue;

        // 检查全局结果数量限制
        // 发现额外的有效 match 时
        // 将 truncated 设置为 true 并结束遍历
        if (matches.length >= maxResults) {
            truncated = true;
            break;
        }

        // 将路径转换为项目相对路径
        // 移除代码行末尾的换行符
        // 构造 SearchMatch 并添加到 matches
        const searchMatch: SearchMatch = {
            line: data.line_number,
            text: data.lines.text.replace(/\r?\n$/, ''),
            path: filePath,

        };
        matches.push(searchMatch);
    }

    return {
        matches,
        truncated,
    };
}

export function createSearchCodeTool(workspace?: Workspace) {
    return defineTool({
        name: 'search_code',
        description: (workspace
            ? 'Search for literal text in the workspace. Defaults to the workspace root. '
            : 'Search for literal text in source files under src. ') +
            'Returns matching file paths, line numbers, and code snippets. Results may be truncated.',
        parameters: workspace
            ? searchCodeParameters.extend({ path: searchPath.default('.') })
            : searchCodeParameters,
        permission: 'allow',
        readOnly: true,

        async execute(args, { signal } = {}): Promise<SearchCodeResult> {
            signal?.throwIfAborted();
            const safePath = await resolveSourcePath(args.path, workspace);
            signal?.throwIfAborted();
            if (!(await stat(safePath)).isDirectory()) {
                throw new Error('The path is not a valid directory!');
            }
            signal?.throwIfAborted();
            const result = await runRipgrep(buildRipgrepArgs(args, safePath), { signal });
            signal?.throwIfAborted();
            return parseRipgrepOutput(result.stdout, args.maxResults, workspace?.root);
        },
    });
}

export const searchCodeTool = createSearchCodeTool();
