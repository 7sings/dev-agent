import type { ChatOptions, LLMClient } from './llm.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { Message } from '../types.js';
import type { ChatCompletionMessage, ChatCompletionMessageToolCall } from 'openai/resources';
import type { ContextManager } from './context-manager.js';
import { isNonNegativeInteger, isPositiveInteger, isValidDelay, retry, TimeoutError, withTimeout } from '../utils/reliability.js';
import { APIConnectionError, APIError } from 'openai';
import { positiveInteger } from 'openai/lib/responses/responses-websocket-lane.mjs';

export interface AgentOptions {
    maxIterations?: number;
    /** 整个 Agent 任务的取消信号 */
    signal?: AbortSignal;

    /** 单次 LLM 请求超时 */
    llmTimeoutMs?: number;

    /** LLM 请求最大重试次数 */
    llmMaxRetries?: number;

    /** 单次工具执行超时 */
    toolTimeoutMs?: number;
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



function shouldRetryLLMError(error: unknown): boolean {
    // TODO 1:
    // 判断是否为自研 TimeoutError
    if (error instanceof TimeoutError) {
        return true;
    }

    // TODO 2:
    // 判断是否为 SDK APIConnectionError
    if (error instanceof APIConnectionError) {
        return true;
    }

    // TODO 3:
    // 判断是否为 SDK APIError
    // 根据 status 决定是否重试
    if (error instanceof APIError) {
        const { status } = error;

        if (status === undefined) {
            return false;
        }

        return status === 408 ||
            status === 429 ||
            (status >= 500 && status < 600);
    }


    // TODO 4:
    // 其他未知异常默认不重试

    return false;
}


export class AgentRuntime {
    constructor(
        private readonly llm: LLMClient,
        private readonly registry: ToolRegistry,
        private readonly contextManager?: ContextManager,

    ) { }

    private async executeToolCall(
        toolCall: ChatCompletionMessageToolCall,
        config: {
            timeoutMs: number;
            /** 整个agent的外部signal */
            signal?: AbortSignal;
        }
    ): Promise<Message> {
        // TODO 1: 校验 toolCall.type
        if (toolCall.type !== 'function') {
            throw new Error(`Unexpected tool call type: ${toolCall.type}`);
        }
        const { timeoutMs, signal: externalSignal } = config;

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
            const rawResult = await withTimeout(internalSignal => this.registry.execute(name, args, internalSignal), {
                timeoutMs,
                signal: externalSignal
            });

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
            externalSignal?.throwIfAborted();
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

        // TODO 1:
        // 解构 AgentOptions，设置默认值
        const { maxIterations = 10, llmTimeoutMs = 60000, llmMaxRetries = 2, toolTimeoutMs = 10000, signal: externalSignal } = options;
        // TODO 2:
        // 保留 maxIterations 校验
        // 增加 llmTimeoutMs 校验
        // 增加 llmMaxRetries 校验
        // 增加 toolTimeoutMs 校验
        if (!isPositiveInteger(maxIterations)) {
            throw new Error(`Invalid maxIterations: ${maxIterations}`);
        }

        if (!isValidDelay(llmTimeoutMs)) {
            throw new Error(`Invalid llmTimeoutMs: ${llmTimeoutMs}`)
        }

        if (!isNonNegativeInteger(llmMaxRetries)) {
            throw new Error(`Invalid llmMaxRetries: ${llmMaxRetries}`);
        }

        if (!isValidDelay(toolTimeoutMs)) {
            throw new Error(`Invalid toolTimeoutMs: ${toolTimeoutMs}`);
        }
        externalSignal?.throwIfAborted();

        let toolCalls = 0;


        // TODO 2: 创建独立的工作上下文
        const tempMessages: Message[] = [...messages];

        // TODO 3: 获取 Tool Schemas
        const tools = this.registry.getSchemas();


        for (let i = 0; i < maxIterations; i++) {
            externalSignal?.throwIfAborted();

            // TODO 4: 初始化工具调用次数统计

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
            const assistantMessage = await this.completeWithReliability({
                messages: contextResult?.messages ?? tempMessages,
                tools,
                toolChoice: 'auto'
            }, {
                timeoutMs: llmTimeoutMs,
                maxRetries: llmMaxRetries,
                signal: externalSignal
            });

            externalSignal?.throwIfAborted();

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
                externalSignal?.throwIfAborted();
                const toolMessage = await this.executeToolCall(toolCall, {
                    timeoutMs: toolTimeoutMs,
                    signal: externalSignal
                });
                externalSignal?.throwIfAborted();

                tempMessages.push(toolMessage);
                //   更新工具调用次数
                toolCalls++;
            }

        }

        // TODO 9: 达到最大迭代次数，抛出异常
        throw new Error(`Max iterations reached: ${maxIterations}`);
    }


    private async completeWithReliability(
        options: ChatOptions,
        config: {
            timeoutMs: number;
            maxRetries: number;
            signal?: AbortSignal;
        }
    ): Promise<ChatCompletionMessage> {

        // TODO 1:
        // 解构 config
        const { timeoutMs, maxRetries, signal: externalSignal } = config;

        // TODO 2:
        // 使用 retry 包装 withTimeout
        return retry(() => withTimeout(internalSignal => {
            return this.llm.complete({
                ...options,
                signal: internalSignal,
                maxRetries: 0
            })
        }, {
            timeoutMs,
            signal: externalSignal
        }), {
            maxRetries,
            initialDelayMs: 500,
            maxDelayMs: 5000,
            signal: externalSignal,
            shouldRetry: shouldRetryLLMError,
        })
    }


}