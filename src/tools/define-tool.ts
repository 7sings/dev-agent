import { z } from 'zod';
import type { Tool, ToolExecutionContext, ToolPermission } from './types.js';
import type { ChatCompletionFunctionTool } from 'openai/resources';

export interface ToolDefinition<
    TSchema extends z.ZodObject
> {
    name: string;

    description: string;

    parameters: TSchema;

    permission?: ToolPermission;

    readOnly?: boolean;

    execute(
        args: z.output<TSchema>,
        context?: ToolExecutionContext
    ): Promise<unknown>;
}

export function defineTool<
    TSchema extends z.ZodObject
>(
    definition: ToolDefinition<TSchema>
): Tool {
    const { name, description, parameters, permission, readOnly } = definition;

    // 将 Zod Schema 转换为 JSON Schema
    // 注意使用 io: 'input'
    const paramSchema = z.toJSONSchema(
        parameters,
        { io: 'input' }
    );

    // 构造符合 ChatCompletionFunctionTool 协议的 schema
    const schema: ChatCompletionFunctionTool = {
        type: 'function',
        function: {
            name,
            description,
            parameters: paramSchema
        }
    };

    // 返回符合 Tool 接口的对象
    return {
        name,
        schema,
        permission,
        ...(readOnly ? { readOnly } : {}),
        async execute(args: unknown, context?: ToolExecutionContext) {
            context?.signal?.throwIfAborted();
            const safeArgs = parameters.parse(args);
            return definition.execute(safeArgs, context);
        }
    }

}