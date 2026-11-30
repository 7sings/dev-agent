import { z } from 'zod';
import type { Tool } from './types.js';
import type { ChatCompletionFunctionTool } from 'openai/resources';

export interface ToolDefinition<
    TSchema extends z.ZodObject
> {
    name: string;

    description: string;

    parameters: TSchema;

    execute(
        args: z.output<TSchema>,
        signal?: AbortSignal
    ): Promise<unknown>;
}

export function defineTool<
    TSchema extends z.ZodObject
>(
    definition: ToolDefinition<TSchema>
): Tool {
    const { name, description, parameters } = definition;
    // TODO 1:
    // 将 Zod Schema 转换为 JSON Schema
    // 注意使用 io: 'input'
    const paramSchema = z.toJSONSchema(
        parameters,
        { io: 'input' }
    );
    // TODO 2:
    // 构造符合 ChatCompletionFunctionTool 协议的 schema
    const schema: ChatCompletionFunctionTool = {
        type: 'function',
        function: {
            name,
            description,
            parameters: paramSchema
        }
    };
    // TODO 3:
    // 返回符合 Tool 接口的对象
    return {
        name,
        schema,
        async execute(args: unknown, signal?: AbortSignal) {
            signal?.throwIfAborted();
            const safeArgs = parameters.parse(args);
            return definition.execute(safeArgs, signal);
        }
    }

}