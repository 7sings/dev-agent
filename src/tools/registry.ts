import type { Tool } from './types.js';
import type {
    ChatCompletionTool,
} from 'openai/resources/chat/completions';

export class ToolRegistry {
    private readonly tools = new Map<string, Tool>();

    register(tool: Tool): void {
        // TODO: 检查工具是否已经注册
        if (this.tools.has(tool.name)) {
            throw new Error(`Tool with name "${tool.name}" is already registered.`);
        }

        // TODO: 检查名称与 schema 是否一致
        if (tool.name !== tool.schema?.function?.name) {
            throw new Error(`Tool name "${tool.name}" does not match schema function name "${tool.schema.function.name}".`);
        }

        // TODO: 注册工具
        this.tools.set(tool.name, tool);
    }

    get(name: string): Tool | undefined {
        // TODO: 根据名称获取工具
        return this.tools.get(name);
    }

    getSchemas(): ChatCompletionTool[] {
        // TODO: 返回所有工具的 schema
        return Array.from(this.tools.values()).map((tool) => tool.schema);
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
}