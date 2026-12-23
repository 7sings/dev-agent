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
        // 校验并保存 options
        this.options = ChunkOptionsSchema.parse(options);
    }

    getManifest(): IndexedDocument[] {
        // 返回当前 Manifest 的独立副本
        return this.manifest.map(item => ({ ...item }));
    }

    get size(): number {
        // 返回向量数量
        return this.vectorStore.size;
    }

    private async embedDocuments(
        documents: readonly CodeDocument[],
        signal?: AbortSignal,
    ): Promise<EmbeddedChunk<CodeChunk>[]> {
        // 检查取消状态
        signal?.throwIfAborted();
        // 遍历文档，执行 Code-aware Chunking
        const chunks: CodeChunk[] = [];

        for (const doc of documents) {
            signal?.throwIfAborted();

            const codeChunks = await chunkCodeDocument(
                doc,
                this.parser,
                this.options,
            );

            signal?.throwIfAborted();
            // 过滤空白 Chunk

            for (const chunk of codeChunks) {
                if (/\S/.test(chunk.content)) {
                    chunks.push(chunk);
                }
            }
        }
        if (chunks.length === 0) {
            return [];
        }
        // 批量调用 EmbeddingProvider
        const embeddings = await this.embeddingProvider.embed(chunks.map(chunk => chunk.content), signal);
        signal?.throwIfAborted();
        if (embeddings.length !== chunks.length) {
            throw new Error('Embedding count mismatch');
        }
        // 组装并返回 EmbeddedChunk[]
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
        // 检查取消状态
        signal?.throwIfAborted();
        // 计算 Diff
        const diff = computeIndexDiff(this.manifest, documents);
        // 对新增和修改的文档执行 Embedding
        const { added, modified, deleted, unchanged } = diff;

        const embeddedChunks = await this.embedDocuments(
            [...added, ...modified],
            signal,
        );

        signal?.throwIfAborted();
        // 收集需要删除旧向量的文档 ID
        const modifiedDocIds = modified.map(doc => doc.id);

        // 构建 nextManifest
        const nextManifest: IndexedDocument[] = documents.map(item => ({
            id: item.id,
            contentHash: item.contentHash
        }))

        // 最后一次取消检查
        signal?.throwIfAborted();

        // 原子更新 VectorStore
        this.vectorStore.applyUpdate({ removeDocumentIds: [...modifiedDocIds, ...deleted], chunks: embeddedChunks });
        // 提交 Manifest
        this.manifest = nextManifest;
        // 返回统计结果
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
        // 检查取消状态
        signal?.throwIfAborted();
        // 检查是否已经持锁
        if (this.updating) {
            throw new Error('Index update already in progress');

        }
        // 获取锁
        this.updating = true;

        // 执行 task
        try {
            return await task();
        } finally {
            // finally 释放锁

            this.updating = false;
        }

    }

    async updateRepository(
        root: string,
        options: RepositoryUpdateOptions = {},
        signal?: AbortSignal,
    ): Promise<IndexUpdateResult> {
        return this.withUpdateLock(async () => {
            // 保存独立的 scan 和 load 配置
            const scan = { ...options.scan };
            const load = { ...options.load };
            // 扫描仓库
            const files = await scanRepository(root, scan, signal);
            signal?.throwIfAborted();

            // 加载文档
            const documents = await loadDocuments(root, files, load, signal);
            signal?.throwIfAborted();

            // 调用 executeUpdate
            return this.executeUpdate(documents, signal);
        }, signal);
    }

    restoreSnapshot(
        snapshot: IndexSnapshot,
        repositoryRoot: string,
        embeddingModelId: string,
    ): void {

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

