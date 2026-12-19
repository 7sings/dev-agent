import type {
    Chunk,
    EmbeddedChunk,
    SearchResult,
    VectorStore,
    VectorStoreUpdate,
} from './types.js';

import {
    normalize,
    dotProduct,
} from './similarity.js';
import { isPositiveInteger } from '../utils/reliability.js';

export class InMemoryVectorStore<T extends Chunk = Chunk>
    implements VectorStore<T> {

    private chunks = new Map<string, EmbeddedChunk<T>>();
    private dimension: number | undefined;

    get size(): number {

        return this.chunks.size;
    }

    add(chunks: readonly EmbeddedChunk<T>[]): void {
        const normalizedChunks: EmbeddedChunk<T>[] = [];
        let expectedDimension = this.dimension;
        for (const chunk of chunks) {
            if (expectedDimension === undefined) {
                expectedDimension = chunk.embedding.length;
            } else if (expectedDimension !== chunk.embedding.length) {
                throw new Error('The chunks has different dimension, can not be added!');

            }
            const embedding = normalize(chunk.embedding);
            normalizedChunks.push({
                chunk: { ...chunk.chunk },
                embedding
            })

        }
        if (!normalizedChunks.length) {
            return;
        }

        for (const { chunk, embedding } of normalizedChunks) {
            this.chunks.set(chunk.id, { chunk, embedding });
        }
        this.dimension = expectedDimension;
    }

    search(
        query: readonly number[],
        topK: number,
    ): SearchResult<T>[] {

        if (!isPositiveInteger(topK)) {
            throw new Error(`The topK: ${topK} is invalid!`);
        }

        const normalizedQuery = normalize(query);

        if (this.dimension && query.length !== this.dimension) {
            throw new Error(`The query dimension is different from current vector store!`);
        }

        if (!this.chunks.size) {
            return [];
        }


        const res: SearchResult<T>[] = [];

        for (const { chunk, embedding } of this.chunks.values()) {
            const rawScore = dotProduct(
                embedding,
                normalizedQuery,
            );

            const score = Math.max(-1, Math.min(1, rawScore));

            res.push({
                score,
                chunk: { ...chunk },
            })
        }

        res.sort((a, b) => b.score - a.score);
        return res.slice(0, topK);

    }

    applyUpdate(update: VectorStoreUpdate<T>): void {
        if (
            update.removeDocumentIds.length === 0 &&
            update.chunks.length === 0
        ) {
            return;
        }
        // TODO 1：创建临时 Map
        const nextChunks = new Map(this.chunks);
        // TODO 2：删除指定文档下的全部 Chunk
        const { removeDocumentIds, chunks } = update;
        const toDelete = new Set(removeDocumentIds);
        for (const [id, entry] of nextChunks) {
            if (toDelete.has(entry.chunk.documentId)) {
                nextChunks.delete(id);
            }
        }
        // TODO 3：确定临时 Store 的向量维度
        let expectedDimension = nextChunks.size === 0
            ? undefined
            : this.dimension;
        // TODO 4：校验、归一化并添加新 Chunk
        for (const entry of chunks) {
            if (expectedDimension === undefined) {
                expectedDimension = entry.embedding.length;
            } else if (entry.embedding.length !== expectedDimension) {
                throw new Error('Embedding dimension mismatch');
            }
            const embedding = normalize(entry.embedding);

            nextChunks.set(entry.chunk.id, {
                chunk: { ...entry.chunk },
                embedding,
            });
        }

        // TODO 5：提交 Map 和 dimension
        this.chunks = nextChunks;
        this.dimension = expectedDimension;
    }

    removeDocument(documentId: string): number {
        let deletedCount = 0;
        for (const entry of this.chunks.values()) {
            if (documentId === entry.chunk.documentId) {
                this.chunks.delete(entry.chunk.id);
                deletedCount++;
            }
        }
        if (this.chunks.size === 0) {
            this.dimension = undefined;
        }

        return deletedCount;

    }

    clear(): void {

        this.chunks.clear();
        this.dimension = undefined;
    }

    exportChunks(): EmbeddedChunk<T>[] {
        // TODO
        const res: EmbeddedChunk<T>[] = [];
        for (const entry of this.chunks.values()) {
            res.push({
                embedding: [...entry.embedding],
                chunk: { ...entry.chunk }
            })
        }
        return res;
    }
}