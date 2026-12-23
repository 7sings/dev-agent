import type { ChatOptions, LLMClient } from './llm.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { Message } from '../types.js';
import type { ChatCompletionMessage, ChatCompletionMessageToolCall } from 'openai/resources';
import type { ContextManager } from './context-manager.js';
import { isNonNegativeInteger, isPositiveInteger, isValidDelay, retry, TimeoutError, withTimeout } from '../utils/reliability.js';
import { APIConnectionError, APIError } from 'openai';
import {
    completeWithReliability,
    executeToolCall,
    resolveAgentOptions,
    createActiveToolSet,
    extractDiscoveredToolNames,
    FINALIZATION_PROMPT,
} from './agent-support.js';
import type { AgentEventHandler } from './agent-events.js';
export interface AgentRunner {
    // TODO:
    // 定义 run 方法
    // 参数 messages: Message[]
    // 可选参数 options: AgentOptions
    // 返回 Promise<AgentResult>
    run(messages: Message[], options?: AgentOptions): Promise<AgentResult>;
}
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

    initialActiveTools?: readonly string[];

    reserveFinalIteration?: boolean;

    onEvent?: AgentEventHandler;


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






export class AgentRuntime implements AgentRunner {
    constructor(
        private readonly llm: LLMClient,
        private readonly registry: ToolRegistry,
        private readonly contextManager?: ContextManager,

    ) { }

    async run(
        messages: Message[],
        options: AgentOptions = {}
    ): Promise<AgentResult> {

        // TODO 1:
        // 解构 AgentOptions，设置默认值
        const {
            maxIterations,
            llmTimeoutMs,
            llmMaxRetries,
            toolTimeoutMs,
            signal: externalSignal,
            reserveFinalIteration
        } = resolveAgentOptions(options);
        const { onEvent } = options;

        externalSignal?.throwIfAborted();

        let toolCalls = 0;


        // TODO 2: 创建独立的工作上下文
        const tempMessages: Message[] = [...messages];

        // TODO 3: 获取 Tool Schemas
        const activeToolSet = createActiveToolSet(
            this.registry,
            options.initialActiveTools
        );


        for (let i = 0; i < maxIterations; i++) {
            const isFinalIteration =
                reserveFinalIteration &&
                i === maxIterations - 1;
            // TODO 1：获取当前激活工具名称
            const names = activeToolSet.list();

            // TODO 2：通过 registry.getSchemas(names)
            // 获取本轮实际暴露的 Schema
            const tools = isFinalIteration ? [] : this.registry.getSchemas(names);

            // TODO 3：根据实际暴露的 Schema
            // 创建本轮独立的 ReadonlySet<string> 快照
            // 创建本轮执行快照
            const activeNames: ReadonlySet<string> = new Set(
                tools
                    .filter(tool => tool.type === 'function')
                    .map(tool => tool.function.name)
            );
            console.log(
                '[Active Tools]',
                tools
                    .filter(tool => tool.type === 'function')
                    .map(tool => tool.function.name)
            );
            externalSignal?.throwIfAborted();

            // TODO 4: 初始化工具调用次数统计

            console.log(`[Agent] Iteration ${i + 1}`);
            // 如果存在 contextManager，
            // 调用 prepare(tempMessages, tools)
            const requestMessages: Message[] = isFinalIteration
                ? [
                    {
                        role: 'system',
                        content: FINALIZATION_PROMPT,
                    },
                    ...tempMessages,
                ]
                : tempMessages;
            const contextResult = this.contextManager?.prepare(requestMessages, tools);

            // 输出上下文估算统计
            // estimatedInputTokens、removedTurns
            if (contextResult) {
                console.log(`[Context] Estimated input: ${contextResult.estimatedInputTokens}, removed turns: ${contextResult.removedTurns}`)

            }
            const iteration = i + 1;

            onEvent?.({
                type: 'model_start',
                iteration,
            });

            // TODO 2:
            // 获取实际需要发送给 LLM 的消息
            // 如果没有 contextManager，则使用 tempMessages
            const assistantMessage = await completeWithReliability(this.llm, {
                messages: contextResult?.messages ?? requestMessages,

                ...(isFinalIteration
                    ? {}
                    : { tools, toolChoice: 'auto' as const }),

            }, {
                timeoutMs: llmTimeoutMs,
                maxRetries: llmMaxRetries,
                signal: externalSignal,
                onTextDelta: onEvent
                    ? delta => onEvent({
                        type: 'text_delta',
                        iteration,
                        delta,
                    })
                    : undefined,
            });

            externalSignal?.throwIfAborted();
            onEvent?.({
                type: 'model_end',
                iteration,
                hasToolCalls: Boolean(assistantMessage.tool_calls?.length),
            });
            externalSignal?.throwIfAborted();

            if (isFinalIteration && assistantMessage.tool_calls?.length) {
                throw new Error('Tool calls are not allowed in final iteration');
            }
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

                // TODO 1：调用 executeToolCall()
                // 增加本轮 activeNames 快照
                const toolMessage = await executeToolCall(
                    this.registry,
                    toolCall,
                    {
                        timeoutMs: toolTimeoutMs,
                        signal: externalSignal,
                        activeNames

                    }
                );


                // TODO 2：检查取消信号
                externalSignal?.throwIfAborted();

                // TODO 3：如果执行的是可信的 search_tools，
                // 使用 extractDiscoveredToolNames()
                // 提取发现的工具名称
                if (
                    toolCall.type === 'function' &&
                    toolCall.function.name === 'search_tools'

                ) {
                    const discoveredNames = extractDiscoveredToolNames(
                        this.registry,
                        toolMessage.content
                    );
                    // TODO 4：通过 activeToolSet.activate()
                    // 激活发现的工具
                    activeToolSet.activate(discoveredNames);
                }

                // TODO 5：保留原有消息追加和计数逻辑

                tempMessages.push(toolMessage);
                //   更新工具调用次数
                toolCalls++;
            }

        }

        // TODO 9: 达到最大迭代次数，抛出异常
        throw new Error(`Max iterations reached: ${maxIterations}`);
    }





}