import type { ChatCompletionTool } from 'openai/resources';
import type { Message } from '../types.js';
import type { TokenEstimator } from './token-estimator.js';
import { pruneToolResults } from './tool-result-pruner.js';
import { isNonNegativeInteger } from '../utils/reliability.js';

export interface MessageGroup {
    messages: Message[];
}

export interface GroupedMessages {
    systemMessages: Message[];
    turns: MessageGroup[];
}

export function groupMessages(
    messages: readonly Message[]
): GroupedMessages {

    // TODO 1:
    // 初始化 systemMessages 和 turns
    const systemMessages: Message[] = [];
    const turns: MessageGroup[] = [];
    let currentTurn: MessageGroup | undefined;
    // TODO 2:
    // 遍历 messages
    for (const msg of messages) {
        // TODO 3:
        // 单独收集开头的 system messages
        if (msg.role === 'system') {
            if (turns.length) {
                throw new Error('Invalid system message');
            }
            systemMessages.push(msg);
        }
        // TODO 4:
        // 每遇到 user message，创建一个新的 Turn
        else if (msg.role === 'user') {
            currentTurn = { messages: [msg] };
            turns.push(currentTurn);

        }
        // TODO 5:
        // assistant / tool message 追加到当前 Turn
        else if (msg.role === 'assistant' || msg.role === 'tool') {
            if (!currentTurn) {
                throw new Error('Invalid message sequence');
            }
            currentTurn.messages.push(msg);
        }

        // TODO 6:
        // 处理非法消息顺序
        else {
            throw new Error('Invalid message role');
        }

    }

    // TODO 7:
    // 返回分组结果
    return {
        systemMessages,
        turns
    }
}

export interface ContextOptions {
    contextWindow: number;

    reservedOutputTokens: number;

    safetyMargin?: number;
    // 常态下单条工具结果的长度预算
    maxToolOutputLength?: number;

    // 上下文存在压力时的单条工具结果长度预算
    maxToolContentLength?: number;
}

export interface ContextBudget {
    inputBudget: number;

    toolTokens: number;

    messageBudget: number;
}

export interface ContextResult {
    /** 裁剪后实际发送给 LLM 的消息列表，保留原始消息顺序 */
    messages: Message[];

    /** 本次 LLM 请求的预估输入 Token 总数，不包含输出预留和安全余量 */
    estimatedInputTokens: number;

    /** 裁剪后的 messages 所占用的预估 Token 数 */
    messageTokens: number;

    /** 本次请求携带的 Tool Schemas 所占用的预估 Token 数 */
    toolTokens: number;

    /** 本次裁剪移除的完整历史对话轮次数，不是消息条数 */
    removedTurns: number;

    // 新增：本次实际裁剪的工具消息数量
    prunedToolResults: number;
}

export class ContextManager {

    private readonly options: Required<ContextOptions>;

    constructor(
        private readonly estimator: TokenEstimator,
        options: ContextOptions,
    ) {
        const {
            contextWindow,
            reservedOutputTokens,
            safetyMargin = 0,
            maxToolContentLength = 4096,
            maxToolOutputLength = 16384
        } = options;
        // TODO 1:
        // safetyMargin 默认值为 0


        // TODO 2:
        // 验证配置合法性
        if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0) {
            throw new Error('Invalid contextWindow');
        }

        if (!Number.isSafeInteger(reservedOutputTokens) || reservedOutputTokens < 0) {
            throw new Error('Invalid reservedOutputTokens');
        }

        if (!Number.isSafeInteger(safetyMargin) || safetyMargin < 0) {
            throw new Error('Invalid safetyMargin');
        }

        if (!isNonNegativeInteger(maxToolContentLength)) {
            throw new Error(`Invalid max tool content length!`);
        }

        if (!isNonNegativeInteger(maxToolOutputLength)) {
            throw new Error(`Invalid max tool output length!`);
        }

        if (contextWindow - reservedOutputTokens - safetyMargin <= 0) {
            throw new Error('Invalid context budget configuration');
        }

        // TODO 3:
        // 保存规范化后的 options
        this.options = {
            contextWindow,
            reservedOutputTokens,
            safetyMargin,
            maxToolContentLength,
            maxToolOutputLength
        }
    }

    calculateBudget(
        tools: readonly ChatCompletionTool[] = []
    ): ContextBudget {
        const { contextWindow, reservedOutputTokens, safetyMargin } = this.options;
        // TODO 4:
        // 计算 inputBudget
        const inputBudget = contextWindow - reservedOutputTokens - safetyMargin;
        // TODO 5:
        // 使用 estimator.estimateTools 计算 toolTokens
        const toolTokens = this.estimator.estimateTools(tools);
        // TODO 6:
        // 计算 messageBudget
        const messageBudget = inputBudget - toolTokens;

        // TODO 7:
        // 如果 messageBudget <= 0，抛出异常
        if (messageBudget <= 0) {
            throw new Error('The message budget is not enough to continue');
        }

        // TODO 8:
        // 返回预算计算结果
        return { messageBudget, toolTokens, inputBudget };
    }

    prepare(
        messages: readonly Message[],
        tools: readonly ChatCompletionTool[] = [],
    ): ContextResult {
        // TODO 1:
        // 调用 calculateBudget(tools)
        // 获取 messageBudget 和 toolTokens
        const { messageBudget, toolTokens } = this.calculateBudget(tools);
        // TODO 2:
        // 调用 groupMessages(messages)
        // 获取 systemMessages 和 turns
        const { systemMessages, turns } = groupMessages(messages);

        // TODO 3:
        // 计算 System Messages 的 Token 成本
        const systemMessageTokens = this.estimator.estimateMessages(systemMessages);
        let usedTokens = systemMessageTokens;
        let lastTurnTokens = 0;

        // TODO 4:
        // 获取最后一个 Turn（当前任务）
        // 如果存在，将其 Token 成本加入已使用预算
        const lastTurn = turns[turns.length - 1];
        let prunedCount = 0;

        if (lastTurn) {
            const result = pruneToolResults(lastTurn.messages, this.options.maxToolOutputLength);

            lastTurnTokens = this.estimator.estimateMessages(result.messages);
            prunedCount = result.prunedCount;
            if (lastTurnTokens + systemMessageTokens > messageBudget) {
                const result = pruneToolResults(lastTurn.messages, Math.min(
                    this.options.maxToolOutputLength,
                    this.options.maxToolContentLength,
                ));
                prunedCount = result.prunedCount;
                lastTurn.messages = result.messages;
                lastTurnTokens = this.estimator.estimateMessages(lastTurn.messages);

            } else {
                lastTurn.messages = result.messages;

            }
            usedTokens += lastTurnTokens;

        }

        // TODO 5:
        // 如果必须保留的消息已经超出 messageBudget
        // 抛出异常
        if (usedTokens > messageBudget) {
            throw new Error('Model context is not enough');
        }

        // TODO 6:
        // 从倒数第二个 Turn 开始逆序遍历
        // 计算每个历史 Turn 的成本
        // 如果无法容纳，停止遍历
        // 否则累计成本，并更新保留范围
        let startIndex = Math.max(0, turns.length - 1);
        for (let i = turns.length - 2; i >= 0; i--) {
            const turn = turns[i];
            const result = pruneToolResults(turn!.messages, this.options.maxToolOutputLength);
            const turnTokens = this.estimator.estimateMessages(result.messages);
            if (usedTokens + turnTokens > messageBudget) {
                break;
            }
            usedTokens += turnTokens;
            startIndex = i;
            prunedCount += result.prunedCount;
            turn!.messages = result.messages;
        }

        // TODO 7:
        // 将 System Messages 和保留的 Turns
        // 按原始顺序重新拼接
        const finalMessages = [...systemMessages];
        for (const turn of turns.slice(startIndex)) {
            finalMessages.push(...turn.messages);
        }
        // TODO 8:
        // 返回 ContextResult
        return {
            messages: finalMessages,

            estimatedInputTokens: usedTokens + toolTokens,

            messageTokens: usedTokens,

            toolTokens,

            removedTurns: startIndex,
            prunedToolResults: prunedCount
        }
    }
}
