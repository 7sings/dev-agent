import type { Message } from '../types.js';
import type { AgentEventHandler } from './agent-events.js';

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
