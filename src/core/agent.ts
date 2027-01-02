import type { Message } from '../types.js';
import type { AgentEventHandler } from './agent-events.js';
import type { ApprovalRequest, ApprovalResponse } from './approval.js';
import type { RunUsageSummary } from './usage.js';

export interface AgentRunner {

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

    /** 单轮独立只读工具最大并发数（默认 4） */
    maxToolConcurrency?: number;

    /** 允许完全相同参数重复调用同一工具的最大次数；超过后拦截并提示模型（默认不拦截） */
    maxRepeatedToolCalls?: number;

    initialActiveTools?: readonly string[];

    reserveFinalIteration?: boolean;

    onEvent?: AgentEventHandler;


}

export interface AgentResult {
    content: string;
    messages: Message[];
    iterations?: number;
    toolCalls?: number;
    usage?: RunUsageSummary;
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


export type AgentRunOutcome =
    | {
        status: 'completed';
        taskId: string;
        result: AgentResult;
    }
    | {
        status: 'interrupted';
        taskId: string;
        approvalRequest: ApprovalRequest;
    };


export interface ResumeOptions {
    signal?: AbortSignal;
    onEvent?: AgentEventHandler;
}

export interface ResumableAgentRunner extends AgentRunner {
    start(
        messages: Message[],
        options?: AgentOptions,
    ): Promise<AgentRunOutcome>;

    resume(
        taskId: string,
        response: ApprovalResponse,
        options?: ResumeOptions,
    ): Promise<AgentRunOutcome>;


    cancelTask(taskId: string): Promise<void>;
}

export interface TaskConfig {
    readonly taskId: string;
    readonly llmTimeoutMs: number;
    readonly llmMaxRetries: number;
    readonly toolTimeoutMs: number;
    readonly maxToolConcurrency: number;
    readonly maxRepeatedToolCalls?: number;
    readonly artifactRoot?: string;
}