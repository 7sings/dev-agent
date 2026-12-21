import type {
    ChatCompletionChunk,
    ChatCompletionMessage,
    ChatCompletionMessageToolCall,
} from 'openai/resources/chat/completions';
import { isNonNegativeInteger } from '../utils/reliability';

interface PendingToolCall {
    id?: string;
    name?: string;
    arguments: string;
}

export class StreamAccumulator {
    private content = '';
    private refusal = '';

    private readonly toolCalls =
        new Map<number, PendingToolCall>();

    private finishReason:
        ChatCompletionChunk.Choice['finish_reason'] = null;

    append(chunk: ChatCompletionChunk): string {
        const choice = chunk.choices.find(item => item.index === 0);

        if (!choice) {
            return '';
        }

        if (this.finishReason !== null) {
            throw new Error('The stream has already ended');
        }
        // TODO 3:
        // 累积 content 和 refusal
        const contentDelta = choice.delta.content ?? '';

        this.content += contentDelta;
        this.refusal += choice.delta.refusal ?? '';

        // TODO 4:
        // 遍历 delta.tool_calls
        // 根据 index 查找或创建 PendingToolCall
        for (const toolCall of (choice.delta.tool_calls || [])) {
            // TODO 5:
            // 保存存在的 id 和 name
            // 拼接 arguments
            const { id, index, function: fn } = toolCall;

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
                pendingCall.arguments += fn?.arguments ?? '';
            } else {
                this.toolCalls.set(index, {
                    id,
                    name: fn?.name,
                    arguments: fn?.arguments ?? ''
                })
            }
        }


        // TODO 6:
        // 如果存在 finish_reason，记录结束原因
        if (choice.finish_reason) {
            this.finishReason = choice.finish_reason;
        }

        // TODO 7:
        // 返回本次正文增量，供后续实时显示
        return contentDelta;
    }

    finalize(): ChatCompletionMessage {
        // TODO 1:
        // 检查流是否正常结束
        if (
            this.finishReason !== 'stop' &&
            this.finishReason !== 'tool_calls'
        ) {
            throw new Error('Stream did not complete normally');
        }
        const toolCalls: Array<ChatCompletionMessageToolCall> = [];
        // TODO 2:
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



        // TODO 4:
        // 返回完整 ChatCompletionMessage
        return {
            role: 'assistant',
            content: this.content || null,
            refusal: this.refusal || null,
            ...(toolCalls.length > 0
                ? { tool_calls: toolCalls }
                : {}),
        }
    }
}