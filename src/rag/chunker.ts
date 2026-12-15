import {
    type Document,
    type Chunk,
    type ChunkOptions,
    ChunkOptionsSchema,
} from './types.js';

export function chunkDocument(
    document: Document,
    options: ChunkOptions,
): Chunk[] {
    const chunks: Chunk[] = [];

    const { chunkSize, overlap } = ChunkOptionsSchema.parse(options);
    const { content, id: docId } = document;

    let start = 0;
    let index = 0;

    const step = chunkSize - overlap;
    const docLen = content.length;
    while (start < docLen) {
        const end = Math.min(start + chunkSize, docLen);
        chunks.push({
            start,
            end,
            index,
            content: content.slice(start, end),
            id: `${docId}:${index}`,
            documentId: docId

        });
        if (end === docLen) {
            break;
        }
        index++;

        start = start + step;

    }
    return chunks;
}
