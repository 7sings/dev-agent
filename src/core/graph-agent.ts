
import {
    StateSchema,
    ReducedValue,
    StateGraph,
    START,
    END,
    interrupt,
    isInterrupted,
    INTERRUPT,
    Command,
} from '@langchain/langgraph';

import type {
    ChatCompletionMessageFunctionToolCall,
    ChatCompletionTool,
} from 'openai/resources';

import type {
    LangGraphRunnableConfig,
} from '@langchain/langgraph';

import type {
    ChatCompletionMessageToolCall,
} from 'openai/resources';

import type {
    AgentRunOutcome,
    ResumableAgentRunner,
    ResumeOptions,
    TaskConfig,
    ToolExecutionResult,
} from './agent.js';
import {
    completeWithReliability,
    createActiveToolSet,
    createFailedToolMessage,
    executeToolCall,
    extractDiscoveredToolNames,
    FINALIZATION_PROMPT,
    resolveAgentOptions,
    type ResolvedAgentOptions,
    type ToolMessage,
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
import { prepareMessagesForModel } from './reasoning.js';
import {
    buildToolCallSignature,
    checkDuplicateToolCall,
    reduceToolCallCounts,
    runWithConcurrency,
    type ToolCallCounts,
    type ToolCallCountsUpdate,
} from './loop-detector.js';
import {
    summarizeUsageRecords,
    type TokenUsage,
    type UsageRecord,
} from './usage.js';
import { approvalRequestSchema, createPendingApproval, toExecutionApproval, validateApprovalResponse, type ApprovalDecision, type ApprovalRequest, type ApprovalResponse, type PendingApproval } from './approval.js';
import { evaluateToolPolicy, type ToolPolicyContext } from './tool-policy.js';
import { randomUUID } from 'node:crypto';
import { createApprovalAdapterRegistry, type ApprovalAdapterRegistry } from './approval-adapter.js';
import { guardApprovedTool } from './tool-guard.js';

import { MemorySaver } from '@langchain/langgraph';

const RuntimeContextSchema = z.object({
    llmTimeoutMs: z.number().int().positive(),
    llmMaxRetries: z.number().int().nonnegative(),
    toolTimeoutMs: z.number().int().positive(),
    maxToolConcurrency: z.number().int().positive(),
    maxRepeatedToolCalls: z.number().int().positive().optional(),
    policyContext: z.custom<ToolPolicyContext>(),
    artifactRoot: z.string().optional(),
    approvalAdapters: z.custom<ApprovalAdapterRegistry>().optional(),
    taskId: z.string().min(1),
    onEvent: z.custom<AgentEventHandler>(
        value => typeof value === 'function'
    ).optional(),

});

type RuntimeContext = z.infer<
    typeof RuntimeContextSchema
>;

type NodeConfig =
    LangGraphRunnableConfig<RuntimeContext>;


type ToolResults = Record<string, ToolMessage>;

type ToolResultsUpdate =
    | { type: 'merge'; results: ToolResults }
    | { type: 'reset' };

type GraphInvokeResult = Awaited<
    ReturnType<GraphAgentRuntime['graph']['invoke']>
>;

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

    // 每轮模型调用的实际用量与启发式估算（独立记录，缺失保留为 null）
    usageRecords: new ReducedValue<UsageRecord[], UsageRecord[]>(
        z.array(z.custom<UsageRecord>()).default(() => []),
        {
            inputSchema: z.array(z.custom<UsageRecord>()),
            reducer: (current, update) => [...current, ...update],
        },
    ),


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

    approvalRequest: z.custom<ApprovalRequest>()
        .nullable()
        .default(null),

    approvalDecisions: z.record(
        z.string(),
        z.custom<ApprovalDecision>()
    ).default(() => ({})),

    directToolCallIds: z.array(z.string()).default(() => []),

    // 记录工具调用规范化签名次数，用于检测重复工具调用循环；有写入变更时重置
    toolCallCounts: new ReducedValue<ToolCallCounts, ToolCallCountsUpdate>(
        z.record(z.string(), z.number()).default(() => ({})),
        {
            inputSchema: z.custom<ToolCallCountsUpdate>(),
            reducer: reduceToolCallCounts,
        },
    ),

    completedToolResults: new ReducedValue<
        ToolResults,
        ToolResultsUpdate
    >(
        z.record(
            z.string(),
            z.custom<ToolMessage>()
        ).default(() => ({})),
        {
            inputSchema: z.custom<ToolResultsUpdate>(),

            reducer: (current, update) => {
                if (update.type === 'reset') {
                    return {};
                } else {
                    const { results } = update;
                    for (const key of Object.keys(results)) {
                        if (Object.hasOwn(current, key)) {
                            throw new Error(`Duplicate tool call result: ${key}`);
                        }
                    }
                    return {
                        ...current,
                        ...results
                    }
                }
            },
        }
    ),
});

type State = typeof AgentState.State;
type StateUpdate = typeof AgentState.Update;


function isToolMessageSuccess(content: unknown): boolean {
    if (typeof content !== 'string') return false;
    try {
        const parsed: unknown = JSON.parse(content);
        return (
            typeof parsed === 'object' &&
            parsed !== null &&
            'success' in parsed &&
            parsed.success === true
        );
    } catch {
        return false;
    }
}

function assertFunctionCalls(
    calls: ChatCompletionMessageToolCall[],
    signal?: AbortSignal
): asserts calls is ChatCompletionMessageFunctionToolCall[] {
    const seen = new Set<string>();

    for (const call of calls) {
        signal?.throwIfAborted();

        if (call.type !== 'function') {
            throw new Error(`Invalid call type: ${call.type}`);
        }

        if (typeof call.id !== 'string' || !call.id.trim()) {
            throw new Error('Invalid tool call ID');
        }

        if (seen.has(call.id)) {
            throw new Error(`Duplicate tool call ID: ${call.id}`);
        }

        seen.add(call.id);
    }
}

// 只返回固定提示，避免把系统路径、模型原文或校验器输入泄露给模型和终端。
function createApprovalFailure(error: unknown): string {
    if (error instanceof SyntaxError) return '参数不是有效的 JSON。';
    if (error instanceof z.ZodError) return '需要且仅接受 fileName 和 content 两个字符串。';
    if (error instanceof RangeError && error.message === 'Content must not exceed 64 KiB in UTF-8.') {
        return '文件内容超过 64 KiB。';
    }
    if (error instanceof Error) {
        switch (error.message) {
            case 'Invalid fileName':
                return 'fileName 无效。路径段须以汉字、英文字母或数字开头，后续还允许 . _ -，每段最多 255 个 UTF-8 字节。';
            case 'Access to sensitive files is not allowed':
            case 'Workspace access denied':
                return '工作区策略禁止创建该文件。';
            case 'Target parent must be a directory without symbolic links':
                return '父目录必须为已有目录，不能经过符号链接。';
        }
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '工作区或父目录不存在。';
    }
    return '无法准备文件创建审批。';
}

export class GraphAgentRuntime implements ResumableAgentRunner {
    private readonly graph: ReturnType<
        GraphAgentRuntime['buildGraph']
    >;
    private readonly checkpointer = new MemorySaver();

    private readonly taskConfigs = new Map<string, TaskConfig>();

    private readonly resumingTasks = new Set<string>();
    constructor(
        private readonly llm: LLMClient,
        private readonly registry: ToolRegistry,
        private readonly contextManager?: ContextManager,
        private readonly artifactRoot?: string,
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
            .addNode('prepareTools', this.prepareTools.bind(this))
            .addNode('executeDirectTools', this.executeDirectTools.bind(this))
            .addNode('humanApproval', this.humanApproval.bind(this))
            .addNode('executeApprovedTools', this.executeApprovedTools.bind(this))
            .addNode('collectResults', this.collectResults.bind(this))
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
                'tools': 'prepareTools',
                'success': 'finalizeSuccess'
            })
            .addEdge('prepareTools', 'executeDirectTools')
            .addConditionalEdges('executeDirectTools', this.routeApproval.bind(this), {
                'direct': 'collectResults',
                'approval': 'humanApproval',
            })
            .addEdge('humanApproval', 'executeApprovedTools')
            .addEdge('executeApprovedTools', 'collectResults')
            .addConditionalEdges('collectResults', this.routeTools.bind(this), {
                'continue': 'callModel',
                'exhausted': 'finalizeFailure'
            })
            // 两个 finalize 节点连接 END
            .addEdge('finalizeFailure', END)
            .addEdge('finalizeSuccess', END)

            .compile({
                checkpointer: this.checkpointer,
            });
    }

    private createTaskConfig(
        options: ResolvedAgentOptions,
    ): TaskConfig {
        // 由你实现
        const {
            llmTimeoutMs = 60000,
            llmMaxRetries = 2,
            toolTimeoutMs = 10000,
            maxToolConcurrency = 4,
            maxRepeatedToolCalls,
        } = options;

        const taskId = randomUUID();
        const taskConfig: TaskConfig = {
            taskId,
            llmTimeoutMs,
            llmMaxRetries,
            toolTimeoutMs,
            maxToolConcurrency,
            ...(maxRepeatedToolCalls !== undefined ? { maxRepeatedToolCalls } : {}),
            artifactRoot: this.artifactRoot,
        };
        this.taskConfigs.set(taskId, taskConfig)
        return taskConfig;
    }

    private buildRuntimeContext(
        taskConfig: TaskConfig,
        options: ResumeOptions,
    ) {
        const {
            taskId,
            llmTimeoutMs,
            llmMaxRetries,
            toolTimeoutMs,
            maxToolConcurrency,
            maxRepeatedToolCalls,
            artifactRoot,
        } = taskConfig;
        const approvalAdapters = artifactRoot
            ? createApprovalAdapterRegistry(Object.freeze({ root: artifactRoot }))
            : undefined;

        return {
            approvalAdapters,
            llmTimeoutMs,
            llmMaxRetries,
            toolTimeoutMs,
            maxToolConcurrency,
            maxRepeatedToolCalls,
            onEvent: options.onEvent,
            policyContext: {
                deniedTools: new Set<string>(),
                approvableTools: new Set(Object.keys(approvalAdapters ?? {})),
                approvalRequiredTools: new Set(['create_file', 'edit_file']),
            },
            artifactRoot,
            taskId,
        } satisfies RuntimeContext;
    }


    private async callModel(
        state: State,
        config: NodeConfig,
    ): Promise<StateUpdate> {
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

        // 仅在当前用户轮次内保留 assistant.reasoning_content，历史轮次剥离后再估算上下文
        const modelMessages = prepareMessagesForModel(requestMessages);

        // 如果 contextManager 存在，
        // 调用 prepare(modelMessages, context.tools)
        const contextResult = this.contextManager?.prepare(modelMessages, tools);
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


        const estimatedInputTokens = contextResult?.estimatedInputTokens ?? null;
        let modelUsage: TokenUsage | null = null;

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
                messages: contextResult?.messages ?? modelMessages,
                ...(isFinalIteration
                    ? {}
                    : { tools, toolChoice: 'auto' as const }),
            },
            {
                timeoutMs: context.llmTimeoutMs,
                maxRetries: context.llmMaxRetries,
                signal,
                onRetry: attempt => onEvent?.({ type: 'model_retry', iteration, attempt }),
                onToolCallDelta: onEvent
                    ? (delta, attempt) => onEvent({
                        type: 'tool_call_delta',
                        iteration,
                        attempt,
                        delta,
                    })
                    : undefined,
                onTextDelta: onEvent
                    ? delta => onEvent({
                        type: 'text_delta',
                        iteration,
                        delta,
                    })
                    : undefined,
                onReasoningDelta: onEvent
                    ? delta => onEvent({
                        type: 'reasoning_delta',
                        iteration,
                        delta,
                    })
                    : undefined,
                onUsage: usage => {
                    modelUsage = usage;
                },
            }
        );


        // 再次检查取消信号
        signal?.throwIfAborted();
        onEvent?.({
            type: 'model_end',
            iteration,
            hasToolCalls: Boolean(assistantMessage.tool_calls?.length),
            ...(modelUsage ? { usage: modelUsage } : {}),
            ...(estimatedInputTokens !== null ? { estimatedInputTokens } : {}),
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
            roundToolNames,
            usageRecords: [{ usage: modelUsage, estimatedInputTokens }],
        }
    }


    async run(
        messages: Message[],
        options: AgentOptions = {},
    ): Promise<AgentResult> {
        const outcome = await this.start(messages, options);

        if (outcome.status === 'interrupted') {
            await this.cleanupTask(outcome.taskId); // 补上这行

            throw new Error('Approval required. Use start() and resume().');
        }

        return outcome.result;

    }

    private toRunOutcome(result: GraphInvokeResult, taskId: string): AgentRunOutcome {
        if (isInterrupted(result)) {
            const interrupts = result[INTERRUPT];

            if (interrupts.length !== 1) {
                throw new Error('Expected exactly one interrupt');
            }

            const approvalRequest = approvalRequestSchema.parse(
                interrupts[0]?.value
            );

            if (approvalRequest.taskId !== taskId) {
                throw new Error('Approval task ID mismatch');
            }

            return {
                status: 'interrupted',
                taskId: taskId,
                approvalRequest,
            };
        }



        // 校验最终 result.content
        // 如果不存在或为空字符串，
        // 抛出 'No content in assistant message'
        if (!result.content) {
            throw new Error('No content in assistant message');
        }

        const hasActualUsage = result.usageRecords.some(
            record => record.usage !== null,
        );
        return {
            taskId: taskId,
            status: 'completed',
            result: {
                content: result.content,
                messages: result.messages,
                iterations: result.iterations,
                toolCalls: result.toolCalls,
                ...(hasActualUsage
                    ? { usage: summarizeUsageRecords(result.usageRecords) }
                    : {}),
            }
        }
    }

    private async finalizeRun(
        result: GraphInvokeResult,
        taskId: string,
    ): Promise<AgentRunOutcome> {
        const outcome = this.toRunOutcome(result, taskId);

        if (outcome.status === 'completed') {
            await this.cleanupTask(taskId);
        }

        return outcome;
    }

    async start(
        messages: Message[],
        options: AgentOptions = {},
    ): Promise<AgentRunOutcome> {
        // 复用原有 run 的主体
        const resolvedOptions = resolveAgentOptions(options);
        const {
            maxIterations,
            signal,
            reserveFinalIteration = false,
        } = resolvedOptions;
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
        // 确保计算结果仍为安全整数
        const recursionLimit = maxIterations * 6 + 5;
        if (!Number.isSafeInteger(recursionLimit)) {
            throw new Error(
                `Invalid recursionLimit: ${recursionLimit}`
            );
        }

        let result;
        const taskConfig = this.createTaskConfig(resolvedOptions);

        try {

            result = await this.graph.invoke({
                messages,
                maxIterations,
                activeToolNames,
                reserveFinalIteration
            }, {
                configurable: {
                    thread_id: taskConfig.taskId,
                },
                context: this.buildRuntimeContext(
                    taskConfig,
                    options,
                ),
                signal,
                recursionLimit,
            })
            signal?.throwIfAborted();
            return await this.finalizeRun(result, taskConfig.taskId);
        } catch (error) {
            await this.cleanupTask(taskConfig.taskId)
            signal?.throwIfAborted();
            throw error;
        }



    }

    async resume(
        taskId: string,
        response: ApprovalResponse,
        options: ResumeOptions = {},
    ): Promise<AgentRunOutcome> {
        // 1. 检查取消信号
        const { signal } = options;
        signal?.throwIfAborted();
        // 2. 从 taskConfigs 获取原始任务配置
        const taskConfig = this.taskConfigs.get(taskId);
        if (!taskConfig) {
            throw new Error(`Task "${taskId}" not found.`);
        }
        // 3. 检查并获取执行锁
        if (this.resumingTasks.has(taskId)) {
            throw new Error(`Task "${taskId}" is already resuming.`);
        }

        this.resumingTasks.add(taskId);
        try {
            // 4. 通过 graph.getState 获取 checkpoint
            const snapshot = await this.graph.getState({
                configurable: {
                    thread_id: taskId,
                },
            });
            signal?.throwIfAborted();
            // 5. 确认当前任务确实处于审批暂停状态
            const isPendingApproval = snapshot.tasks.some(
                task =>
                    task.name === 'humanApproval' &&
                    task.interrupts.length > 0
            );

            if (!isPendingApproval) {
                throw new Error(`Task "${taskId}" is not awaiting approval.`);
            }
            // 6. 获取并校验 approvalRequest
            const request = approvalRequestSchema.parse(snapshot.values.approvalRequest);
            // 7. 调用 validateApprovalResponse
            validateApprovalResponse(request, response);
            // 8. 再次检查取消信号
            signal?.throwIfAborted();

            // 9. 构建 RuntimeContext，恢复执行
            const context = this.buildRuntimeContext(taskConfig, options);
            const config = {
                configurable: {
                    thread_id: taskConfig.taskId
                },
                context,
                signal,
                recursionLimit: snapshot.values.maxIterations * 6 + 5
            }
            try {
                const result = await this.graph.invoke(
                    new Command({ resume: response }),
                    config,
                );
                signal?.throwIfAborted();

                // 10. 处理执行结果（可能再次暂停）
                return await this.finalizeRun(result, taskId);
            } catch (error) {
                await this.cleanupTask(taskId);
                signal?.throwIfAborted();
                throw error;

            }
        } finally {
            // 11. 释放执行锁
            this.resumingTasks.delete(taskId);
        }
    }

    private async cleanupTask(taskId: string): Promise<void> {
        // 删除 taskConfigs 中的配置
        // 删除 checkpoint
        // 清理失败时记录警告
        try {
            this.taskConfigs.delete(taskId);
            await this.checkpointer.deleteThread(taskId);
        } catch (error) {
            console.warn(
                `Failed to clean up task "${taskId}":`,
                error,
            );
        }
    }

    async cancelTask(taskId: string): Promise<void> {
        // 1. 检查任务是否存在，不存在直接返回
        if (!this.taskConfigs.has(taskId)) {
            return;
        }
        // 2. 检查任务是否正在恢复
        //    如果正在恢复，抛出异常
        if (this.resumingTasks.has(taskId)) {
            throw new Error(`Task ${taskId} is resuming!`)
        }

        await this.cleanupTask(taskId);
        // 3. 复用 cleanupTask
    }

    private async prepareTools(
        state: State,
        config: NodeConfig,
    ): Promise<StateUpdate> {
        const { roundToolNames, response } = state;
        const { signal, context } = config;
        if (!context) {
            throw new Error('Missing runtime context');
        }
        const { approvalAdapters, policyContext, taskId } = context;
        const toolCalls = response?.tool_calls;

        if (!toolCalls || toolCalls.length === 0) {
            throw new Error('No tool calls to prepare');
        }

        const results = new Map<string, ToolMessage>();
        const pendingApprovalList: PendingApproval[] = [];
        const activeNames = new Set(roundToolNames);
        const directToolCallIds: string[] = [];
        assertFunctionCalls(toolCalls, signal);
        for (const call of toolCalls) {
            signal?.throwIfAborted();


            const { name, arguments: rawArgs } = call.function;
            // 检查激活状态
            if (!activeNames.has(name)) {
                results.set(
                    call.id,
                    createFailedToolMessage(
                        call.id,
                        `Tool is not active: ${name}`,
                    ),
                );
                continue;
            }
            // 查找工具
            const tool = this.registry.get(name);

            if (!tool) {
                results.set(
                    call.id,
                    createFailedToolMessage(
                        call.id,
                        `Tool "${name}" is not registered.`,
                    ),
                );
                continue;
            }
            // 执行 Policy 判断
            const policy = evaluateToolPolicy(
                tool,
                policyContext,
            );
            // 分类为 allow / ask / deny
            if (policy.kind === 'deny') {
                results.set(
                    call.id,
                    createFailedToolMessage(call.id, policy.reason),
                );
                continue;
            } else if (policy.kind === 'allow') {
                directToolCallIds.push(call.id);
            } else if (policy.kind === 'ask') {
                if (!approvalAdapters) {
                    results.set(
                        call.id,
                        createFailedToolMessage(
                            call.id,
                            `Approval is unavailable for tool "${name}".`,
                        ),
                    );
                    continue;
                }

                try {
                    const args: unknown = JSON.parse(rawArgs);

                    const approval = await createPendingApproval(
                        call.id,
                        name,
                        args,
                        approvalAdapters,
                    );

                    signal?.throwIfAborted();

                    pendingApprovalList.push(approval);
                } catch (error) {
                    signal?.throwIfAborted();
                    let reason = `Failed to prepare approval for tool "${name}".`;
                    if (name === 'create_file') {
                        const detail = createApprovalFailure(error);
                        console.warn('[create_file] 未进入审批，未写入。' + detail);
                        reason += ' ' + detail + ' 不要原样重试或擅自更换目标路径。';
                    }
                    results.set(call.id, createFailedToolMessage(call.id, reason));
                }
            }

        }
        return {
            directToolCallIds,
            approvalRequest: pendingApprovalList.length
                ? {
                    requestId: randomUUID(),
                    taskId,
                    pendingApprovalList,
                }
                : null,
            completedToolResults: {
                type: 'merge',
                results: Object.fromEntries(results),
            },
        };
    }

    private async executeDirectTools(
        state: State,
        config: NodeConfig,
    ): Promise<StateUpdate> {
        // 获取 context 和 signal
        const { context, signal } = config;
        // 校验 context 与取消信号
        if (!context) {
            throw new Error('Missing runtime context');
        }
        signal?.throwIfAborted();

        //  获取 toolCalls，调用 assertFunctionCalls
        const { response } = state;
        const toolCalls = response?.tool_calls;

        if (!toolCalls || toolCalls.length === 0) {
            throw new Error('No tool calls to execute');
        }
        assertFunctionCalls(toolCalls, signal);;
        // 初始化 activeToolSet 和 activeNames
        const activeToolSet = new ActiveToolSet(
            state.activeToolNames
        );

        const activeNames: ReadonlySet<string> = new Set(
            state.roundToolNames
        );
        // 初始化 directIds 和 results
        const directIds = new Set(state.directToolCallIds);

        const results = new Map<string, ToolMessage>();

        const {
            policyContext,
            toolTimeoutMs,
            maxToolConcurrency,
            maxRepeatedToolCalls,
            onEvent,
        } = context;

        // 本地副本用于同一批内也实时检测重复调用
        const seenCounts: ToolCallCounts = { ...state.toolCallCounts };
        const deltaCounts: ToolCallCounts = {};

        type ScheduledCall = {
            call: ChatCompletionMessageFunctionToolCall;
            readOnly: boolean;
        };
        const parallelCalls: ScheduledCall[] = [];
        const sequentialCalls: ScheduledCall[] = [];

        for (const call of toolCalls) {
            signal?.throwIfAborted();
            // 跳过不在 directIds 中的调用
            if (!directIds.has(call.id)) {
                continue;
            }
            const { name, arguments: rawArgs } = call.function;
            // 重新查找工具
            const tool = this.registry.get(name);
            if (!tool) {
                results.set(
                    call.id,
                    createFailedToolMessage(
                        call.id,
                        `Tool "${name}" is not registered.`,
                    ),
                );
                continue;
            }
            const policy = evaluateToolPolicy(
                tool,
                policyContext,
            );
            // 非 allow 生成失败消息并 continue
            if (policy.kind !== 'allow') {
                const reason = policy.kind === 'ask'
                    ? `Tool "${name}" now requires approval. Please retry the operation.`
                    : policy.reason;

                results.set(
                    call.id,
                    createFailedToolMessage(call.id, reason),
                );
                continue;
            }

            if (maxRepeatedToolCalls !== undefined) {
                const signature = buildToolCallSignature(name, rawArgs);
                const check = checkDuplicateToolCall(
                    seenCounts,
                    name,
                    signature,
                    maxRepeatedToolCalls,
                );
                if (check.blocked) {
                    console.warn(`[LoopDetector] Blocked repeated call: ${name} (#${check.count})`);
                    results.set(
                        call.id,
                        createFailedToolMessage(
                            call.id,
                            check.reason ?? `Duplicate tool call detected: "${name}".`,
                        ),
                    );
                    continue;
                }
                seenCounts[signature] = check.count;
                deltaCounts[signature] = (deltaCounts[signature] ?? 0) + 1;
            }

            const scheduled: ScheduledCall = {
                call,
                readOnly: tool.readOnly === true,
            };
            if (scheduled.readOnly) {
                parallelCalls.push(scheduled);
            } else {
                sequentialCalls.push(scheduled);
            }
        }

        const runOne = async (call: ChatCompletionMessageFunctionToolCall) => {
            signal?.throwIfAborted();
            const { name } = call.function;
            onEvent?.({
                type: 'tool_start',
                iteration: state.iterations,
                toolCallId: call.id,
                toolName: name,
                source: 'direct',
            });
            const toolStartedAt = performance.now();
            const toolMessage = await executeToolCall(this.registry, call, {
                timeoutMs: toolTimeoutMs,
                signal,
                activeNames,
            });
            const success = isToolMessageSuccess(toolMessage.content);
            onEvent?.({
                type: 'tool_end',
                iteration: state.iterations,
                toolCallId: call.id,
                toolName: name,
                source: 'direct',
                success,
                durationMs: performance.now() - toolStartedAt,
            });
            signal?.throwIfAborted();
            return { call, toolMessage, success };
        };

        let mutated = false;

        // 1. 独立只读工具按并发上限并行执行
        if (parallelCalls.length > 0) {
            const executed = await runWithConcurrency(
                parallelCalls,
                maxToolConcurrency,
                ({ call }) => runOne(call),
                signal,
            );
            for (const { call, toolMessage } of executed) {
                if (call.function.name === 'search_tools') {
                    const discoveryNames = extractDiscoveredToolNames(this.registry, toolMessage.content);
                    activeToolSet.activate(discoveryNames);
                }
                results.set(call.id, toolMessage);
            }
        }

        // 2. 非只读直接工具按原始顺序串行执行
        for (const { call } of sequentialCalls) {
            const { toolMessage, success } = await runOne(call);
            if (success) mutated = true;
            if (call.function.name === 'search_tools') {
                const discoveryNames = extractDiscoveredToolNames(this.registry, toolMessage.content);
                activeToolSet.activate(discoveryNames);
            }
            results.set(call.id, toolMessage);
        }

        // 返回 State 增量
        return {
            completedToolResults: {
                type: 'merge',
                results: Object.fromEntries(results),
            },
            activeToolNames: activeToolSet.list(),
            toolCallCounts: mutated
                ? { type: 'reset' }
                : { type: 'increment', counts: deltaCounts },
        };
    }



    private humanApproval(
        state: State,
        config: NodeConfig,
    ): StateUpdate {
        // 1. 检查取消信号
        const { signal } = config;
        signal?.throwIfAborted();
        // 2. 获取并校验 approvalRequest
        const { approvalRequest } = state;
        if (!approvalRequest?.pendingApprovalList?.length) {
            throw new Error('No pending approvals');
        }
        // 3. interrupt 暂停或获取恢复结果

        const response: unknown = interrupt(approvalRequest);
        // 4. 再次检查取消信号
        signal?.throwIfAborted();

        // 5. 校验审批结果
        const approvalDecisions = validateApprovalResponse(approvalRequest, response);


        // 6. 返回 State 增量
        return { approvalDecisions };
    }

    private async executeApprovedTools(
        state: State,
        config: NodeConfig,
    ): Promise<StateUpdate> {

        const { context, signal } = config;
        if (!context) {
            throw new Error('Missing context!');
        }

        signal?.throwIfAborted();

        const { approvalRequest, approvalDecisions } = state;
        if (!approvalRequest?.pendingApprovalList?.length) {
            throw new Error('No pending approvals to execute!');
        }
        const { pendingApprovalList, } = approvalRequest;
        const activeNames: ReadonlySet<string> = new Set(
            state.roundToolNames
        );
        const results = new Map<string, ToolMessage>();

        function fail(toolCallId: string, reason: string): void {
            results.set(
                toolCallId,
                createFailedToolMessage(toolCallId, reason),
            );
        }

        const batch = pendingApprovalList.map(pendingApproval => {
            signal?.throwIfAborted();

            const id = pendingApproval.toolCallId;

            const decision = Object.hasOwn(approvalDecisions, id)
                ? approvalDecisions[id]
                : undefined;

            if (
                !decision ||
                decision.toolCallId !== id ||
                decision.fingerprint !== pendingApproval.fingerprint
            ) {
                throw new Error(
                    `Invalid or missing approval decision: ${id}`
                );
            }

            return { pendingApproval, decision };
        });

        let anyApprovedSucceeded = false;
        for (const { pendingApproval, decision } of batch) {
            signal?.throwIfAborted();

            const {
                toolCallId: callId,
                toolName,
            } = pendingApproval;

            if (decision.decision === 'rejected') {
                fail(callId, decision.reason ?? 'Rejected by user.');
                continue;
            }
            const tool = this.registry.get(toolName);

            if (!tool) {
                fail(callId, `Tool "${toolName}" is not registered.`);
                continue;
            }
            const { artifactRoot, approvalAdapters, policyContext } = context;
            if (!artifactRoot || !approvalAdapters) {
                fail(callId, 'Artifact root is unavailable.');
                continue;
            }
            const guard = await guardApprovedTool({
                tool,
                policyContext,
                pendingApproval,
                decision,
                approvalAdapters,
                artifactRoot,
            });

            signal?.throwIfAborted();
            if (guard.kind === 'deny') {
                fail(callId, guard.reason);
                continue;
            }
            const toolCall: ChatCompletionMessageFunctionToolCall = {
                id: callId,
                type: 'function',
                function: {
                    name: toolName,
                    arguments: pendingApproval.canonicalArgs,
                },
            };
            const { onEvent } = context;
            onEvent?.({
                type: 'tool_start',
                iteration: state.iterations,
                toolCallId: callId,
                toolName,
                source: 'approved',
            });
            const toolStartedAt = performance.now();
            const toolMessage = await executeToolCall(
                this.registry,
                toolCall,
                {
                    timeoutMs: context.toolTimeoutMs,
                    signal,
                    activeNames,
                    taskId: context.taskId,
                    approval: toExecutionApproval(pendingApproval),
                },
            );
            const success = isToolMessageSuccess(toolMessage.content);
            if (success) anyApprovedSucceeded = true;
            onEvent?.({
                type: 'tool_end',
                iteration: state.iterations,
                toolCallId: callId,
                toolName,
                source: 'approved',
                success,
                durationMs: performance.now() - toolStartedAt,
            });
            signal?.throwIfAborted();
            results.set(callId, toolMessage);

        }
        return {
            completedToolResults: {
                type: 'merge',
                results: Object.fromEntries(results),
            },
            ...(anyApprovedSucceeded ? { toolCallCounts: { type: 'reset' as const } } : {}),
        };

    }

    private collectResults(
        state: State,
        config: NodeConfig,
    ): StateUpdate {
        // 由你实现
        const { signal } = config;
        signal?.throwIfAborted();
        const toolCalls = state.response?.tool_calls;
        if (!toolCalls || toolCalls.length === 0) {
            throw new Error('No tool call results to collect');
        }
        assertFunctionCalls(toolCalls, signal)
        const { completedToolResults } = state;
        const orderedMessages: ToolMessage[] = [];
        if (
            Object.keys(completedToolResults).length !== toolCalls.length
        ) {
            throw new Error('Tool result count mismatch');
        }
        for (const call of toolCalls) {
            const result = completedToolResults[call.id]
            if (!Object.hasOwn(completedToolResults, call.id) || !result) {
                throw new Error(`No tool call ${call.id} result!`);
            }

            if (result.role !== 'tool') {
                throw new Error(`Invalid tool call result type`);
            }
            if (typeof result.content !== 'string') {
                throw new Error('Invalid tool call result content');
            }
            if (call.id !== result.tool_call_id) {
                throw new Error('tool_call id mismatch');
            }


            orderedMessages.push(result);
        }

        return {
            messages: orderedMessages,

            toolCalls: orderedMessages.length,

            approvalRequest: null,

            approvalDecisions: {},

            directToolCallIds: [],

            completedToolResults: {
                type: 'reset',
            },
        };
    }



    private async executeTools(
        state: State,
        config: NodeConfig,
    ): Promise<StateUpdate> {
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

    private routeApproval(
        state: State,
    ): 'approval' | 'direct' {
        return state.approvalRequest?.pendingApprovalList.length
            ? 'approval'
            : 'direct';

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
    ): StateUpdate {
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

