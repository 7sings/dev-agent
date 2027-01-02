import type {
    ChatCompletionChunk,
    ChatCompletionMessage,
    ChatCompletionMessageToolCall,
} from 'openai/resources/chat/completions';
import { isNonNegativeInteger } from '../utils/reliability';
import { getReasoningContent } from './reasoning.js';

export interface ToolCallDelta {
    index: number;
    toolName?: string;
    toolCallId?: string;
    argumentsDelta: string;
}

export interface StreamDelta {
    contentDelta: string;
    toolCallDeltas: ToolCallDelta[];
    reasoningDelta?: string;
}

interface PendingToolCall {
    id?: string;
    name?: string;
    arguments: string;
}

export class StreamAccumulator {
    private content = '';
    private refusal = '';
    private reasoningContent = '';

    private readonly toolCalls =
        new Map<number, PendingToolCall>();

    private finishReason:
        ChatCompletionChunk.Choice['finish_reason'] = null;

    append(chunk: ChatCompletionChunk): StreamDelta {
        const choice = chunk.choices.find(item => item.index === 0);

        if (!choice) {
            return { contentDelta: '', toolCallDeltas: [] };
        }

        if (this.finishReason !== null) {
            throw new Error('The stream has already ended');
        }

        // 累积 content、refusal 和 reasoning_content
        const contentDelta = choice.delta.content ?? '';
        const reasoningDelta = getReasoningContent(choice.delta) ?? '';

        this.content += contentDelta;
        this.refusal += choice.delta.refusal ?? '';
        this.reasoningContent += reasoningDelta;

        const toolCallDeltas: ToolCallDelta[] = [];
        for (const { id, index, function: fn } of choice.delta.tool_calls ?? []) {
            const argumentsDelta = fn?.arguments ?? '';
            if (!isNonNegativeInteger(index)) {
                throw new Error(`Invalid tool call index: ${index}`);
            }
            const pendingCall = this.toolCalls.get(index);
            if (pendingCall) {
                if (id) {
                    if (pendingCall.id && pendingCall.id !== id) {
                        throw new Error('Conflicting tool call id');
                    }

                    pendingCall.id = id;
                }
                if (fn?.name) {
                    if (pendingCall.name && pendingCall.name !== fn.name) {
                        throw new Error(`Conflicting tool call name`);
                    }
                    pendingCall.name = fn.name;
                }
                pendingCall.arguments += argumentsDelta;
            } else {
                this.toolCalls.set(index, {
                    id,
                    name: fn?.name,
                    arguments: argumentsDelta,
                });
            }

            // 仅转发当前分片，不重复发送此前累积的参数和元数据。
            toolCallDeltas.push({
                index,
                ...(id !== undefined ? { toolCallId: id } : {}),
                ...(fn?.name !== undefined ? { toolName: fn.name } : {}),
                argumentsDelta,
            });
        }

        // 如果存在 finish_reason，记录结束原因
        if (choice.finish_reason) {
            this.finishReason = choice.finish_reason;
        }

        return {
            contentDelta,
            toolCallDeltas,
            ...(reasoningDelta ? { reasoningDelta } : {}),
        };
    }

    finalize(): ChatCompletionMessage {

        // 检查流是否正常结束
        if (
            this.finishReason !== 'stop' &&
            this.finishReason !== 'tool_calls'
        ) {
            throw new Error('Stream did not complete normally');
        }
        const toolCalls: Array<ChatCompletionMessageToolCall> = [];

        // 按 index 升序还原工具调用
        const entries = [...this.toolCalls.entries()]
            .sort(([a], [b]) => a - b);
        for (const [_, toolCall] of entries) {

            const { name, id, arguments: args } = toolCall;
            // 校验必要的 id 和 name
            if (!name) {
                throw new Error(`Tool call name is empty!`);
            }
            if (!id) {
                throw new Error(`Tool call id is empty!`);
            }
            toolCalls.push({
                type: 'function',
                id,
                function: {
                    name,
                    arguments: args,

                }
            })
        }




        // 返回完整 ChatCompletionMessage（存在思考内容时保留 reasoning_content）
        return {
            role: 'assistant',
            content: this.content || null,
            refusal: this.refusal || null,
            ...(toolCalls.length > 0
                ? { tool_calls: toolCalls }
                : {}),
            ...(this.reasoningContent
                ? { reasoning_content: this.reasoningContent }
                : {}),
        };
    }
}