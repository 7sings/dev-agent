import type {
    CodeDocument,
    CodeChunk,
    CodeParser,
    ChunkOptions,
    EmbeddingProvider,
    VectorStore,
    IndexedDocument,
    IndexUpdateResult,
    CodeSpan,
    ExportableVectorStore,
} from './types.js';

import type { EmbeddedChunk } from './types.js';
import { chunkCodeDocument } from './code-chunker.js';

import { ChunkOptionsSchema } from './types.js';
import { computeIndexDiff } from './index-diff.js';

import {
    scanRepository,
    type ScanOptions,
} from './repository-scanner.js';

import {
    loadDocuments,
    type LoadOptions,
} from './document-loader.js';
import { assertSnapshotCompatibility, assertSnapshotConsistency, INDEX_SNAPSHOT_VERSION, isSameFingerprint, type IndexFingerprint, type IndexSnapshot } from './index-snapshot.js';

export interface RepositoryUpdateOptions {
    scan?: ScanOptions;
    load?: LoadOptions;
}

export class IncrementalIndexer {
    private manifest: IndexedDocument[] = [];

    private readonly options: ChunkOptions;
    private updating = false;

    constructor(
        private readonly embeddingProvider: EmbeddingProvider,
        private readonly vectorStore: ExportableVectorStore<CodeChunk>,
        private readonly parser: CodeParser,
        options: ChunkOptions,
    ) {
        if (vectorStore.size !== 0) {
            throw new Error('VectorStore must be empty during initialization');
        }
        // TODO: 校验并保存 options
        this.options = ChunkOptionsSchema.parse(options);
    }

    getManifest(): IndexedDocument[] {
        // TODO: 返回当前 Manifest 的独立副本
        return this.manifest.map(item => ({ ...item }));
    }

    get size(): number {
        // TODO: 返回向量数量
        return this.vectorStore.size;
    }

    private async embedDocuments(
        documents: readonly CodeDocument[],
        signal?: AbortSignal,
    ): Promise<EmbeddedChunk<CodeChunk>[]> {
        // TODO 1：检查取消状态
        signal?.throwIfAborted();
        // TODO 2：遍历文档，执行 Code-aware Chunking
        const chunks: CodeChunk[] = [];

        for (const doc of documents) {
            signal?.throwIfAborted();

            const codeChunks = await chunkCodeDocument(
                doc,
                this.parser,
                this.options,
            );

            signal?.throwIfAborted();
            // TODO 3：过滤空白 Chunk

            for (const chunk of codeChunks) {
                if (/\S/.test(chunk.content)) {
                    chunks.push(chunk);
                }
            }
        }
        if (chunks.length === 0) {
            return [];
        }
        // TODO 4：批量调用 EmbeddingProvider
        const embeddings = await this.embeddingProvider.embed(chunks.map(chunk => chunk.content), signal);
        signal?.throwIfAborted();
        if (embeddings.length !== chunks.length) {
            throw new Error('Embedding count mismatch');
        }
        // TODO 6：组装并返回 EmbeddedChunk[]
        return chunks.map((chunk, index) => {
            const embedding = embeddings[index];

            if (embedding === undefined) {
                throw new Error(`Missing embedding at index: ${index}`);
            }

            return {
                chunk,
                embedding,
            };
        });
    }

    async update(
        documents: readonly CodeDocument[],
        signal?: AbortSignal,
    ): Promise<IndexUpdateResult> {
        return this.withUpdateLock(async () => {
            const snapshot = documents.map(doc => ({ ...doc }));

            return this.executeUpdate(snapshot, signal);
        }, signal);
    }

    private async executeUpdate(
        documents: readonly CodeDocument[],
        signal?: AbortSignal,
    ): Promise<IndexUpdateResult> {
        // TODO 1：检查取消状态
        signal?.throwIfAborted();
        // TODO 2：计算 Diff
        const diff = computeIndexDiff(this.manifest, documents);
        // TODO 3：对新增和修改的文档执行 Embedding
        const { added, modified, deleted, unchanged } = diff;

        const embeddedChunks = await this.embedDocuments(
            [...added, ...modified],
            signal,
        );

        signal?.throwIfAborted();
        // TODO 4：收集需要删除旧向量的文档 ID
        const modifiedDocIds = modified.map(doc => doc.id);

        // TODO 5：构建 nextManifest
        const nextManifest: IndexedDocument[] = documents.map(item => ({
            id: item.id,
            contentHash: item.contentHash
        }))

        // TODO 6：最后一次取消检查
        signal?.throwIfAborted();

        // TODO 7：原子更新 VectorStore
        this.vectorStore.applyUpdate({ removeDocumentIds: [...modifiedDocIds, ...deleted], chunks: embeddedChunks });
        // TODO 8：提交 Manifest
        this.manifest = nextManifest;
        // TODO 9：返回统计结果
        return {
            added: added.length,
            modified: modified.length,
            deleted: deleted.length,
            unchanged: unchanged.length,
            embeddedChunks: embeddedChunks.length,
            totalChunks: this.vectorStore.size
        }
    }

    private async withUpdateLock<T>(
        task: () => Promise<T>,
        signal?: AbortSignal,
    ): Promise<T> {
        // TODO 1：检查取消状态
        signal?.throwIfAborted();
        // TODO 2：检查是否已经持锁
        if (this.updating) {
            throw new Error('Index update already in progress');

        }
        // TODO 3：获取锁
        this.updating = true;

        // TODO 4：执行 task
        try {
            return await task();
        } finally {
            // TODO 5：finally 释放锁

            this.updating = false;
        }

    }

    async updateRepository(
        root: string,
        options: RepositoryUpdateOptions = {},
        signal?: AbortSignal,
    ): Promise<IndexUpdateResult> {
        return this.withUpdateLock(async () => {
            // TODO 1：保存独立的 scan 和 load 配置
            const scan = { ...options.scan };
            const load = { ...options.load };
            // TODO 2：扫描仓库
            const files = await scanRepository(root, scan, signal);
            signal?.throwIfAborted();

            // TODO 3：加载文档
            const documents = await loadDocuments(root, files, load, signal);
            signal?.throwIfAborted();

            // TODO 4：调用 executeUpdate
            return this.executeUpdate(documents, signal);
        }, signal);
    }

    restoreSnapshot(
        snapshot: IndexSnapshot,
        repositoryRoot: string,
        embeddingModelId: string,
    ): void {
        // TODO
        if (this.updating) {
            throw new Error('Index update already in progress');
        }

        if (
            this.manifest.length !== 0 ||
            this.vectorStore.size !== 0
        ) {
            throw new Error('Indexer must be empty before restoring');
        }

        const fingerprint: IndexFingerprint = {
            embeddingModelId,
            chunkOptions: this.options
        }

        assertSnapshotCompatibility(snapshot, repositoryRoot, fingerprint);

        assertSnapshotConsistency(snapshot);


        const newManifest = snapshot.manifest.map(doc => ({ ...doc }));

        this.vectorStore.applyUpdate({
            chunks: snapshot.chunks,
            removeDocumentIds: []
        })

        this.manifest = newManifest;
    }
    createSnapshot(
        repositoryRoot: string,
        embeddingModelId: string,
    ): IndexSnapshot {
        // TODO
        if (this.updating) {
            throw new Error('Index update already in progress');
        }
        return {
            version: INDEX_SNAPSHOT_VERSION,
            repositoryRoot,
            createdAt: new Date().toISOString(),
            fingerprint: {
                embeddingModelId,
                chunkOptions: { ...this.options }
            },
            manifest: this.getManifest(),
            chunks: this.vectorStore.exportChunks()
        }
    }
}

