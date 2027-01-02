import type { ToolCallDelta } from './stream-accumulator.js';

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
        type: 'model_end';
        iteration: number;
        hasToolCalls: boolean;
    };

export type AgentEventHandler = (event: AgentEvent) => void;