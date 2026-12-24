import type {
    ChatCompletionFunctionTool,
    ChatCompletionTool,
} from 'openai/resources/chat/completions';

export type ToolPermission =
    | 'allow'
    | 'ask'
    | 'deny';
export interface Tool {
    readonly name: string;

    readonly schema: ChatCompletionFunctionTool;

    readonly permission?: ToolPermission;

    execute(args: unknown, signal?: AbortSignal): Promise<unknown>;
}