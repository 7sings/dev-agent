import type {
    Document,
    ChunkOptions,
    EmbeddingProvider,
    VectorStore,
    SearchResult,
    EmbeddedChunk,
    Chunk,
} from './types.js';

import { ChunkOptionsSchema } from './types.js';
import { chunkDocument } from './chunker.js';
import { isPositiveInteger } from '../utils/reliability.js';

export class Retriever {
    constructor(
        private readonly embeddingProvider: EmbeddingProvider,
        private readonly vectorStore: VectorStore,
    ) { }

    async indexDocuments(
        documents: readonly Document[],
        options: ChunkOptions,
        signal?: AbortSignal,
    ): Promise<number> {
        // TODO
        signal?.throwIfAborted();
        const { chunkSize, overlap } = ChunkOptionsSchema.parse(options);

        const len = documents.length;
        if (!len) {
            return 0;
        }
        const chunkList: Chunk[] = [];
        for (const doc of documents) {
            const chunks = chunkDocument(doc, { chunkSize, overlap });
            for (const chunk of chunks) {
                if (!/\S/.test(chunk.content)) {
                    continue;
                }
                chunkList.push(chunk);
            }
        }
        if (chunkList.length === 0) {
            return 0;
        }
        const textList = chunkList.map(chunk => chunk.content);
        const result = await this.embeddingProvider.embed(textList, signal);
        signal?.throwIfAborted();

        if (result.length !== textList.length) {
            throw new Error(`The embeddingProvider output does not match input!`);
        }


        const finalChunkList: EmbeddedChunk[] = chunkList.map((chunk, index) => {
            const embedding = result[index];

            if (!Array.isArray(embedding)) {
                throw new Error(`Missing or invalid embedding at index: ${index}`);
            }
            return {
                chunk,
                embedding,
            };
        });

        this.vectorStore.add(finalChunkList);
        return finalChunkList.length;

    }

    async retrieve(
        query: string,
        topK: number,
        signal?: AbortSignal,
    ): Promise<SearchResult[]> {
        // TODO


        return retrieveChunks(this.embeddingProvider, this.vectorStore, query, topK, signal);
    }

    removeDocument(documentId: string): number {
        // TODO
        return this.vectorStore.removeDocument(documentId);
    }

    clear(): void {
        // TODO
        this.vectorStore.clear();
    }

    get size(): number {
        // TODO
        return this.vectorStore.size;
    }
}

export async function retrieveChunks<T extends Chunk>(
    embeddingProvider: EmbeddingProvider,
    vectorStore: VectorStore<T>,
    query: string,
    topK: number,
    signal?: AbortSignal,
): Promise<SearchResult<T>[]> {
    // TODO
    signal?.throwIfAborted();

    if (typeof query !== 'string' || !/\S+/.test(query)) {
        throw new Error(`Invalid query!`);
    }

    if (!isPositiveInteger(topK)) {
        throw new Error(`Invalid topK: ${topK}!`);
    }

    if (vectorStore.size === 0) {
        return [];
    }

    const result = await embeddingProvider.embed([query], signal);

    signal?.throwIfAborted();

    const embedding = result[0];

    if (result.length !== 1 || !Array.isArray(embedding)) {
        throw new Error('Invalid query embedding result');
    }

    return vectorStore.search(embedding, topK);
}