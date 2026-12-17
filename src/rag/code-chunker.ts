import { isNonNegativeInteger, isPositiveInteger } from '../utils/reliability.js';
import { chunkDocument } from './chunker.js';
import { buildLineStarts, offsetToLine } from './line-map.js';
import { ChunkOptionsSchema, type Chunk, type ChunkOptions, type CodeChunk, type CodeDocument, type CodeParser, type CodeSpan } from './types.js';

export function completeSpans(
    spans: readonly CodeSpan[],
    contentLength: number,
): CodeSpan[] {
    // 1. 校验 contentLength
    if (!isNonNegativeInteger(contentLength)) {
        throw new Error(`Invalid contentLength: ${contentLength}`);
    }

    const res: CodeSpan[] = [];
    let cursor = 0;
    let prevStart = -1;

    for (let i = 0; i < spans.length; i++) {
        const span = spans[i]!;
        const { start, end } = span;

        // 2. 校验单个 Span
        if (!isNonNegativeInteger(start) || !isNonNegativeInteger(end)) {
            throw new Error(`Span[${i}] has non-integer bounds: [${start}, ${end})`);
        }
        if (end > contentLength) {
            throw new Error(`Span[${i}] end ${end} exceeds contentLength ${contentLength}`);
        }
        if (start >= end) {
            throw new Error(`Span[${i}] start ${start} must be less than end ${end}`);
        }

        // 3. 校验 Span 之间的关系
        if (start < prevStart) {
            throw new Error(`Span[${i}] is out of order: start ${start} < previous start ${prevStart}`);
        }
        if (start < cursor) {
            throw new Error(`Span[${i}] [${start}, ${end}) overlaps previous span ending at ${cursor}`);
        }

        // 4. 补齐空白区间
        if (start > cursor) {
            res.push({ start: cursor, end: start }); // 如 CodeSpan 有必填字段，请在此补全
        }

        res.push({ start, end });
        cursor = end;
        prevStart = start;
    }

    // 5. 补齐尾部
    if (cursor < contentLength) {
        res.push({ start: cursor, end: contentLength } as CodeSpan);
    }

    return res;
}

export function mergeSpans(
    spans: readonly CodeSpan[],
    chunkSize: number,
): CodeSpan[] {
    // TODO
    if (!isPositiveInteger(chunkSize)) {
        throw new Error(`Invalid chunk size: ${chunkSize}`);
    }
    if (!spans.length) {
        return [];
    }
    const res: CodeSpan[] = [];

    let pending: CodeSpan | undefined;

    const flush = () => {
        if (pending) {
            res.push(pending);
            pending = undefined;
        }
    }

    for (const span of spans) {
        const { start, end } = span;
        if (end - start >= chunkSize) {
            flush();
            res.push({ start, end });
            continue;
        }

        if (pending && end - pending.start > chunkSize) {
            flush();
        }

        pending = pending ? { ...pending, end } : { ...span };
    }
    flush();

    return res;


}


export function splitOversizedSpans(
    spans: readonly CodeSpan[],
    options: ChunkOptions,
): CodeSpan[] {
    // TODO 1: 校验 options
    const { chunkSize, overlap } = ChunkOptionsSchema.parse(options);

    const res: CodeSpan[] = [];
    // TODO 2: 遍历区间
    // TODO 3: 对超长区间进行滑动窗口切分
    const step = chunkSize - overlap;
    for (const span of spans) {
        const { start, end } = span;

        if (end - start <= chunkSize) {
            res.push({ ...span });
            continue;
        }

        // 滑动窗口切分超长 Span
        for (let cursor = start; ; cursor += step) {
            const chunkEnd = Math.min(cursor + chunkSize, end);
            res.push({ start: cursor, end: chunkEnd });
            if (chunkEnd === end) break;
        }
    }
    return res;

}

export async function chunkCodeDocument(
    document: CodeDocument,
    parser: CodeParser,
    options: ChunkOptions,
): Promise<CodeChunk[]> {
    // TODO 1: 校验 options
    const validatedOptions = ChunkOptionsSchema.parse(options);

    // TODO 2: 解析源码
    const { content, id } = document;
    let spans = await parser.parse(content, id)
    // TODO 3: 补齐区间
    spans = completeSpans(spans, content.length);
    // TODO 4: 贪心合并
    spans = mergeSpans(spans, validatedOptions.chunkSize);
    // TODO 5: 超长区间切分
    spans = splitOversizedSpans(spans, validatedOptions);
    // TODO 6: 构建 Line Map
    const lineStarts = buildLineStarts(content);
    // TODO 7: 生成 CodeChunk[]
    return spans.map(({ start, end }, index) => ({
        // TODO: 构建 Chunk 基础字段
        // id
        // documentId
        // index
        // content
        // start
        // end
        id: `${id}:${index}`,
        documentId: id,
        index,
        content: content.slice(start, end),
        start,
        end,
        startLine: offsetToLine(lineStarts, start),
        endLine: offsetToLine(lineStarts, end - 1),
    }));
}