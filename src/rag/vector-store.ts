import type {
    EmbeddedChunk,
    SearchResult,
    VectorStore,
} from './types.js';

import {
    normalize,
    dotProduct,
} from './similarity.js';
import { isPositiveInteger } from '../utils/reliability.js';

export class InMemoryVectorStore implements VectorStore {
    private chunks = new Map<string, EmbeddedChunk>();
    private dimension: number | undefined;

    get size(): number {

        return this.chunks.size;
    }

    add(chunks: readonly EmbeddedChunk[]): void {
        const normalizedChunks: EmbeddedChunk[] = [];
        let expectedDimension = this.dimension;
        for (const chunk of chunks) {
            if (expectedDimension === undefined) {
                expectedDimension = chunk.embedding.length;
            } else if (expectedDimension !== chunk.embedding.length) {
                throw new Error('The chunks has different dimension, can not be added!');

            }
            const embedding = normalize(chunk.embedding);
            normalizedChunks.push({
                ...chunk,
                embedding
            })

        }
        if (!normalizedChunks.length) {
            return;
        }

        for (const chunk of normalizedChunks) {
            this.chunks.set(chunk.id, chunk);
        }
        this.dimension = expectedDimension;
    }

    search(
        query: readonly number[],
        topK: number,
    ): SearchResult[] {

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


        const res: SearchResult[] = [];

        for (const chunk of this.chunks.values()) {
            const rawScore = dotProduct(
                chunk.embedding,
                normalizedQuery,
            );

            const score = Math.max(-1, Math.min(1, rawScore));
            const { id, documentId, content, index, start, end } = chunk;
            res.push({
                score,
                chunk: { id, documentId, content, index, start, end }
            })
        }

        res.sort((a, b) => b.score - a.score);
        return res.slice(0, topK);

    }

    removeDocument(documentId: string): number {
        let deletedCount = 0;
        for (const chunk of this.chunks.values()) {
            if (documentId === chunk.documentId) {
                this.chunks.delete(chunk.id);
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
}