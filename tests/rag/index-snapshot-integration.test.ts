import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import {
    mkdtemp,
    realpath,
    rm,
} from 'node:fs/promises';

import os from 'node:os';
import path from 'node:path';

import type {
    CodeChunk,
    CodeDocument,
} from '../../src/rag/types.js';

import {
    IncrementalIndexer,
} from '../../src/rag/incremental-indexer.js';

import {
    InMemoryVectorStore,
} from '../../src/rag/vector-store.js';

import {
    TypeScriptParser,
} from '../../src/rag/typescript-parser.js';

import {
    saveIndexSnapshot,
    loadIndexSnapshot,
} from '../../src/rag/index-persistence.js';

describe('Index snapshot integration', () => {
    const modelId = 'bge-m3:v1';

    const options = {
        chunkSize: 500,
        overlap: 50,
    };

    let root: string;
    let filePath: string;

    function createDocument(
        id: string,
        content: string,
        contentHash: string,
    ): CodeDocument {
        return {
            id,
            content,
            contentHash,
            sizeBytes: Buffer.byteLength(content),
        };
    }

    function createIndexer() {
        const embed = vi.fn(
            async (texts: readonly string[]) =>
                texts.map(() => [3, 4]),
        );

        const store =
            new InMemoryVectorStore<CodeChunk>();

        const indexer = new IncrementalIndexer(
            { embed },
            store,
            new TypeScriptParser(),
            options,
        );

        return { indexer, store, embed };
    }

    beforeEach(async () => {
        root = await realpath(
            await mkdtemp(
                path.join(os.tmpdir(), 'rag-integration-'),
            ),
        );

        filePath = path.join(root, 'index.json');
    });

    afterEach(async () => {
        await rm(root, {
            recursive: true,
            force: true,
        });
    });

    it('保存恢复后继续增量索引，未变化文件不重新 Embedding', async () => {
        const a = createDocument(
            'a.ts',
            'export const a = 1;',
            'hash-a-v1',
        );

        const b = createDocument(
            'b.ts',
            '   ',
            'hash-b-v1',
        );

        // 首次建立索引
        const first = createIndexer();

        await first.indexer.update([a, b]);

        const snapshot = first.indexer.createSnapshot(
            root,
            modelId,
        );

        await saveIndexSnapshot(filePath, snapshot);

        // 模拟程序重新启动
        const second = createIndexer();

        const loaded = await loadIndexSnapshot(filePath);

        second.indexer.restoreSnapshot(
            loaded,
            root,
            modelId,
        );

        expect(second.indexer.getManifest()).toEqual(
            first.indexer.getManifest(),
        );

        expect(second.store.exportChunks()).toEqual(
            first.store.exportChunks(),
        );

        expect(second.store.search([3, 4], 1)).toEqual(
            first.store.search([3, 4], 1),
        );

        // 恢复过程不调用模型
        expect(second.embed).not.toHaveBeenCalled();

        // 文件未变化，不重新计算向量
        const unchanged = await second.indexer.update([a, b]);

        expect(unchanged).toMatchObject({
            added: 0,
            modified: 0,
            deleted: 0,
            unchanged: 2,
            embeddedChunks: 0,
        });

        expect(second.embed).not.toHaveBeenCalled();

        // 修改 a.ts 后，仅重新索引 a.ts
        const modifiedA = createDocument(
            'a.ts',
            'export const a = 2;',
            'hash-a-v2',
        );

        const updated = await second.indexer.update([
            modifiedA,
            b,
        ]);

        expect(updated).toMatchObject({
            modified: 1,
            unchanged: 1,
            embeddedChunks: 1,
        });

        expect(second.embed).toHaveBeenCalledTimes(1);
        expect(second.store.size).toBe(1);
    });

    it('修改导出快照不影响原有索引状态', async () => {
        const { indexer } = createIndexer();

        await indexer.update([
            createDocument(
                'a.ts',
                'export const a = 1;',
                'hash-a',
            ),
        ]);

        const snapshot = indexer.createSnapshot(
            root,
            modelId,
        );

        snapshot.fingerprint.chunkOptions.chunkSize = 999;
        snapshot.manifest.length = 0;

        const entry = snapshot.chunks[0];

        if (!entry) {
            throw new Error('Expected an exported chunk');
        }

        entry.chunk.content = 'modified';
        (entry.embedding as number[])[0] = 999;

        const next = indexer.createSnapshot(root, modelId);

        expect(next.fingerprint.chunkOptions.chunkSize)
            .toBe(500);

        expect(next.manifest).toHaveLength(1);

        expect(next.chunks[0]?.chunk.content)
            .toBe('export const a = 1;');

        expect(next.chunks[0]?.embedding)
            .toEqual([0.6, 0.8]);
    });

    it('不兼容的恢复保持旧状态，并拒绝向非空 Indexer 恢复', async () => {
        const first = createIndexer();

        // 仅索引空白文件：Manifest 有记录，Store 为空
        await first.indexer.update([
            createDocument('a.ts', '   ', 'hash-a'),
        ]);

        const snapshot = first.indexer.createSnapshot(
            root,
            modelId,
        );

        const second = createIndexer();

        expect(() =>
            second.indexer.restoreSnapshot(
                snapshot,
                root,
                'other-model',
            ),
        ).toThrow();

        expect(second.indexer.getManifest()).toEqual([]);
        expect(second.store.size).toBe(0);

        second.indexer.restoreSnapshot(
            snapshot,
            root,
            modelId,
        );

        expect(second.store.size).toBe(0);
        expect(second.indexer.getManifest()).toHaveLength(1);

        // 虽然 Store 为空，Indexer 已经存在历史记录
        expect(() =>
            second.indexer.restoreSnapshot(
                snapshot,
                root,
                modelId,
            ),
        ).toThrow('Indexer must be empty before restoring');
    });

    it('更新期间禁止导出及恢复快照', async () => {
        const { indexer } = createIndexer();

        const snapshot = indexer.createSnapshot(
            root,
            modelId,
        );

        const pending = indexer.update([
            createDocument(
                'a.ts',
                'export const a = 1;',
                'hash-a',
            ),
        ]);

        try {
            expect(() =>
                indexer.createSnapshot(root, modelId),
            ).toThrow('Index update already in progress');

            expect(() =>
                indexer.restoreSnapshot(
                    snapshot,
                    root,
                    modelId,
                ),
            ).toThrow('Index update already in progress');
        } finally {
            await pending;
        }
    });
});