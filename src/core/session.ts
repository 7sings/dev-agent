import type { Message } from '../types.js';
import type { AgentOptions, AgentResult, ResumableAgentRunner } from './agent.js';
import type { ApprovalRequest, ApprovalResponse } from './approval.js';
import type { ContextManager } from './context-manager.js';
import type { LLMClient } from './llm.js';


export type ApprovalHandler = (request: ApprovalRequest, signal?: AbortSignal) => Promise<ApprovalResponse>;

export interface SessionOptions extends AgentOptions {
    onApproval?: ApprovalHandler;
}
export class ChatSession {
    private messages: Message[] = [];

    constructor(
        private readonly llm: LLMClient,
        systemPrompt: string,
        private readonly agent: ResumableAgentRunner,
        private readonly contextManager?: ContextManager,

    ) {
        // 初始化 system message
        this.messages.push({ role: 'system', content: systemPrompt });
    }

    setSystemPrompt(prompt: string): void {
        if (this.messages[0]?.role !== 'system') {
            throw new Error('Missing system message');
        }

        this.messages[0] = {
            role: 'system',
            content: prompt,
        };
    }
    async sendWithTools(
        content: string,
        options: SessionOptions = {},
    ): Promise<string> {
        const { signal } = options;
        // 1. 检查取消信号
        signal?.throwIfAborted();
        // 2. 构造 tempMessages
        const tempMessages: Message[] = [
            ...this.messages,
            { role: 'user', content }
        ]
        // 3. 解构 onApproval 和其余 AgentOptions
        const { onApproval, ...agentOptions } = options;
        let result: AgentResult;
        // 4. 没有 onApproval，走原来的 run()
        if (!onApproval) {
            result = await this.agent.run(tempMessages, agentOptions);
        } else {
            // 5. 有 onApproval，调用 start()
            let outcome = await this.agent.start(tempMessages, agentOptions);
            // 6. 如果 interrupted，循环处理审批

            while (outcome.status === 'interrupted') {
                const taskId = outcome.taskId;
                const { approvalRequest } = outcome;
                const { requestId, pendingApprovalList } = approvalRequest;
                const approvalCount = pendingApprovalList.length;
                const approvalStartedAt = performance.now();
                let approvalEnded = false;

                try {
                    // 检查取消信号
                    signal?.throwIfAborted();

                    agentOptions.onEvent?.({
                        type: 'approval_start',
                        taskId,
                        requestId,
                        count: approvalCount,
                    });

                    // 调用 onApproval 获取审批结果
                    const response = await onApproval(approvalRequest, signal);
                    const approvedCount = response.decisions.filter(
                        item => item.decision === 'approved',
                    ).length;
                    const rejectedCount = response.decisions.length - approvedCount;
                    approvalEnded = true;
                    agentOptions.onEvent?.({
                        type: 'approval_end',
                        taskId,
                        requestId,
                        count: approvalCount,
                        approvedCount,
                        rejectedCount,
                        status: 'completed',
                        durationMs: performance.now() - approvalStartedAt,
                    });
                    // 再次检查取消信号
                    signal?.throwIfAborted();

                    // 恢复 Graph
                    outcome = await this.agent.resume(outcome.taskId, response, {
                        signal,
                        onEvent: agentOptions.onEvent,
                    });
                } catch (error) {
                    if (!approvalEnded) {
                        agentOptions.onEvent?.({
                            type: 'approval_end',
                            taskId,
                            requestId,
                            count: approvalCount,
                            approvedCount: 0,
                            rejectedCount: 0,
                            status: 'aborted',
                            durationMs: performance.now() - approvalStartedAt,
                        });
                    }
                    try {
                        await this.agent.cancelTask(taskId);
                    } catch (cleanupError) {
                        console.warn(
                            `Failed to cancel task "${taskId}"`,
                            cleanupError,
                        );
                    }

                    throw error;
                }

            }
            result = outcome.result;
        }





        // 7. 检查取消信号
        signal?.throwIfAborted();

        // 8. 提交会话历史
        this.messages = result.messages;

        // 9. 返回最终回答
        return result.content;
    }
    async send(content: string): Promise<string> {
        const userMessage: Message = {
            role: 'user',
            content,
        };

        // 构造临时请求上下文
        const tempMessages = [...this.messages, userMessage];

        const requestMessages = this.prepareMessages(tempMessages);
        const response = await this.llm.chat(requestMessages);
        // 成功后提交会话状态
        this.messages = [...tempMessages, { role: 'assistant', content: response }];

        // 返回结果
        return response;
    }

    async *streamSend(
        content: string
    ): AsyncGenerator<string> {
        // 构造 user message
        const message: Message = { role: 'user', content };
        // 构造临时上下文
        const tempMessages = [...this.messages, message];
        const requestMessages = this.prepareMessages(tempMessages);

        let streamContent = '';
        // 调用 llm.streamChat()
        for await (const chunk of this.llm.streamChat(requestMessages)) {
            // 累积完整 assistant 回复
            streamContent += chunk;

            // 将每个文本片段 yield 给上层
            yield chunk;
        }


        // 流式响应结束后，提交会话历史
        this.messages = [...tempMessages, { role: 'assistant', content: streamContent }];
    }

    private prepareMessages(
        messages: Message[]
    ): Message[] {

        // 如果存在 contextManager，调用 prepare()
        const contextResult = this.contextManager?.prepare(messages);

        // 输出上下文预算统计
        if (contextResult) {
            console.log(`[Context] Estimated input: ${contextResult.estimatedInputTokens}, removed turns: ${contextResult.removedTurns}`)

        }
        // 3. 返回本次请求使用的 messages
        return contextResult?.messages ?? messages;
    }

    getHistory(): Message[] {
        // 返回会话历史
        return structuredClone(this.messages);
    }

    clear(): void {
        // 清空历史，保留 system message
        this.messages = [this.messages[0]!];
    }
}