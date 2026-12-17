
import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
    vi,
} from 'vitest';

import {
    mkdtemp,
    writeFile,
    mkdir,
    rm,
} from 'node:fs/promises';

import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { IncrementalIndexer } from '../../src/rag/incremental-indexer.js';
import { InMemoryVectorStore } from '../../src/rag/vector-store.js';
import { TypeScriptParser } from '../../src/rag/typescript-parser.js';

import type {
    CodeDocument,
    CodeChunk,
    CodeParser,
    EmbeddingProvider,
    ChunkOptions,
} from '../../src/rag/types.js';

// ==================== Helpers ====================

const DEFAULT_OPTIONS: ChunkOptions = {
    chunkSize: 100,
    overlap: 10,
};

function document(
    id: string,
    content: string,
): CodeDocument {
    return {
        id,
        content,
        contentHash: createHash('sha256')
            .update(content)
            .digest('hex'),
        sizeBytes: Buffer.byteLength(content, 'utf8'),
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;

    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

function createDependencies(
    options: ChunkOptions = DEFAULT_OPTIONS,
) {
    const embed = vi.fn<EmbeddingProvider['embed']>(
        async texts => texts.map(() => [1, 0]),
    );

    const provider: EmbeddingProvider = { embed };

    const store = new InMemoryVectorStore<CodeChunk>();
    const parser = new TypeScriptParser();

    const parse = vi.spyOn(parser, 'parse');

    const applyUpdate = vi.spyOn(store, 'applyUpdate');

    const indexer = new IncrementalIndexer(
        provider,
        store,
        parser,
        options,
    );

    return {
        indexer,
        store,
        parser,
        parse,
        provider,
        embed,
        applyUpdate,
    };
}

type Dependencies = ReturnType<
    typeof createDependencies
>;

function captureState(deps: Dependencies) {
    return {
        manifest: deps.indexer.getManifest(),
        size: deps.store.size,
        results: deps.store.search(
            [1, 0],
            Math.max(1, deps.store.size),
        ),
    };
}

function getDocumentIds(deps: Dependencies): string[] {
    return [
        ...new Set(
            deps.store.search(
                [1, 0],
                Math.max(1, deps.store.size),
            ).map(result => result.chunk.documentId),
        ),
    ].sort();
}

// ==================== Tests ====================

describe('IncrementalIndexer', () => {
    let deps: Dependencies;

    beforeEach(() => {
        deps = createDependencies();
    });

    describe('构造与初始状态', () => {
        it('初始 Manifest 为空', () => {
            expect(deps.indexer.getManifest())
                .toEqual([]);
        });

        it('初始 size 为 0', () => {
            expect(deps.indexer.size).toBe(0);
        });

        it.each([
            { chunkSize: 0, overlap: 0 },
            { chunkSize: -1, overlap: 0 },
            { chunkSize: 10, overlap: -1 },
            { chunkSize: 10, overlap: 10 },
            { chunkSize: 10, overlap: 11 },
            { chunkSize: 1.5, overlap: 0 },
            { chunkSize: NaN, overlap: 0 },
        ])('拒绝非法 ChunkOptions: %j', options => {
            expect(() =>
                createDependencies(options),
            ).toThrow();
        });

        it('拒绝非空 VectorStore', () => {
            deps.store.add([{
                chunk: {
                    id: 'a.ts:0',
                    documentId: 'a.ts',
                    content: 'hello',
                    index: 0,
                    start: 0,
                    end: 5,
                    startLine: 1,
                    endLine: 1,
                },
                embedding: [1, 0],
            }]);

            expect(() =>
                new IncrementalIndexer(
                    deps.provider,
                    deps.store,
                    deps.parser,
                    DEFAULT_OPTIONS,
                ),
            ).toThrow(/empty/i);
        });

        it('构造时复制 ChunkOptions', async () => {
            const options = {
                chunkSize: 10,
                overlap: 0,
            };

            const local = createDependencies(options);

            options.chunkSize = 1000;

            await local.indexer.update([
                document('a.md', 'a'.repeat(25)),
            ]);

            expect(local.store.size).toBe(3);
        });
    });

    describe('首次索引', () => {
        it('空文档数组不调用 Embedding', async () => {
            const result = await deps.indexer.update([]);

            expect(result).toEqual({
                added: 0,
                modified: 0,
                deleted: 0,
                unchanged: 0,
                embeddedChunks: 0,
                totalChunks: 0,
            });

            expect(deps.embed).not.toHaveBeenCalled();
        });

        it('首次索引单个文档', async () => {
            const doc = document(
                'a.ts',
                'const a = 1;',
            );

            const result = await deps.indexer.update([
                doc,
            ]);

            expect(result).toEqual({
                added: 1,
                modified: 0,
                deleted: 0,
                unchanged: 0,
                embeddedChunks: 1,
                totalChunks: 1,
            });

            expect(deps.indexer.getManifest())
                .toEqual([{
                    id: doc.id,
                    contentHash: doc.contentHash,
                }]);

            expect(deps.indexer.size).toBe(1);
        });

        it('多个文档合并为一次 Embedding 请求', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
                document('b.ts', 'const b = 2;'),
                document('c.ts', 'const c = 3;'),
            ]);

            expect(deps.embed).toHaveBeenCalledTimes(1);

            expect(deps.embed).toHaveBeenCalledWith([
                'const a = 1;',
                'const b = 2;',
                'const c = 3;',
            ], undefined);

            expect(deps.store.size).toBe(3);
        });

        it('保留代码 Chunk 的完整元数据', async () => {
            const content = 'const a = 1;\nconst b = 2;';

            await deps.indexer.update([
                document('src/a.ts', content),
            ]);

            const result = deps.store.search([1, 0], 1);

            expect(result[0]?.chunk).toEqual({
                id: 'src/a.ts:0',
                documentId: 'src/a.ts',
                content,
                index: 0,
                start: 0,
                end: content.length,
                startLine: 1,
                endLine: 2,
            });
        });

        it('Embedding 与 Chunk 顺序一一对应', async () => {
            deps.embed.mockResolvedValueOnce([
                [1, 0],
                [0, 1],
            ]);

            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
                document('b.ts', 'const b = 2;'),
            ]);

            expect(
                deps.store.search([1, 0], 1)[0]
                    ?.chunk.documentId,
            ).toBe('a.ts');

            expect(
                deps.store.search([0, 1], 1)[0]
                    ?.chunk.documentId,
            ).toBe('b.ts');
        });
    });

    describe('空文件与空白内容', () => {
        it('空文件保留 Manifest 但不生成向量', async () => {
            const doc = document('empty.ts', '');

            const result = await deps.indexer.update([
                doc,
            ]);

            expect(result.added).toBe(1);
            expect(result.embeddedChunks).toBe(0);
            expect(result.totalChunks).toBe(0);

            expect(deps.embed).not.toHaveBeenCalled();

            expect(deps.indexer.getManifest())
                .toEqual([{
                    id: doc.id,
                    contentHash: doc.contentHash,
                }]);
        });

        it('纯空白文档不调用 Embedding', async () => {
            const result = await deps.indexer.update([
                document('a.ts', '  \n\t\r\n'),
                document('b.md', '\t  '),
            ]);

            expect(result.added).toBe(2);
            expect(result.totalChunks).toBe(0);

            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.indexer.getManifest())
                .toHaveLength(2);
        });

        it('同时处理空白文档与有效文档', async () => {
            const result = await deps.indexer.update([
                document('a.ts', ''),
                document('b.ts', 'const b = 2;'),
                document('c.md', '   '),
            ]);

            expect(result.added).toBe(3);
            expect(result.embeddedChunks).toBe(1);
            expect(result.totalChunks).toBe(1);

            expect(deps.embed).toHaveBeenCalledWith(
                ['const b = 2;'],
                undefined,
            );
        });

        it('过滤同一文档中的纯空白 Chunk', async () => {
            const local = createDependencies({
                chunkSize: 4,
                overlap: 0,
            });

            await local.indexer.update([
                document('a.md', 'ABCD    EFGH'),
            ]);

            expect(local.embed).toHaveBeenCalledWith(
                ['ABCD', 'EFGH'],
                undefined,
            );

            expect(
                local.store.search([1, 0], 10)
                    .map(result => result.chunk.index),
            ).toEqual([0, 2]);
        });

        it('未变化的空文件不会被重复索引', async () => {
            const doc = document('a.ts', '');

            await deps.indexer.update([doc]);

            deps.parse.mockClear();

            const result = await deps.indexer.update([
                doc,
            ]);

            expect(result.unchanged).toBe(1);
            expect(result.added).toBe(0);
            expect(result.embeddedChunks).toBe(0);

            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.parse).not.toHaveBeenCalled();
        });
    });

    describe('增量更新', () => {
        it('未变化文件不重新切分和 Embedding', async () => {
            const docs = [
                document('a.ts', 'const a = 1;'),
                document('b.ts', 'const b = 2;'),
            ];

            await deps.indexer.update(docs);

            deps.embed.mockClear();
            deps.parse.mockClear();

            const before = captureState(deps);

            const result = await deps.indexer.update(
                docs,
            );

            expect(result).toEqual({
                added: 0,
                modified: 0,
                deleted: 0,
                unchanged: 2,
                embeddedChunks: 0,
                totalChunks: 2,
            });

            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.parse).not.toHaveBeenCalled();
            expect(captureState(deps)).toEqual(before);
        });

        it('仅对新增文件执行 Embedding', async () => {
            const a = document('a.ts', 'const a = 1;');
            const b = document('b.ts', 'const b = 2;');

            await deps.indexer.update([a]);

            deps.embed.mockClear();
            deps.parse.mockClear();

            const result = await deps.indexer.update([
                a, b,
            ]);

            expect(result.added).toBe(1);
            expect(result.unchanged).toBe(1);
            expect(result.totalChunks).toBe(2);

            expect(deps.parse).toHaveBeenCalledTimes(1);

            expect(deps.embed).toHaveBeenCalledWith(
                [b.content],
                undefined,
            );
        });

        it('仅对修改文件执行 Embedding', async () => {
            const a = document('a.ts', 'const a = 1;');
            const b = document('b.ts', 'const b = 2;');

            await deps.indexer.update([a, b]);

            deps.embed.mockClear();
            deps.parse.mockClear();

            const next = document(
                'a.ts',
                'const a = 100;',
            );

            const result = await deps.indexer.update([
                next, b,
            ]);

            expect(result.modified).toBe(1);
            expect(result.unchanged).toBe(1);

            expect(deps.parse).toHaveBeenCalledTimes(1);

            expect(deps.embed).toHaveBeenCalledWith(
                [next.content],
                undefined,
            );

            expect(deps.store.size).toBe(2);
        });

        it('删除文件不调用 Embedding', async () => {
            const a = document('a.ts', 'const a = 1;');
            const b = document('b.ts', 'const b = 2;');

            await deps.indexer.update([a, b]);

            deps.embed.mockClear();
            deps.parse.mockClear();

            const result = await deps.indexer.update([
                b,
            ]);

            expect(result.deleted).toBe(1);
            expect(result.unchanged).toBe(1);
            expect(result.totalChunks).toBe(1);

            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.parse).not.toHaveBeenCalled();

            expect(getDocumentIds(deps))
                .toEqual(['b.ts']);
        });

        it('文件缩短后没有残留旧 Chunk', async () => {
            const local = createDependencies({
                chunkSize: 10,
                overlap: 0,
            });

            await local.indexer.update([
                document('a.md', 'a'.repeat(35)),
            ]);

            expect(local.store.size).toBe(4);

            const result = await local.indexer.update([
                document('a.md', 'hello'),
            ]);

            expect(result.modified).toBe(1);
            expect(result.embeddedChunks).toBe(1);
            expect(result.totalChunks).toBe(1);

            const chunks = local.store.search([1, 0], 10);

            expect(chunks.map(r => r.chunk.id))
                .toEqual(['a.md:0']);

            expect(chunks[0]?.chunk.content)
                .toBe('hello');
        });

        it('文件清空后删除旧向量但保留 Manifest', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            deps.embed.mockClear();

            const empty = document('a.ts', '');

            const result = await deps.indexer.update([
                empty,
            ]);

            expect(result).toEqual({
                added: 0,
                modified: 1,
                deleted: 0,
                unchanged: 0,
                embeddedChunks: 0,
                totalChunks: 0,
            });

            expect(deps.embed).not.toHaveBeenCalled();

            expect(deps.indexer.getManifest())
                .toEqual([{
                    id: empty.id,
                    contentHash: empty.contentHash,
                }]);
        });

        it('空文件恢复内容后重新建立向量', async () => {
            await deps.indexer.update([
                document('a.ts', ''),
            ]);

            const result = await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            expect(result.modified).toBe(1);
            expect(result.totalChunks).toBe(1);
        });

        it('删除全部文件后索引为空', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
                document('b.ts', 'const b = 2;'),
            ]);

            deps.embed.mockClear();

            const result = await deps.indexer.update([]);

            expect(result.deleted).toBe(2);
            expect(result.totalChunks).toBe(0);

            expect(deps.indexer.getManifest())
                .toEqual([]);

            expect(deps.embed).not.toHaveBeenCalled();
        });

        it('文件重命名视为删除加新增', async () => {
            await deps.indexer.update([
                document('old.ts', 'const a = 1;'),
            ]);

            const result = await deps.indexer.update([
                document('new.ts', 'const a = 1;'),
            ]);

            expect(result.added).toBe(1);
            expect(result.deleted).toBe(1);
            expect(result.modified).toBe(0);

            expect(getDocumentIds(deps))
                .toEqual(['new.ts']);
        });

        it('同时处理四种变化且只发一次 Embedding', async () => {
            const a = document('a.ts', 'const a = 1;');
            const b = document('b.ts', 'const b = 2;');
            const c = document('c.ts', 'const c = 3;');

            await deps.indexer.update([a, b, c]);

            deps.embed.mockClear();

            const nextB = document(
                'b.ts',
                'const b = 200;',
            );

            const d = document('d.ts', 'const d = 4;');

            const result = await deps.indexer.update([
                a, nextB, d,
            ]);

            expect(result).toEqual({
                added: 1,
                modified: 1,
                deleted: 1,
                unchanged: 1,
                embeddedChunks: 2,
                totalChunks: 3,
            });

            expect(deps.embed).toHaveBeenCalledTimes(1);

            expect(deps.embed).toHaveBeenCalledWith([
                d.content,
                nextB.content,
            ], undefined);

            expect(getDocumentIds(deps))
                .toEqual(['a.ts', 'b.ts', 'd.ts']);
        });

        it('重复更新不会累积过期向量', async () => {
            for (let i = 0; i < 10; i++) {
                const doc = document(
                    'a.ts',
                    `const a = ${i};`,
                );

                await deps.indexer.update([doc]);

                expect(deps.store.size).toBe(1);

                expect(
                    deps.store.search([1, 0], 1)[0]
                        ?.chunk.content,
                ).toBe(doc.content);
            }
        });
    });

    describe('Manifest 与输入隔离', () => {
        it('Manifest 不包含源码和向量', async () => {
            const doc = document('a.ts', 'const a = 1;');

            await deps.indexer.update([doc]);

            expect(deps.indexer.getManifest())
                .toEqual([{
                    id: doc.id,
                    contentHash: doc.contentHash,
                }]);
        });

        it('修改返回的 Manifest 数组不影响内部状态', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            const manifest = deps.indexer.getManifest();

            manifest.length = 0;

            expect(deps.indexer.getManifest())
                .toHaveLength(1);
        });

        it('修改 Manifest 对象不影响内部状态', async () => {
            const doc = document('a.ts', 'const a = 1;');

            await deps.indexer.update([doc]);

            const item = deps.indexer.getManifest()[0];

            if (!item) {
                throw new Error('Expected manifest item');
            }

            item.id = 'modified.ts';
            item.contentHash = 'modified';

            expect(deps.indexer.getManifest())
                .toEqual([{
                    id: doc.id,
                    contentHash: doc.contentHash,
                }]);
        });

        it('更新期间修改输入数组不影响当前快照', async () => {
            const gate = deferred<number[][]>();
            const entered = deferred<void>();

            deps.embed.mockImplementationOnce(() => {
                entered.resolve(undefined);
                return gate.promise;
            });

            const doc = document('a.ts', 'const a = 1;');
            const docs = [doc];

            const task = deps.indexer.update(docs);

            await entered.promise;

            docs.length = 0;

            gate.resolve([[1, 0]]);

            await task;

            expect(deps.indexer.getManifest())
                .toHaveLength(1);

            expect(getDocumentIds(deps))
                .toEqual(['a.ts']);
        });

        it('更新期间修改文档对象不影响当前快照', async () => {
            const gate = deferred<number[][]>();
            const entered = deferred<void>();

            deps.embed.mockImplementationOnce(() => {
                entered.resolve(undefined);
                return gate.promise;
            });

            const doc = document('a.ts', 'const a = 1;');
            const original = { ...doc };

            const task = deps.indexer.update([doc]);

            await entered.promise;

            doc.id = 'modified.ts';
            doc.contentHash = 'modified-hash';
            doc.content = 'modified content';

            gate.resolve([[1, 0]]);

            await task;

            expect(deps.indexer.getManifest())
                .toEqual([{
                    id: original.id,
                    contentHash: original.contentHash,
                }]);

            expect(
                deps.store.search([1, 0], 1)[0]
                    ?.chunk.content,
            ).toBe(original.content);

            expect(getDocumentIds(deps))
                .toEqual(['a.ts']);
        });

        it('冻结的输入文档仍可正常索引', async () => {
            const docs = Object.freeze([
                Object.freeze(
                    document('a.ts', 'const a = 1;'),
                ),
            ]);

            await deps.indexer.update(docs);

            expect(deps.store.size).toBe(1);
        });
    });

    describe('异常与原子性', () => {
        it('重复文档 ID 时拒绝更新', async () => {
            const doc = document('a.ts', 'const a = 1;');

            await expect(
                deps.indexer.update([doc, doc]),
            ).rejects.toThrow(/duplicate/i);

            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.indexer.getManifest())
                .toEqual([]);
        });

        it('Parser 失败时保留旧索引', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            const before = captureState(deps);

            deps.parse.mockRejectedValueOnce(
                new Error('Parser failed'),
            );

            await expect(
                deps.indexer.update([
                    document('a.ts', 'const a = 2;'),
                ]),
            ).rejects.toThrow('Parser failed');

            expect(captureState(deps)).toEqual(before);
        });

        it('Embedding 失败时保留旧索引', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            const before = captureState(deps);

            deps.embed.mockRejectedValueOnce(
                new Error('Embedding failed'),
            );

            await expect(
                deps.indexer.update([
                    document('b.ts', 'const b = 2;'),
                ]),
            ).rejects.toThrow('Embedding failed');

            expect(captureState(deps)).toEqual(before);
        });

        it.each([
            {
                name: '向量数量不足',
                vectors: [],
            },
            {
                name: '向量数量过多',
                vectors: [[1, 0], [0, 1]],
            },
            {
                name: '向量数组存在空槽',
                vectors: new Array<number[]>(1),
            },
            {
                name: '零向量',
                vectors: [[0, 0]],
            },
            {
                name: '非法数值',
                vectors: [[NaN, 0]],
            },
            {
                name: '空向量',
                vectors: [[]],
            },
        ])('拒绝 $name 且保留旧索引', async ({
            vectors,
        }) => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            const before = captureState(deps);

            deps.embed.mockResolvedValueOnce(vectors);

            await expect(
                deps.indexer.update([
                    document('a.ts', 'const a = 2;'),
                ]),
            ).rejects.toThrow();

            expect(captureState(deps)).toEqual(before);
        });

        it('部分更新维度不一致时保留旧索引', async () => {
            const a = document('a.ts', 'const a = 1;');
            const b = document('b.ts', 'const b = 2;');

            await deps.indexer.update([a, b]);

            const before = captureState(deps);

            deps.embed.mockResolvedValueOnce([
                [1, 0, 0],
            ]);

            await expect(
                deps.indexer.update([
                    a,
                    document('b.ts', 'const b = 3;'),
                ]),
            ).rejects.toThrow();

            expect(captureState(deps)).toEqual(before);
        });

        it('applyUpdate 抛出异常时不提交 Manifest', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            const before = captureState(deps);

            deps.applyUpdate.mockImplementationOnce(() => {
                throw new Error('Commit failed');
            });

            await expect(
                deps.indexer.update([
                    document('b.ts', 'const b = 2;'),
                ]),
            ).rejects.toThrow('Commit failed');

            expect(captureState(deps)).toEqual(before);
        });

        it('一次更新只调用一次 applyUpdate', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
                document('b.ts', 'const b = 2;'),
            ]);

            expect(deps.applyUpdate)
                .toHaveBeenCalledTimes(1);
        });

        it('更新失败后可以正常重试', async () => {
            const doc = document('a.ts', 'const a = 1;');

            deps.embed.mockRejectedValueOnce(
                new Error('Temporary failure'),
            );

            await expect(
                deps.indexer.update([doc]),
            ).rejects.toThrow();

            const result = await deps.indexer.update([
                doc,
            ]);

            expect(result.added).toBe(1);
            expect(result.totalChunks).toBe(1);
        });
    });

    describe('取消机制', () => {
        it('预先取消时不执行任何索引操作', async () => {
            const controller = new AbortController();
            const reason = new Error('Cancelled');

            controller.abort(reason);

            await expect(
                deps.indexer.update([
                    document('a.ts', 'const a = 1;'),
                ], controller.signal),
            ).rejects.toBe(reason);

            expect(deps.parse).not.toHaveBeenCalled();
            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.applyUpdate)
                .not.toHaveBeenCalled();
        });

        it('Parser 执行期间取消时不调用 Embedding', async () => {
            const controller = new AbortController();
            const reason = new Error('Parser cancelled');

            const gate = deferred<
                Awaited<ReturnType<CodeParser['parse']>>
            >();

            const entered = deferred<void>();

            deps.parse.mockImplementationOnce(() => {
                entered.resolve(undefined);
                return gate.promise;
            });

            const task = deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ], controller.signal);

            await entered.promise;

            controller.abort(reason);

            gate.resolve([]);

            await expect(task).rejects.toBe(reason);

            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.applyUpdate)
                .not.toHaveBeenCalled();
        });

        it('Embedding 忽略取消信号时仍阻止提交', async () => {
            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            const before = captureState(deps);

            const gate = deferred<number[][]>();
            const entered = deferred<void>();

            deps.embed.mockImplementationOnce(() => {
                entered.resolve(undefined);
                return gate.promise;
            });

            const controller = new AbortController();
            const reason = new Error('Embedding cancelled');

            const task = deps.indexer.update([
                document('a.ts', 'const a = 2;'),
            ], controller.signal);

            await entered.promise;

            controller.abort(reason);
            gate.resolve([[1, 0]]);

            await expect(task).rejects.toBe(reason);

            expect(captureState(deps)).toEqual(before);
        });

        it('将 signal 传递给 EmbeddingProvider', async () => {
            const controller = new AbortController();

            await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ], controller.signal);

            expect(deps.embed).toHaveBeenCalledWith(
                ['const a = 1;'],
                controller.signal,
            );
        });

        it('取消任务后允许重新更新', async () => {
            const controller = new AbortController();
            const reason = new Error('Cancelled');

            deps.embed.mockImplementationOnce(async () => {
                controller.abort(reason);
                return [[1, 0]];
            });

            const doc = document('a.ts', 'const a = 1;');

            await expect(
                deps.indexer.update(
                    [doc],
                    controller.signal,
                ),
            ).rejects.toBe(reason);

            const result = await deps.indexer.update([
                doc,
            ]);

            expect(result.totalChunks).toBe(1);
        });
    });

    describe('并发控制', () => {
        it('拒绝并发 update', async () => {
            const gate = deferred<number[][]>();
            const entered = deferred<void>();

            deps.embed.mockImplementationOnce(() => {
                entered.resolve(undefined);
                return gate.promise;
            });

            const task = deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            await entered.promise;

            await expect(
                deps.indexer.update([
                    document('b.ts', 'const b = 2;'),
                ]),
            ).rejects.toThrow(/already in progress/i);

            gate.resolve([[1, 0]]);
            await task;

            expect(getDocumentIds(deps))
                .toEqual(['a.ts']);
        });

        it('被拒绝的任务不会提前释放锁', async () => {
            const gate = deferred<number[][]>();
            const entered = deferred<void>();

            deps.embed.mockImplementationOnce(() => {
                entered.resolve(undefined);
                return gate.promise;
            });

            const task = deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            await entered.promise;

            for (let i = 0; i < 3; i++) {
                await expect(
                    deps.indexer.update([]),
                ).rejects.toThrow(/already in progress/i);
            }

            gate.resolve([[1, 0]]);
            await task;

            const result = await deps.indexer.update([]);

            expect(result.deleted).toBe(1);
            expect(result.totalChunks).toBe(0);
        });

        it('快照创建失败时正确释放锁', async () => {
            const invalid: CodeDocument = {
                id: 'a.ts',
                get content(): string {
                    throw new Error('Snapshot failed');
                },
                contentHash: 'hash-a',
                sizeBytes: 10,
            };

            await expect(
                deps.indexer.update([invalid]),
            ).rejects.toThrow('Snapshot failed');

            const result = await deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            expect(result.totalChunks).toBe(1);
        });

        it('Parser 失败后正确释放锁', async () => {
            deps.parse.mockRejectedValueOnce(
                new Error('Parser failed'),
            );

            const doc = document('a.ts', 'const a = 1;');

            await expect(
                deps.indexer.update([doc]),
            ).rejects.toThrow('Parser failed');

            const result = await deps.indexer.update([
                doc,
            ]);

            expect(result.totalChunks).toBe(1);
        });

        it('提交失败后正确释放锁', async () => {
            deps.applyUpdate.mockImplementationOnce(() => {
                throw new Error('Commit failed');
            });

            const doc = document('a.ts', 'const a = 1;');

            await expect(
                deps.indexer.update([doc]),
            ).rejects.toThrow('Commit failed');

            const result = await deps.indexer.update([
                doc,
            ]);

            expect(result.totalChunks).toBe(1);
        });
    });

    describe('updateRepository 集成测试', () => {
        let root: string;

        beforeEach(async () => {
            root = await mkdtemp(
                path.join(tmpdir(), 'dev-agent-indexer-'),
            );
        });

        afterEach(async () => {
            await rm(root, {
                recursive: true,
                force: true,
            });
        });

        it('扫描真实仓库并建立索引', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            await mkdir(path.join(root, 'src'));

            await writeFile(
                path.join(root, 'src', 'b.ts'),
                'const b = 2;',
            );

            const result =
                await deps.indexer.updateRepository(root);

            expect(result.added).toBe(2);
            expect(result.totalChunks).toBe(2);

            expect(getDocumentIds(deps))
                .toEqual(['a.ts', 'src/b.ts']);
        });

        it('遵循 Repository Scanner 文件过滤规则', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            await writeFile(
                path.join(root, '.env'),
                'TEST_PLACEHOLDER=ignored',
            );

            await writeFile(
                path.join(root, 'image.png'),
                'ignored',
            );

            await mkdir(path.join(root, 'node_modules'));

            await writeFile(
                path.join(root, 'node_modules', 'b.ts'),
                'const b = 2;',
            );

            const result =
                await deps.indexer.updateRepository(root);

            expect(result.added).toBe(1);
            expect(getDocumentIds(deps))
                .toEqual(['a.ts']);
        });

        it('真实文件未变化时不重新 Embedding', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            await deps.indexer.updateRepository(root);

            deps.embed.mockClear();
            deps.parse.mockClear();

            const result =
                await deps.indexer.updateRepository(root);

            expect(result.unchanged).toBe(1);
            expect(result.embeddedChunks).toBe(0);

            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.parse).not.toHaveBeenCalled();
        });

        it('真实文件发生新增、修改和删除', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            await writeFile(
                path.join(root, 'b.ts'),
                'const b = 2;',
            );

            await deps.indexer.updateRepository(root);

            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 100;',
            );

            await rm(path.join(root, 'b.ts'));

            await writeFile(
                path.join(root, 'c.ts'),
                'const c = 3;',
            );

            deps.embed.mockClear();

            const result =
                await deps.indexer.updateRepository(root);

            expect(result.added).toBe(1);
            expect(result.modified).toBe(1);
            expect(result.deleted).toBe(1);
            expect(result.totalChunks).toBe(2);

            expect(deps.embed).toHaveBeenCalledTimes(1);

            expect(getDocumentIds(deps))
                .toEqual(['a.ts', 'c.ts']);
        });

        it('真实文件清空时清理旧向量', async () => {
            const file = path.join(root, 'a.ts');

            await writeFile(file, 'const a = 1;');

            await deps.indexer.updateRepository(root);

            await writeFile(file, '');

            const result =
                await deps.indexer.updateRepository(root);

            expect(result.modified).toBe(1);
            expect(result.totalChunks).toBe(0);

            expect(deps.indexer.getManifest())
                .toHaveLength(1);
        });

        it('空仓库删除所有旧索引', async () => {
            const file = path.join(root, 'a.ts');

            await writeFile(file, 'const a = 1;');

            await deps.indexer.updateRepository(root);

            await rm(file);

            const result =
                await deps.indexer.updateRepository(root);

            expect(result.deleted).toBe(1);
            expect(result.totalChunks).toBe(0);
        });

        it('扫描失败时保留旧状态并释放锁', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            await deps.indexer.updateRepository(root);

            const before = captureState(deps);

            await writeFile(
                path.join(root, 'b.ts'),
                'const b = 2;',
            );

            await expect(
                deps.indexer.updateRepository(root, {
                    scan: { maxFiles: 1 },
                }),
            ).rejects.toThrow();

            expect(captureState(deps)).toEqual(before);

            const result =
                await deps.indexer.updateRepository(root);

            expect(result.added).toBe(1);
            expect(result.totalChunks).toBe(2);
        });

        it('加载失败时保留旧状态并释放锁', async () => {
            const file = path.join(root, 'a.ts');

            await writeFile(file, 'const a = 1;');

            await deps.indexer.updateRepository(root);

            const before = captureState(deps);

            await writeFile(file, 'a'.repeat(100));

            await expect(
                deps.indexer.updateRepository(root, {
                    load: { maxFileSize: 10 },
                }),
            ).rejects.toThrow();

            expect(captureState(deps)).toEqual(before);

            const result =
                await deps.indexer.updateRepository(root);

            expect(result.modified).toBe(1);
        });

        it('非法 UTF-8 文件导致本次索引失败', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                Buffer.from([0xff, 0xfe]),
            );

            await expect(
                deps.indexer.updateRepository(root),
            ).rejects.toThrow();

            expect(deps.indexer.getManifest())
                .toEqual([]);

            expect(deps.store.size).toBe(0);
            expect(deps.embed).not.toHaveBeenCalled();
        });

        it('预先取消时不执行仓库索引', async () => {
            const controller = new AbortController();
            const reason = new Error('Cancelled');

            controller.abort(reason);

            await expect(
                deps.indexer.updateRepository(
                    root, {}, controller.signal,
                ),
            ).rejects.toBe(reason);

            expect(deps.embed).not.toHaveBeenCalled();
        });

        it('扫描阶段取消时不提交索引', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            const controller = new AbortController();
            const reason = new Error('Scan cancelled');

            const task = deps.indexer.updateRepository(
                root, {}, controller.signal,
            );

            controller.abort(reason);

            await expect(task).rejects.toBe(reason);

            expect(deps.embed).not.toHaveBeenCalled();
            expect(deps.indexer.getManifest())
                .toEqual([]);

            await deps.indexer.updateRepository(root);

            expect(deps.store.size).toBe(1);
        });

        it('扫描开始后立即拒绝 update', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            const task =
                deps.indexer.updateRepository(root);

            await expect(
                deps.indexer.update([]),
            ).rejects.toThrow(/already in progress/i);

            await task;

            expect(deps.store.size).toBe(1);
        });

        it('update 期间拒绝 updateRepository', async () => {
            const gate = deferred<number[][]>();
            const entered = deferred<void>();

            deps.embed.mockImplementationOnce(() => {
                entered.resolve(undefined);
                return gate.promise;
            });

            const task = deps.indexer.update([
                document('a.ts', 'const a = 1;'),
            ]);

            await entered.promise;

            await expect(
                deps.indexer.updateRepository(root),
            ).rejects.toThrow(/already in progress/i);

            gate.resolve([[1, 0]]);
            await task;

            expect(deps.store.size).toBe(1);
        });

        it('拒绝两个并发的仓库更新', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            const task =
                deps.indexer.updateRepository(root);

            await expect(
                deps.indexer.updateRepository(root),
            ).rejects.toThrow(/already in progress/i);

            await task;

            expect(deps.store.size).toBe(1);
        });

        it('扫描期间修改 scan 配置不影响当前任务', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            await writeFile(
                path.join(root, 'b.ts'),
                'const b = 2;',
            );

            const options = {
                scan: { maxFiles: 10 },
            };

            const task = deps.indexer.updateRepository(
                root, options,
            );

            options.scan.maxFiles = 1;

            const result = await task;

            expect(result.added).toBe(2);
        });

        it('扫描期间修改 load 配置不影响当前任务', async () => {
            await writeFile(
                path.join(root, 'a.ts'),
                'const a = 1;',
            );

            const options = {
                load: { maxFileSize: 100 },
            };

            const task = deps.indexer.updateRepository(
                root, options,
            );

            options.load.maxFileSize = 1;

            const result = await task;

            expect(result.added).toBe(1);
            expect(result.totalChunks).toBe(1);
        });
    });
});
