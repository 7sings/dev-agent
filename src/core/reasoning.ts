import type { Message, ThinkingConfig } from '../types.js';

/**
 * 从 OpenAI / DeepSeek 兼容消息或流式 delta 中提取非空 reasoning_content。
 */
export function getReasoningContent(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null) return undefined;
    if (!('reasoning_content' in value)) return undefined;
    const raw = (value as { reasoning_content?: unknown }).reasoning_content;
    return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

/**
 * 移除单条消息上的 reasoning_content；若原本不存在则原样返回。
 */
export function stripReasoningContent(message: Message): Message {
    if (!('reasoning_content' in message)) return message;
    const copy = { ...message } as Record<string, unknown>;
    delete copy['reasoning_content'];
    return copy as unknown as Message;
}

/**
 * 适配 DeepSeek 思考模式多轮对话规则：
 * - 当前用户轮次内（最后一个 user 消息之后的工具调用循环）保留 assistant.reasoning_content；
 * - 历史用户轮次（最后一个 user 消息之前）剥离 assistant.reasoning_content 以避免无效上下文膨胀。
 * 若无需修改则直接返回原数组。
 */
export function prepareMessagesForModel(
    messages: readonly Message[],
): Message[] {
    let lastUserIndex = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'user') {
            lastUserIndex = i;
            break;
        }
    }

    if (lastUserIndex <= 0) {
        return messages as Message[];
    }

    let changed = false;
    const result = messages.map((msg, index) => {
        if (index < lastUserIndex && msg.role === 'assistant' && 'reasoning_content' in msg) {
            changed = true;
            return stripReasoningContent(msg);
        }
        return msg;
    });

    return changed ? result : (messages as Message[]);
}

/**
 * 解析环境变量 LLM_THINKING（enabled / disabled / 1 / 0 / true / false）。
 */
export function parseThinkingEnv(
    value: string | undefined,
): ThinkingConfig | undefined {
    const normalized = value?.trim().toLowerCase();
    if (!normalized) return undefined;
    if (normalized === 'enabled' || normalized === '1' || normalized === 'true') {
        return { type: 'enabled' };
    }
    if (normalized === 'disabled' || normalized === '0' || normalized === 'false') {
        return { type: 'disabled' };
    }
    throw new Error(
        `Invalid LLM_THINKING value: "${value}". Expected "enabled" or "disabled".`,
    );
}
