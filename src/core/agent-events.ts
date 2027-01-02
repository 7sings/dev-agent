import type { ToolCallDelta } from './stream-accumulator.js';
import type { TokenUsage } from './usage.js';

export type AgentEvent =
    | {
        type: 'tool_call_delta';
        iteration: number;
        /** 同一轮模型调用从 1 开始计数，重试时递增。 */
        attempt: number;
        delta: ToolCallDelta;
    }
    | {
        type: 'model_retry';
        iteration: number;
        attempt: number;
    }
    | {
        type: 'model_start';
        iteration: number;
    }
    | {
        type: 'text_delta';
        iteration: number;
        delta: string;
    }
    | {
        type: 'reasoning_delta';
        iteration: number;
        delta: string;
    }
    | {
        type: 'model_end';
        iteration: number;
        hasToolCalls: boolean;
        usage?: TokenUsage;
        estimatedInputTokens?: number;
    }
    | {
        type: 'tool_start';
        iteration: number;
        toolCallId: string;
        toolName: string;
        source: 'direct' | 'approved';
    }
    | {
        type: 'tool_end';
        iteration: number;
        toolCallId: string;
        toolName: string;
        source: 'direct' | 'approved';
        success: boolean;
        durationMs: number;
    }
    | {
        type: 'approval_start';
        taskId: string;
        requestId: string;
        count: number;
    }
    | {
        type: 'approval_end';
        taskId: string;
        requestId: string;
        count: number;
        approvedCount: number;
        rejectedCount: number;
        status: 'completed' | 'aborted';
        durationMs: number;
    };

export type AgentEventHandler = (event: AgentEvent) => void;