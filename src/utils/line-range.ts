import { buildLineStarts } from '../rag/line-map.js';
import { isPositiveInteger } from './reliability.js';

export interface LineRangeResult {
    content: string;
    startLine: number;
    endLine: number;
    totalLines: number;
    hasMore: boolean;
}

/**
 * 
 * @description 1. startLine 和 limit 必须是正安全整数。
2. 行号从 1 开始。
3. endLine 为实际返回的最后一行，包含该行。
4. 起始行超出文件行数时抛出异常。
5. 请求范围超过文件末尾时，读取到末尾即可。
6. content 必须是原始文本的连续子串，保留所选行的原始换行符。
7. hasMore 表示后面是否还有未读取的行。
 */
export function sliceLineRange(
    content: string,
    startLine: number,
    limit: number,
): LineRangeResult {
    // TODO
    if (!isPositiveInteger(startLine)) {
        throw new Error(`Invalid startLine param: ${startLine}`);
    }
    if (!isPositiveInteger(limit)) {
        throw new Error(`Invalid limit param: ${limit}`);
    }
    const lines = buildLineStarts(content);
    const totalLines = lines.length;
    if (startLine > totalLines) {
        throw new Error(`Invalid start line: ${startLine}`);
    }
    const end = startLine + limit - 1;
    const endLine = Math.min(end, totalLines);
    const startOffset = lines[startLine - 1];
    const endOffset = lines[endLine] ?? content.length;
    return {
        content: content.slice(startOffset, endOffset),
        startLine,
        endLine,
        totalLines,
        hasMore: endLine < totalLines
    }


}