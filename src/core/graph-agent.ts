
import {
    StateSchema,
    ReducedValue,
    StateGraph,
    START,
    END,
} from '@langchain/langgraph';

import type {
    ChatCompletionTool,
} from 'openai/resources';

import type {
    LangGraphRunnableConfig,
} from '@langchain/langgraph';

import type {
    ChatCompletionMessageToolCall,
} from 'openai/resources';

import type {
    ToolExecutionResult,
} from './agent.js';
import {
    completeWithReliability,
    createActiveToolSet,
    executeToolCall,
    extractDiscoveredToolNames,
    FINALIZATION_PROMPT,
    resolveAgentOptions,
} from './agent-support.js';

import { z } from 'zod';

import type { Message } from '../types.js';

import type {
    ChatCompletionMessage,
} from 'openai/resources';

import type {
    AgentOptions,
    AgentResult,
    AgentRunner,
} from './agent.js';

import type { LLMClient } from './llm.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ContextManager } from './context-manager.js';
import { ActiveToolSet } from '../tools/active-tool-set.js';
import type { AgentEventHandler } from './agent-events.js';

const RuntimeContextSchema = z.object({
    llmTimeoutMs: z.number().int().positive(),
    llmMaxRetries: z.number().int().nonnegative(),
    toolTimeoutMs: z.number().int().positive(),
    onEvent: z.custom<AgentEventHandler>(
        value => typeof value === 'function'
    ).optional(),

});

type RuntimeContext = z.infer<
    typeof RuntimeContextSchema
>;

type NodeConfig =
    LangGraphRunnableConfig<RuntimeContext>;

const AgentState = new StateSchema({

    // messages: Message[]
    // 使用 ReducedValue
    // 更新时将新消息追加到原数组
    // 默认值为 []
    messages: new ReducedValue(z.array(z.custom<Message>()).default(() => []),
        {
            reducer: (current, update) =>
                [...current, ...update],
        }),


    // iterations: number
    // 使用 ReducedValue 累加
    // 默认值为 0
    iterations: new ReducedValue(z.number().default(0),
        {
            reducer: (current, update) => current + update,
        }),


    // toolCalls: number
    // 使用 ReducedValue 累加
    // 默认值为 0
    toolCalls: new ReducedValue(z.number().default(0),
        {
            reducer: (current, update) => current + update,
        }),


    // response: ChatCompletionMessage
    // 普通覆盖字段，初始为 undefined
    response: z.custom<ChatCompletionMessage>().optional(),


    // maxIterations: number
    // 正整数，默认值为 10
    maxIterations: z.number().int().positive().default(10),


    // content: string
    // 可选字段，用来保存最终答案
    content: z.string().optional(),

    // 当前 Run 中已激活的工具名称
    activeToolNames: z.array(z.string()).default(() => []),

    // 当前 Round 实际暴露的工具名称
    roundToolNames: z.array(z.string()).default(() => []),

    reserveFinalIteration: z.boolean().default(false),
});

type State = typeof AgentState.State;


export class GraphAgentRuntime implements AgentRunner {
    private readonly graph: ReturnType<
        GraphAgentRuntime['buildGraph']
    >;
    constructor(
        private readonly llm: LLMClient,
        private readonly registry: ToolRegistry,
        private readonly contextManager?: ContextManager,
    ) {
        this.graph = this.buildGraph();

    }


    private buildGraph() {
        return new StateGraph(
            AgentState,
            RuntimeContextSchema
        )
            .addNode(
                'callModel',
                this.callModel.bind(this)
            )
            .addNode('executeTools', this.executeTools.bind(this))
            .addNode('finalizeSuccess', this.finalizeSuccess.bind(this))
            .addNode('finalizeFailure', this.finalizeFailure.bind(this))


            // 注册 executeTools
            // 注册 finalizeSuccess
            // 注册 finalizeFailure

            .addEdge(START, 'callModel')


            // callModel 条件路由：
            //
            // tools   -> executeTools
            // success -> finalizeSuccess
            .addConditionalEdges('callModel', this.routeModel.bind(this), {
                'tools': 'executeTools',
                'success': 'finalizeSuccess'
            })


            // executeTools 条件路由：
            //
            // continue  -> callModel
            // exhausted -> finalizeFailure
            .addConditionalEdges('executeTools', this.routeTools.bind(this), {
                'continue': 'callModel',
                'exhausted': 'finalizeFailure',
            })


            // 两个 finalize 节点连接 END
            .addEdge('finalizeFailure', END)
            .addEdge('finalizeSuccess', END)

            .compile();
    }


    private async callModel(
        state: State,
        config: NodeConfig,
    ): Promise<Partial<State>> {
        const { context, signal } = config;

        // 获取 config.context
        // 如果不存在，抛出异常
        // 'Missing runtime context'
        if (!context) {
            throw new Error('Missing runtime context');
        }


        // 检查 config.signal 是否已取消
        signal?.throwIfAborted();
        const isFinalIteration = state.reserveFinalIteration && state.iterations === state.maxIterations - 1;

        // 输出模型调用轮次
        // [Agent] Iteration N
        console.log(`[Agent] Iteration ${state.iterations + 1}`);
        // 根据 state.activeToolNames
        // 获取本轮实际暴露的 Tool Schema
        const requestMessages: Message[] = isFinalIteration
            ? [
                {
                    role: 'system',
                    content: FINALIZATION_PROMPT,
                },
                ...state.messages,
            ]
            : state.messages;
        const tools = isFinalIteration
            ? []
            : this.registry.getSchemas(state.activeToolNames);
        console.log(
            '[Active Tools]',
            tools
                .filter(tool => tool.type === 'function')
                .map(tool => tool.function.name)
        );

        // 根据 tools 提取工具名称
        // 创建本轮执行快照
        const roundToolNames: string[] = tools.filter(tool => tool.type === 'function').map(tool => tool.function.name);

        // 如果 contextManager 存在，
        // 调用 prepare(state.messages, context.tools)
        const contextResult = this.contextManager?.prepare(requestMessages, tools);
        //
        // 获取 contextResult


        // 如果 contextResult 存在，
        // 输出 estimatedInputTokens 和 removedTurns
        // 日志格式与旧 Runtime 保持一致
        if (contextResult) {
            const { estimatedInputTokens, removedTurns } = contextResult;
            console.log(
                `[Context] Estimated input: ${estimatedInputTokens}, removed turns: ${removedTurns}`
            );
        }

        const { onEvent } = context;
        const iteration = state.iterations + 1;
        onEvent?.({
            type: 'model_start',
            iteration,
        });


        // 调用 this.llm.complete()
        //
        // messages: 裁剪后的消息或完整消息
        // tools: context.tools
        // toolChoice: 'auto'
        // signal: config.signal
        // maxRetries: 0
        //
        // 获取 assistantMessage
        const assistantMessage = await completeWithReliability(
            this.llm,
            {
                messages: contextResult?.messages ?? requestMessages,
                ...(isFinalIteration
                    ? {}
                    : { tools, toolChoice: 'auto' as const }),
            },
            {
                timeoutMs: context.llmTimeoutMs,
                maxRetries: context.llmMaxRetries,
                signal,
                onTextDelta: onEvent
                    ? delta => onEvent({
                        type: 'text_delta',
                        iteration,
                        delta,
                    })
                    : undefined,
            }
        );


        // 再次检查取消信号
        signal?.throwIfAborted();
        onEvent?.({
            type: 'model_end',
            iteration,
            hasToolCalls: Boolean(assistantMessage.tool_calls?.length),
        });
        signal?.throwIfAborted();

        if (isFinalIteration && assistantMessage.tool_calls?.length) {
            throw new Error('Tool calls are not allowed in final iteration');
        }


        // 返回 State 增量
        //
        // messages: 追加 assistantMessage
        // response: 保存完整 assistantMessage
        // iterations: 累加 1
        return {
            messages: [assistantMessage],
            response: assistantMessage,
            iterations: 1,
            roundToolNames
        }
    }


    async run(
        messages: Message[],
        options: AgentOptions = {},
    ): Promise<AgentResult> {
        const {
            maxIterations = 10,
            llmTimeoutMs = 60000,
            llmMaxRetries = 2,
            toolTimeoutMs = 10000,
            signal,
            reserveFinalIteration = false
        } = resolveAgentOptions(options);



        // 检查 signal 是否取消
        signal?.throwIfAborted();

        // 创建 ActiveToolSet
        // 使用 options.initialActiveTools
        const toolSet = createActiveToolSet(
            this.registry,
            options.initialActiveTools
        );

        // 获取初始激活名称
        const activeToolNames = toolSet.list();

        // 计算 recursionLimit
        // maxIterations * 2 + 5
        // 确保计算结果仍为安全整数
        const recursionLimit = maxIterations * 2 + 5;
        if (!Number.isSafeInteger(recursionLimit)) {
            throw new Error(
                `Invalid recursionLimit: ${recursionLimit}`
            );
        }

        // 调用 this.graph.invoke()
        //
        // 初始 State：
        // messages
        // maxIterations
        //
        // Config：
        // context
        // signal
        // recursionLimit
        let result;
        try {
            result = await this.graph.invoke({
                messages,
                maxIterations,
                activeToolNames,
                reserveFinalIteration
            }, {
                context: {
                    llmTimeoutMs,
                    llmMaxRetries,
                    toolTimeoutMs,
                    onEvent: options.onEvent,
                },
                signal,
                recursionLimit,
            })
        } catch (error) {
            signal?.throwIfAborted();
            throw error;
        }

        signal?.throwIfAborted();


        // 校验最终 result.content
        // 如果不存在或为空字符串，
        // 抛出 'No content in assistant message'
        if (!result.content) {
            throw new Error('No content in assistant message');
        }

        // 返回 AgentResult
        //
        // content
        // messages
        // iterations
        // toolCalls
        return {
            content: result.content,
            messages: result.messages,
            iterations: result.iterations,
            toolCalls: result.toolCalls
        }
    }

    private async executeTools(
        state: State,
        config: NodeConfig,
    ): Promise<Partial<State>> {
        const { context, signal } = config;


        // 校验 Runtime Context 存在
        // 否则抛出 Missing runtime context
        if (!context) {
            throw new Error('Missing runtime context');
        }


        // 检查取消信号
        signal?.throwIfAborted();


        // 从 state.response 获取 tool_calls
        // 如果不存在或者数组为空，
        // 抛出异常：
        // 'No tool calls to execute'
        const toolCalls = state.response?.tool_calls;
        if (!toolCalls || toolCalls.length === 0) {
            throw new Error('No tool calls to execute');
        }


        const activeToolSet = new ActiveToolSet(
            state.activeToolNames
        );

        const activeNames: ReadonlySet<string> = new Set(
            state.roundToolNames
        );

        const toolMessages: Message[] = [];

        // 使用 for...of 串行遍历 toolCalls
        //
        // 每次执行前：
        // 检查 signal
        //
        // 执行：
        // await this.executeToolCall(toolCall, signal)
        //
        // 每次执行后：
        // 再次检查 signal
        //
        // 将 toolMessage 加入 toolMessages
        for (const toolCall of toolCalls) {
            signal?.throwIfAborted();
            const toolMessage = await executeToolCall(
                this.registry,
                toolCall,
                {

                    // timeoutMs 从 Runtime Context 获取
                    timeoutMs: context.toolTimeoutMs,

                    // signal 从 NodeConfig 获取
                    signal: config.signal,
                    activeNames
                },
            );
            signal?.throwIfAborted();
            // 判断是否为 search_tools
            if (toolCall.type === 'function' && toolCall.function.name === 'search_tools') {
                const discoveryNames = extractDiscoveredToolNames(this.registry, toolMessage.content);
                activeToolSet.activate(discoveryNames);
            }
            // 提取发现的工具名称

            // 更新 activeToolSet
            toolMessages.push(toolMessage);
        }


        // 返回 State 增量
        //
        // messages: 本次产生的所有 Tool Message
        // toolCalls: 本次实际完成的工具调用数量
        //
        // 不要更新 iterations
        // 不要更新 response
        return {
            messages: toolMessages,
            toolCalls: toolMessages.length,
            activeToolNames: activeToolSet.list()
        }
    }


    private routeModel(
        state: State,
    ): 'tools' | 'success' {
        const { response } = state;

        // 如果 response 不存在，
        // 抛出异常 'Response is missing'
        if (!response) {
            throw new Error('Response is missing');
        }


        // 如果 response.tool_calls 存在且非空，
        // 返回 'tools'
        if (response.tool_calls?.length) {
            return 'tools';
        }


        // 否则返回 'success'
        return 'success';
    }


    private routeTools(
        state: State,
    ): 'continue' | 'exhausted' {
        const { iterations, maxIterations } = state;

        // 如果 iterations >= maxIterations，
        // 返回 'exhausted'
        if (iterations >= maxIterations) {
            return 'exhausted';
        }

        // 否则返回 'continue'
        return 'continue';
    }


    private finalizeSuccess(
        state: State,
    ): Partial<State> {
        const { response } = state;

        // 检查 state.response?.content
        //
        // 如果不存在或为空字符串，
        // 抛出异常：
        // 'No content in assistant message'
        if (!response?.content) {
            throw new Error('No content in assistant message');
        }


        // 返回 content 字段的更新
        return {
            content: response.content
        }
    }
    private finalizeFailure(state: State): never {
        throw new Error(
            `Max iterations reached: ${state.maxIterations}`
        );
    }


}

