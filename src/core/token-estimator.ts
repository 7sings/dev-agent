import type { Message } from '../types.js';
import type {
    ChatCompletionTool,
} from 'openai/resources/chat/completions';

const ASCII_TOKEN_WEIGHT = 0.25;
const NON_ASCII_TOKEN_WEIGHT = 1;
const MESSAGE_OVERHEAD = 4;

function isASCII(char: string): boolean {
    const code = char.codePointAt(0);
    return code !== undefined && code <= 0x7F;
}

export interface TokenEstimator {
    estimateText(text: string): number;

    estimateMessage(message: Message): number;

    estimateMessages(messages: readonly Message[]): number;

    estimateTools(tools: readonly ChatCompletionTool[]): number;
}


export class HeuristicTokenEstimator implements TokenEstimator {

    estimateText(text: string): number {
        let tokenNums = 0;
        // TODO 1:
        // 遍历 Unicode 码点
        for (const c of text) {
            if (isASCII(c)) {
                tokenNums += ASCII_TOKEN_WEIGHT
            } else {
                tokenNums += NON_ASCII_TOKEN_WEIGHT;
            }
        }
        // ASCII 字符按 0.25 计算
        // 非 ASCII 码点按 1 计算
        // 最终结果向上取整
        return Math.ceil(tokenNums);
    }

    estimateMessage(message: Message): number {
        // TODO 2:
        // 序列化完整 Message
        const serializedMsg = JSON.stringify(message);
        // 调用 estimateText
        const tokenNums = this.estimateText(serializedMsg);
        // 增加 4 Tokens 的消息固定开销
        return tokenNums + MESSAGE_OVERHEAD;
    }

    estimateMessages(messages: readonly Message[]): number {
        // TODO 3:
        // 累加每条 Message 的估算结果
        let totalTokenNums = 0;
        for (const msg of messages) {
            totalTokenNums += this.estimateMessage(msg);
        }
        return totalTokenNums;
    }

    estimateTools(tools: readonly ChatCompletionTool[]): number {
        // TODO 4:
        // 空数组返回 0
        if (!tools.length) {
            return 0;
        }
        // 否则序列化整个 tools 数组并估算
        const serializedTools = JSON.stringify(tools);


        return this.estimateText(serializedTools);
    }
}