import type { Tool } from './types.js';
import type {
    ChatCompletionTool,
} from 'openai/resources/chat/completions';

export class ToolRegistry {
    private readonly tools = new Map<string, Tool>();
    register(tool: Tool): void {
        this.registerBatch([tool]);

    }

    get(name: string): Tool | undefined {
        // TODO: 根据名称获取工具
        return this.tools.get(name);
    }

    getSchemas(
        names?: readonly string[]
    ): ChatCompletionTool[] {
        // TODO 1：未传入 names 时，保持原有行为
        if (names === undefined) {
            return this.getTools().map(tool => tool.schema);
        }
        if (!names.length) {
            return [];
        }
        // TODO 2：传入 names 时，按名称查找对应工具
        const added = new Set<string>();
        const res: ChatCompletionTool[] = [];
        for (const name of names) {
            const tool = this.tools.get(name);
            // TODO 4：对重复名称去重
            if (added.has(name)) {
                continue;
            }
            // TODO 3：跳过不存在的工具
            if (!tool) {
                continue;
            }
            res.push(tool.schema);
            added.add(name);
        }
        // TODO 5：返回对应的 Schema
        return res;
    }

    async execute(
        name: string,
        args: unknown,
        signal?: AbortSignal
    ): Promise<unknown> {
        signal?.throwIfAborted();
        // TODO: 查找工具
        const tool = this.tools.get(name);
        // TODO: 处理工具不存在的情况
        if (!tool) {
            throw new Error(`Tool with name "${name}" is not registered.`);
        }
        // TODO: 执行工具并返回结果
        return tool.execute(args, signal);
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