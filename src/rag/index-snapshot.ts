import { magnitude } from "./similarity";
import type { ChunkOptions, CodeChunk, EmbeddedChunk, IndexedDocument } from "./types";

export interface IndexFingerprint {
    embeddingModelId: string;
    chunkOptions: ChunkOptions;
}

export interface IndexSnapshot {
    version: number;
    repositoryRoot: string;
    createdAt: string;

    fingerprint: IndexFingerprint;
    manifest: IndexedDocument[];
    chunks: EmbeddedChunk<CodeChunk>[];
}

export const INDEX_SNAPSHOT_VERSION = 1;

export function isSameFingerprint(
    previous: IndexFingerprint,
    current: IndexFingerprint,
): boolean {
    // TODO
    return previous.chunkOptions.chunkSize === current.chunkOptions.chunkSize &&
        previous.chunkOptions.overlap === current.chunkOptions.overlap &&
        previous.embeddingModelId === current.embeddingModelId;
}


export function assertSnapshotCompatibility(
    snapshot: IndexSnapshot,
    repositoryRoot: string,
    fingerprint: IndexFingerprint,
): void {
    // TODO
    if (snapshot.repositoryRoot !== repositoryRoot) {
        throw new Error(`The snapshot's root repository mismatch`)
    }
    if (!isSameFingerprint(snapshot.fingerprint, fingerprint)) {
        throw new Error('Snapshot fingerprint mismatch');
    }
}


export function assertSnapshotConsistency(
    snapshot: IndexSnapshot,
): void {
    // TODO
    const { manifest, chunks } = snapshot;

    const docIdSet = new Set<string>();

    for (const doc of manifest) {
        if (docIdSet.has(doc.id)) {
            throw new Error(`Repeated documentId in snapshot: ${doc.id}`);
        }
        docIdSet.add(doc.id);
    }
    const chunkIdSet = new Set<string>();
    let expectedDimension: undefined | number;
    for (const entry of chunks) {
        const { embedding, chunk } = entry;
        const { documentId, id, start, end, content, startLine, endLine } = chunk;
        if (chunkIdSet.has(id)) {
            throw new Error(`Repeated chunkId in snapshot: ${id}`);
        }
        chunkIdSet.add(chunk.id);
        if (!docIdSet.has(documentId)) {
            throw new Error(`The chunk's documentId: ${documentId} does not exist in manifest!`)
        }
        if (start >= end) {
            throw new Error(`The chunk's start and end is illegal!`);
        }
        if (content.length !== end - start) {
            throw new Error(`The chunk content length is illegal!`);
        }
        if (startLine > endLine) {
            throw new Error(`Illegal line no. !`);
        }
        const m = magnitude(embedding);
        if (m <= 0 || !Number.isFinite(m)) {
            throw new Error(`Invalid embedding magnitude: ${m}`);
        }
        if (expectedDimension === undefined) {
            expectedDimension = embedding.length;
        }
        if (expectedDimension !== embedding.length) {
            throw new Error(`The chunk with id: ${id} has different dimension!`);
        }



    }
}