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


export interface EmbeddedChunk<T extends Chunk = Chunk> {
    chunk: T;
    embedding: readonly number[];
}
export interface SearchResult<T extends Chunk = Chunk> {
    chunk: T;
    score: number;
}

export interface VectorStore<T extends Chunk = Chunk> {
    add(chunks: readonly EmbeddedChunk<T>[]): void;

    search(
        query: readonly number[],
        topK: number,
    ): SearchResult<T>[];

    removeDocument(documentId: string): number;

    clear(): void;

    readonly size: number;
    applyUpdate(update: VectorStoreUpdate<T>): void;
}

export interface EmbeddingProvider {
    embed(
        texts: readonly string[],
        signal?: AbortSignal,
    ): Promise<number[][]>;
}

export interface CodeDocument extends Document {
    contentHash: string;
    sizeBytes: number;
}

export interface CodeChunk extends Chunk {
    startLine: number;
    endLine: number;
}


export interface CodeSpan {
    start: number;
    end: number;
}

export interface CodeParser {
    parse(
        content: string,
        filePath: string,
    ): Promise<CodeSpan[]>;
}

export interface IndexedDocument {
    id: string;
    contentHash: string;
}

export interface IndexDiff {
    added: CodeDocument[];
    modified: CodeDocument[];
    deleted: string[];
    unchanged: string[];
}

export interface VectorStoreUpdate<T extends Chunk = Chunk> {
    removeDocumentIds: readonly string[];
    chunks: readonly EmbeddedChunk<T>[];
}
export interface IndexUpdateResult {
    added: number;
    modified: number;
    deleted: number;
    unchanged: number;
    embeddedChunks: number;
    totalChunks: number;
}

export interface ExportableVectorStore<T extends Chunk = Chunk>
    extends VectorStore<T> {

    exportChunks(): EmbeddedChunk<T>[];
}