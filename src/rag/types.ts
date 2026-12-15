import { z } from 'zod';

export interface Document {
    id: string;
    content: string;
}

export interface Chunk {
    id: string;
    documentId: string;
    content: string;
    index: number;
    start: number;
    end: number;
}


export const ChunkOptionsSchema = z.object({
    chunkSize: z.number().int().positive(),
    overlap: z.number().int().nonnegative(),
}).strict().refine(
    ({ chunkSize, overlap }) => overlap < chunkSize,
    {
        message: 'overlap must be less than chunkSize',
        path: ['overlap'],
    },
);

export type ChunkOptions = z.infer<typeof ChunkOptionsSchema>;


export interface EmbeddedChunk extends Chunk {
    embedding: readonly number[];
}

export interface SearchResult {
    chunk: Chunk;
    score: number;
}

export interface VectorStore {
    add(chunks: readonly EmbeddedChunk[]): void;

    search(
        query: readonly number[],
        topK: number,
    ): SearchResult[];

    removeDocument(documentId: string): number;

    clear(): void;

    readonly size: number;
}

export interface EmbeddingProvider {
    embed(
        texts: readonly string[],
        signal?: AbortSignal,
    ): Promise<number[][]>;
}