import type { Message } from '../types.js';
import { isNonNegativeInteger } from '../utils/reliability.js';
import { truncateText } from '../utils/truncate-text.js';

export interface ToolResultPruneResult {
    messages: Message[];
    prunedCount: number;
}

/**
 * 
 * 1. 校验 maxContentLength 为非负安全整数，即使消息列表为空也要校验。
2. 只处理 role === 'tool' 且 content 为字符串的消息。
3. 内容超过预算时，调用 truncateText()。
4. 被裁剪的消息创建新对象，保留 role、tool_call_id 等其他属性。
5. 不修改原始消息数组及消息对象。
6. prunedCount 记录实际被裁剪的消息数量。
7. 其他消息保持原样，维持消息顺序。
 */
export function pruneToolResults(
    messages: readonly Message[],
    maxContentLength: number,
): ToolResultPruneResult {
    // TODO
    if (!isNonNegativeInteger(maxContentLength)) {
        throw new Error(`Invalid max content length: ${maxContentLength}`);
    }

    const prunedMessages: Message[] = [];
    let prunedCount = 0;
    for (const msg of messages) {
        if (msg.role === 'tool' && typeof msg.content === 'string' && msg.content.length > maxContentLength) {
            const truncatedContent = truncateText(msg.content, maxContentLength);
            const newMessage = {
                ...msg,
                content: truncatedContent
            }
            prunedMessages.push(newMessage);
            prunedCount++;

        } else {
            prunedMessages.push(msg);
        }
    }
    return {
        prunedCount,
        messages: prunedMessages
    };
}