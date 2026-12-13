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
    // TODO 1：对 query 进行 trim 和小写转换
    const q = query.trim().toLowerCase();
    if (!q) {
        return [];
    }
    // TODO 2：获取 registry 中的所有工具
    const tools = registry.getTools();

    const res: ToolSearchResult[] = [];
    // TODO 3：匹配工具名称或 description
    // description 可以通过 tool.schema.function.description 获取
    for (const tool of tools) {
        // TODO 4：截取前 limit 条结果

        if (res.length >= limit) {
            break;
        }

        const { name, description = '' } = tool.schema.function;
        // TODO 5：只返回 name 和 description
        if (name.toLowerCase().includes(q) || description.toLowerCase().includes(q)) {
            res.push({
                name,
                description
            })
        }
    }




    return res;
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
            // TODO 1：定义 query
            // TODO 2：定义 limit
            query: z.string().trim().min(1).max(200),
            limit: z.int().min(1).max(20).default(10)
        }),

        async execute(args, signal) {
            const { query, limit } = args;
            // TODO 3：检查取消信号
            signal?.throwIfAborted();

            // TODO 4：调用 searchTools()
            const result = searchTools(registry, query, limit);

            // TODO 5：返回搜索结果
            return {
                tools: result,
            };
        },
    });
}