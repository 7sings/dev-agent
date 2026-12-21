export type AgentEvent =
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