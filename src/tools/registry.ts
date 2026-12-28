import type { Tool, ToolExecutionContext } from './types.js';
import type {
    ChatCompletionTool,
} from 'openai/resources/chat/completions';

export class ToolRegistry {
    private readonly tools = new Map<string, Tool>();
    register(tool: Tool): void {
        this.registerBatch([tool]);

    }

    get(name: string): Tool | undefined {
        // 根据名称获取工具
        return this.tools.get(name);
    }

    getSchemas(
        names?: readonly string[]
    ): ChatCompletionTool[] {
        // 未传入 names 时，保持原有行为
        if (names === undefined) {
            return this.getTools().map(tool => tool.schema);
        }
        if (!names.length) {
            return [];
        }
        // 传入 names 时，按名称查找对应工具
        const added = new Set<string>();
        const res: ChatCompletionTool[] = [];
        for (const name of names) {
            const tool = this.tools.get(name);
            // 对重复名称去重
            if (added.has(name)) {
                continue;
            }
            // 跳过不存在的工具
            if (!tool) {
                continue;
            }
            res.push(tool.schema);
            added.add(name);
        }
        // 返回对应的 Schema
        return res;
    }

    async execute(
        name: string,
        args: unknown,
        context?: ToolExecutionContext
    ): Promise<unknown> {
        context?.signal?.throwIfAborted();
        // 查找工具
        const tool = this.tools.get(name);
        // 处理工具不存在的情况
        if (!tool) {
            throw new Error(`Tool with name "${name}" is not registered.`);
        }
        // 执行工具并返回结果
        if (context?.approval && context.approval.toolName !== name) {
            throw new Error('Approval does not match the requested tool.');
        }
        return tool.execute(args, context);
    }

    getTools(): Tool[] {
        return [...this.tools.values()];
    }

    registerBatch(tools: readonly Tool[]): void {
        const preparedNames = new Set();
        for (const tool of tools) {
            if (this.tools.has(tool.name)) {
                throw new Error(`Tool with name "${tool.name}" is already registered.`);
            }
            const schemaName = tool.schema?.function?.name;

            if (tool.name !== schemaName) {
                throw new Error(
                    `Tool name "${tool.name}" does not match schema function name "${schemaName}".`
                );
            }
            if (preparedNames.has(tool.name)) {
                throw new Error(`Same tool ${tool.name} exist in params tool list`)
            }
            preparedNames.add(tool.name);
        }

        tools.forEach(tool => {
            this.tools.set(tool.name, tool);
        })
    }

    unregister(name: string): boolean {
        return this.tools.delete(name);
    }
}