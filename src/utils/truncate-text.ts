import { isNonNegativeInteger } from "./reliability";

const TRUNCATION_MARKER = '\n[... content omitted ...]\n';

/**
 * 
 * 1. maxLength 必须是非负安全整数，否则抛出异常。
2. 原文没有超过预算时，直接返回原文。
3. 超出预算时，扣除省略提示的长度，将剩余预算分配给头部和尾部，奇数时头部多保留一个字符。
4. 如果预算不足以容纳完整省略提示，只返回提示本身的可容纳部分。
5. 最终结果不能超过 maxLength，包括预算为 0 的情况。
 */
export function truncateText(
    text: string,
    maxLength: number,
): string {
    // TODO
    if (!isNonNegativeInteger(maxLength)) {
        throw new Error(`Invalid max length: ${maxLength}`);
    }

    if (text.length <= maxLength) {
        return text;
    }
    const keep = maxLength - TRUNCATION_MARKER.length;
    if (keep <= 0) {
        return TRUNCATION_MARKER.slice(0, maxLength);
    }
    const head = Math.ceil(keep / 2);
    const tail = Math.floor(keep / 2);
    return text.slice(0, head) + TRUNCATION_MARKER + (tail > 0 ? text.slice(-tail) : '');


}