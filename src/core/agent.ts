import type { LLMClient } from './llm.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { Message } from '../types.js';
import type { ChatCompletionMessageToolCall } from 'openai/resources';
import type { ContextManager, ContextResult } from './context-manager.js';

export interface AgentOptions {
    maxIterations?: number;
}

export interface AgentResult {
    content: string;
    messages: Message[];
    iterations?: number;
    toolCalls?: number;
}

export type ToolExecutionResult =
    | {
        success: true;
        data: unknown;
    }
    | {
        success: false;
        error: string;
    };

export class AgentRuntime {
    constructor(
        private readonly llm: LLMClient,
        private readonly registry: ToolRegistry,
        private readonly contextManager?: ContextManager,

    ) { }

    private async executeToolCall(
        toolCall: ChatCompletionMessageToolCall
    ): Promise<Message> {
        // TODO 1: 校验 toolCall.type
        if (toolCall.type !== 'function') {
            throw new Error(`Unexpected tool call type: ${toolCall.type}`);
        }
        // TODO 2: 获取 name 和 rawArgs
        const { name, arguments: rawArgs } = toolCall.function;
        console.log(
            `[Tool Call] ${name}`,
            rawArgs
        );
        let content: string;
        try {
            // TODO 3: try catch
            //   解析参数
            const args: unknown = JSON.parse(rawArgs);
            //   执行工具
            const rawResult = await this.registry.execute(name, args);

            //   序列化结果
            const serializedData = JSON.stringify(rawResult);
            if (serializedData === undefined) {
                throw new Error(`No result from tool: ${name}`);
            }
            const result: ToolExecutionResult = {
                success: true,
                data: JSON.parse(serializedData),
            }
            content = JSON.stringify(result);
        } catch (error) {
            const result: ToolExecutionResult = {
                success: false,
                error: (error instanceof Error ? error.message : String(error)),
            };
            content = JSON.stringify(result);

        }
        return {
            role: 'tool',
            content,
            tool_call_id: toolCall.id
        }
    }

    async run(
        messages: Message[],
        options: AgentOptions = {}
    ): Promise<AgentResult> {

        const { maxIterations = 10 } = options;
        let toolCalls = 0;
        // TODO 1: 校验 maxIterations
        if (!Number.isSafeInteger(maxIterations) || maxIterations <= 0) {
            throw new Error(`Invalid maxIterations: ${maxIterations}`);
        }

        // TODO 2: 创建独立的工作上下文
        const tempMessages: Message[] = [...messages];

        // TODO 3: 获取 Tool Schemas
        const tools = this.registry.getSchemas();

        // TODO 4: 初始化工具调用次数统计

        for (let i = 0; i < maxIterations; i++) {
            console.log(`[Agent] Iteration ${i + 1}`);
            // 如果存在 contextManager，
            // 调用 prepare(tempMessages, tools)
            const contextResult = this.contextManager?.prepare(tempMessages, tools);

            // 输出上下文估算统计
            // estimatedInputTokens、removedTurns
            if (contextResult) {
                console.log(`[Context] Estimated input: ${contextResult.estimatedInputTokens}, removed turns: ${contextResult.removedTurns}`)

            }


            // TODO 2:
            // 获取实际需要发送给 LLM 的消息
            // 如果没有 contextManager，则使用 tempMessages
            const assistantMessage = await this.llm.complete({
                messages: contextResult?.messages ?? tempMessages,
                tools,
                toolChoice: 'auto'
            });

            // TODO 6: 保存完整 assistant message
            tempMessages.push(assistantMessage);

            // TODO 7: 判断是否存在 tool_calls
            // 如果不存在：
            //   校验 content
            //   返回 AgentResult
            if (!assistantMessage.tool_calls?.length) {
                const content = assistantMessage.content;
                if (!content) {
                    throw new Error('No content in assistant message');
                }
                return {
                    content,
                    messages: tempMessages,
                    iterations: i + 1,
                    toolCalls: toolCalls
                };
            }

            // TODO 8: 遍历 tool_calls
            for (const toolCall of assistantMessage.tool_calls) {
                // TODO 8.1: 校验工具类型
                const toolMessage = await this.executeToolCall(toolCall);

                tempMessages.push(toolMessage);
                //   更新工具调用次数
                toolCalls++;
            }

        }

        // TODO 9: 达到最大迭代次数，抛出异常
        throw new Error(`Max iterations reached: ${maxIterations}`);
    }
}