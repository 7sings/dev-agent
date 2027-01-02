import type { ToolRegistry } from './registry';
import { z } from 'zod';
import { defineTool } from './define-tool';
export interface ToolSearchResult {
    name: string;
    description: string;
}

export function searchTools(
    registry: ToolRegistry,
    query: string,
    limit = 10
): ToolSearchResult[] {
    // 对 query 进行 trim 和小写转换
    const q = query.trim().toLowerCase();
    if (!q) {
        return [];
    }

    // 按空白字符拆分关键词，并去重

    const words = new Set(q.split(/\s+/));
    // 获取 registry 中的所有工具
    const tools = registry.getTools();

    const candidates: (ToolSearchResult & { score: number })[] = [];
    // 匹配工具名称或 description
    // description 可以通过 tool.schema.function.description 获取
    for (const tool of tools) {


        // 遍历所有工具，计算相关性分数


        const { name, description = '' } = tool.schema.function;
        const normalizedName = name.toLowerCase();
        const normalizedDescription = description.toLowerCase();
        // 只返回 name 和 description
        let score = 0;
        if (q === normalizedName) {
            score += 10;
        }
        for (const word of words) {
            if (normalizedName.includes(word)) {
                score += 3;
                continue;
            }
            if (normalizedDescription.includes(word)) {
                score += 1;
            }
        }
        if (score > 0) {
            candidates.push({ name, description, score });
        }
    }

    return candidates.sort((a, b) => b.score - a.score).slice(0, limit).map(item => ({ name: item.name, description: item.description }));
}

export function createSearchToolsTool(
    registry: ToolRegistry
) {
    return defineTool({
        name: 'search_tools',

        description:
            'Search available tools by name or description. ' +
            'Discovered tools can become available in the next round.',

        parameters: z.strictObject({
            // 定义 query
            // 定义 limit
            query: z.string().trim().min(1).max(200),
            limit: z.int().min(1).max(20).default(10)
        }),

        permission: 'allow',
        readOnly: true,


        async execute(args, { signal } = {}) {
            const { query, limit } = args;
            // 检查取消信号
            signal?.throwIfAborted();

            // 调用 searchTools()
            const result = searchTools(registry, query, limit);

            // 返回搜索结果
            return {
                tools: result,
            };
        },
    });
}