import type {
    ChatCompletionFunctionTool,
    ChatCompletionTool,
} from 'openai/resources/chat/completions';

export interface Tool {
    readonly name: string;

    readonly schema: ChatCompletionFunctionTool;

    execute(args: unknown, signal?: AbortSignal): Promise<unknown>;
}