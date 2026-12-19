
import {
    describe,
    it,
    expect,
    beforeEach,
    vi,
} from 'vitest';

import { retrieveChunks, Retriever } from '../../src/rag/retriever.js';
import {
    InMemoryVectorStore,
} from '../../src/rag/vector-store.js';

import type {
    Document,
    ChunkOptions,
    EmbeddingProvider,
    VectorStore,
    EmbeddedChunk,
    SearchResult,
    CodeChunk,
} from '../../src/rag/types.js';

const options: ChunkOptions = {
    chunkSize: 4,
    overlap: 1,
};

const createDocument = (
    content: string,
    id = 'doc-1',
): Document => ({
    id,
    content,
});

function createDependencies() {
    const embed = vi.fn<EmbeddingProvider['embed']>();
    const add = vi.fn<VectorStore['add']>();
    const search = vi.fn<VectorStore['search']>();
    const removeDocument =
        vi.fn<VectorStore['removeDocument']>();
    const clear = vi.fn<VectorStore['clear']>();
    const applyUpdate = vi.fn<VectorStore['applyUpdate']>();

    const provider = { embed };

    const store = {
        add,
        search,
        removeDocument,
        clear,
        size: 1,
        applyUpdate,
    };

    embed.mockImplementation(async texts =>
        texts.map(() => [1, 0]),
    );

    search.mockReturnValue([]);
    removeDocument.mockReturnValue(0);

    return {
        provider,
        store,
        retriever: new Retriever(provider, store),
    };
}

describe('Retriever unit tests', () => {
    let deps: ReturnType<typeof createDependencies>;

    beforeEach(() => {
        deps = createDependencies();
    });

    describe('indexDocuments 基础行为', () => {
        it('空文档数组返回 0', async () => {
            await expect(
                deps.retriever.indexDocuments([], options),
            ).resolves.toBe(0);

            expect(deps.provider.embed).not.toHaveBeenCalled();
            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('空字符串文档不产生 Chunk', async () => {
            await expect(
                deps.retriever.indexDocuments([
                    createDocument(''),
                ], options),
            ).resolves.toBe(0);

            expect(deps.provider.embed).not.toHaveBeenCalled();
            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('全部为空白 Chunk 时不调用 Provider', async () => {
            await expect(
                deps.retriever.indexDocuments([
                    createDocument('   \n\t  '),
                ], options),
            ).resolves.toBe(0);

            expect(deps.provider.embed).not.toHaveBeenCalled();
            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('多个文档通过一次批量 Embedding', async () => {
            const documents = [
                createDocument('ABCDEFG', 'doc-1'),
                createDocument('XYZ', 'doc-2'),
            ];

            await expect(
                deps.retriever.indexDocuments(
                    documents,
                    options,
                ),
            ).resolves.toBe(3);

            expect(deps.provider.embed).toHaveBeenCalledTimes(1);
            expect(deps.provider.embed).toHaveBeenCalledWith(
                ['ABCD', 'DEFG', 'XYZ'],
                undefined,
            );

            expect(deps.store.add).toHaveBeenCalledTimes(1);
        });

        it('过滤空白 Chunk 并保留原始 metadata', async () => {
            await expect(
                deps.retriever.indexDocuments([
                    createDocument('ABCD    EFGH'),
                ], {
                    chunkSize: 4,
                    overlap: 0,
                }),
            ).resolves.toBe(2);

            expect(deps.provider.embed).toHaveBeenCalledWith(
                ['ABCD', 'EFGH'],
                undefined,
            );

            expect(deps.store.add).toHaveBeenCalledWith([
                {
                    chunk: {
                        id: 'doc-1:0',
                        documentId: 'doc-1',
                        content: 'ABCD',
                        index: 0,
                        start: 0,
                        end: 4,
                    },
                    embedding: [1, 0],
                },
                {
                    chunk: {
                        id: 'doc-1:2',
                        documentId: 'doc-1',
                        content: 'EFGH',
                        index: 2,
                        start: 8,
                        end: 12,
                    },
                    embedding: [1, 0],
                },
            ]);
        });

        it('按输入顺序绑定 Chunk 与向量', async () => {
            deps.provider.embed.mockResolvedValue([
                [1, 0],
                [0, 1],
                [1, 1],
            ]);

            await deps.retriever.indexDocuments([
                createDocument('ABCDEFG', 'doc-1'),
                createDocument('XYZ', 'doc-2'),
            ], options);

            const chunks = deps.store.add.mock.calls[0]?.[0];

            expect(chunks?.map(c => ({
                content: c.chunk.content,
                embedding: c.embedding,
            }))).toEqual([
                { content: 'ABCD', embedding: [1, 0] },
                { content: 'DEFG', embedding: [0, 1] },
                { content: 'XYZ', embedding: [1, 1] },
            ]);
        });

        it('不修改输入文档及配置', async () => {
            const doc = Object.freeze(
                createDocument('ABCDEFG'),
            );

            const documents = Object.freeze([doc]);

            const config = Object.freeze({
                chunkSize: 4,
                overlap: 1,
            });

            await deps.retriever.indexDocuments(
                documents,
                config,
            );

            expect(documents).toEqual([
                { id: 'doc-1', content: 'ABCDEFG' },
            ]);

            expect(config).toEqual(options);
        });
    });

    describe('indexDocuments 异常与取消', () => {
        it('空文档数组仍然校验 ChunkOptions', async () => {
            await expect(
                deps.retriever.indexDocuments([], {
                    chunkSize: 0,
                    overlap: 0,
                }),
            ).rejects.toThrow();

            expect(deps.provider.embed).not.toHaveBeenCalled();
            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('Provider 返回向量不足时不提交', async () => {
            deps.provider.embed.mockResolvedValue([[1, 0]]);

            await expect(
                deps.retriever.indexDocuments([
                    createDocument('ABCDEFG'),
                ], options),
            ).rejects.toThrow();

            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('Provider 返回向量过多时不提交', async () => {
            deps.provider.embed.mockResolvedValue([
                [1, 0],
                [0, 1],
            ]);

            await expect(
                deps.retriever.indexDocuments([
                    createDocument('ABC'),
                ], options),
            ).rejects.toThrow();

            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('Provider 返回稀疏数组时不提交', async () => {
            const vectors = new Array<number[]>(2);
            vectors[1] = [1, 0];

            deps.provider.embed.mockResolvedValue(vectors);

            await expect(
                deps.retriever.indexDocuments([
                    createDocument('ABCDEFG'),
                ], options),
            ).rejects.toThrow();

            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('Provider 返回非数组向量时不提交', async () => {
            deps.provider.embed.mockResolvedValue(
                [123] as unknown as number[][],
            );

            await expect(
                deps.retriever.indexDocuments([
                    createDocument('ABC'),
                ], options),
            ).rejects.toThrow();

            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('传播 Provider 原始异常', async () => {
            const error = new Error('Embedding failed');

            deps.provider.embed.mockRejectedValue(error);

            await expect(
                deps.retriever.indexDocuments([
                    createDocument('ABC'),
                ], options),
            ).rejects.toBe(error);

            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('传播 VectorStore 原始异常', async () => {
            const error = new Error('Store rejected batch');

            deps.store.add.mockImplementation(() => {
                throw error;
            });

            await expect(
                deps.retriever.indexDocuments([
                    createDocument('ABC'),
                ], options),
            ).rejects.toBe(error);
        });

        it('入口取消优先于空文档短路', async () => {
            const controller = new AbortController();
            const reason = new Error('cancelled');
            controller.abort(reason);

            await expect(
                deps.retriever.indexDocuments(
                    [],
                    options,
                    controller.signal,
                ),
            ).rejects.toBe(reason);

            expect(deps.provider.embed).not.toHaveBeenCalled();
            expect(deps.store.add).not.toHaveBeenCalled();
        });

        it('Embedding 期间取消时不提交', async () => {
            const controller = new AbortController();
            const reason = new Error('cancelled');

            deps.provider.embed.mockImplementation(async () => {
                controller.abort(reason);
                return [[1, 0]];
            });

            await expect(
                deps.retriever.indexDocuments([
                    createDocument('ABC'),
                ], options, controller.signal),
            ).rejects.toBe(reason);

            expect(deps.provider.embed).toHaveBeenCalledWith(
                ['ABC'],
                controller.signal,
            );

            expect(deps.store.add).not.toHaveBeenCalled();
        });
    });

    describe('retrieve 基础行为', () => {
        it('将 Query 转为单元素文本数组', async () => {
            await deps.retriever.retrieve('MCP', 3);

            expect(deps.provider.embed).toHaveBeenCalledTimes(1);

            expect(deps.provider.embed).toHaveBeenCalledWith(
                ['MCP'],
                undefined,
            );
        });

        it('向 VectorStore 传递向量与 topK', async () => {
            deps.provider.embed.mockResolvedValue([[3, 4]]);

            await deps.retriever.retrieve('MCP', 5);

            expect(deps.store.search).toHaveBeenCalledTimes(1);

            expect(deps.store.search).toHaveBeenCalledWith(
                [3, 4],
                5,
            );
        });

        it('保留 Query 首尾空格', async () => {
            await deps.retriever.retrieve('  MCP  ', 1);

            expect(deps.provider.embed).toHaveBeenCalledWith(
                ['  MCP  '],
                undefined,
            );
        });

        it('空 Store 不调用 Provider 和 search', async () => {
            deps.store.size = 0;

            await expect(
                deps.retriever.retrieve('MCP', 3),
            ).resolves.toEqual([]);

            expect(deps.provider.embed).not.toHaveBeenCalled();
            expect(deps.store.search).not.toHaveBeenCalled();
        });

        it('原样返回 VectorStore 检索结果', async () => {
            const results: SearchResult[] = [
                {
                    chunk: {
                        id: 'doc-1:0',
                        documentId: 'doc-1',
                        content: 'MCP',
                        index: 0,
                        start: 0,
                        end: 3,
                    },
                    score: 0.98,
                },
                {
                    chunk: {
                        id: 'doc-2:0',
                        documentId: 'doc-2',
                        content: 'Skill',
                        index: 0,
                        start: 0,
                        end: 5,
                    },
                    score: 0.3,
                },
            ];

            deps.store.search.mockReturnValue(results);

            await expect(
                deps.retriever.retrieve('MCP', 2),
            ).resolves.toBe(results);
        });
    });

    describe('retrieve 异常与取消', () => {
        it.each([
            '',
            '   ',
            '\n\t',
            123 as unknown as string,
        ])('空 Store 仍然拒绝非法 Query: %s', async query => {
            deps.store.size = 0;

            await expect(
                deps.retriever.retrieve(query, 1),
            ).rejects.toThrow();

            expect(deps.provider.embed).not.toHaveBeenCalled();
            expect(deps.store.search).not.toHaveBeenCalled();
        });

        it.each([
            0,
            -1,
            1.5,
            NaN,
        ])('空 Store 仍然拒绝非法 topK: %s', async topK => {
            deps.store.size = 0;

            await expect(
                deps.retriever.retrieve('MCP', topK),
            ).rejects.toThrow();

            expect(deps.provider.embed).not.toHaveBeenCalled();
            expect(deps.store.search).not.toHaveBeenCalled();
        });

        it('拒绝 Provider 返回零个向量', async () => {
            deps.provider.embed.mockResolvedValue([]);

            await expect(
                deps.retriever.retrieve('MCP', 1),
            ).rejects.toThrow();

            expect(deps.store.search).not.toHaveBeenCalled();
        });

        it('拒绝 Provider 返回多个向量', async () => {
            deps.provider.embed.mockResolvedValue([
                [1, 0],
                [0, 1],
            ]);

            await expect(
                deps.retriever.retrieve('MCP', 1),
            ).rejects.toThrow();

            expect(deps.store.search).not.toHaveBeenCalled();
        });

        it('拒绝 Provider 返回稀疏数组', async () => {
            deps.provider.embed.mockResolvedValue(
                new Array<number[]>(1),
            );

            await expect(
                deps.retriever.retrieve('MCP', 1),
            ).rejects.toThrow();

            expect(deps.store.search).not.toHaveBeenCalled();
        });

        it('拒绝 Provider 返回非数组向量', async () => {
            deps.provider.embed.mockResolvedValue(
                ['invalid'] as unknown as number[][],
            );

            await expect(
                deps.retriever.retrieve('MCP', 1),
            ).rejects.toThrow();

            expect(deps.store.search).not.toHaveBeenCalled();
        });

        it('传播 Provider 与 Store 的原始异常', async () => {
            const providerError = new Error('Provider error');

            deps.provider.embed.mockRejectedValueOnce(
                providerError,
            );

            await expect(
                deps.retriever.retrieve('MCP', 1),
            ).rejects.toBe(providerError);

            expect(deps.store.search).not.toHaveBeenCalled();

            const storeError = new Error('Store error');

            deps.store.search.mockImplementationOnce(() => {
                throw storeError;
            });

            await expect(
                deps.retriever.retrieve('MCP', 1),
            ).rejects.toBe(storeError);
        });

        it('入口取消及 Embedding 期间取消', async () => {
            const before = new AbortController();
            const reason = new Error('cancelled');

            before.abort(reason);

            await expect(
                deps.retriever.retrieve(
                    'MCP',
                    1,
                    before.signal,
                ),
            ).rejects.toBe(reason);

            expect(deps.provider.embed).not.toHaveBeenCalled();

            const during = new AbortController();

            deps.provider.embed.mockImplementation(async () => {
                during.abort(reason);
                return [[1, 0]];
            });

            await expect(
                deps.retriever.retrieve(
                    'MCP',
                    1,
                    during.signal,
                ),
            ).rejects.toBe(reason);

            expect(deps.provider.embed).toHaveBeenCalledWith(
                ['MCP'],
                during.signal,
            );

            expect(deps.store.search).not.toHaveBeenCalled();
        });
    });

    describe('委托接口', () => {
        it('removeDocument 委托给 VectorStore', () => {
            deps.store.removeDocument.mockReturnValue(3);

            expect(
                deps.retriever.removeDocument('doc-1'),
            ).toBe(3);

            expect(
                deps.store.removeDocument,
            ).toHaveBeenCalledWith('doc-1');
        });

        it('clear 委托给 VectorStore', () => {
            deps.retriever.clear();

            expect(deps.store.clear).toHaveBeenCalledTimes(1);
        });

        it('size 始终读取 VectorStore 当前状态', () => {
            deps.store.size = 10;
            expect(deps.retriever.size).toBe(10);

            deps.store.size = 3;
            expect(deps.retriever.size).toBe(3);

            deps.store.size = 0;
            expect(deps.retriever.size).toBe(0);
        });
    });
});

describe('Retriever integration tests', () => {
    let store: InMemoryVectorStore;
    let provider: EmbeddingProvider;
    let retriever: Retriever;

    const fullTextOptions: ChunkOptions = {
        chunkSize: 100,
        overlap: 0,
    };

    const documents: Document[] = [
        createDocument('MCP connection lifecycle', 'mcp'),
        createDocument('Skill metadata loader', 'skill'),
        createDocument('Plugin configuration', 'plugin'),
    ];

    beforeEach(() => {
        store = new InMemoryVectorStore();

        // 手工定义语义映射，避免真实网络调用。
        provider = {
            embed: vi.fn<EmbeddingProvider['embed']>(
                async texts => texts.map(text => {
                    if (/mcp/i.test(text)) {
                        return [1, 0, 0];
                    }

                    if (/skill/i.test(text)) {
                        return [0, 1, 0];
                    }

                    if (/plugin/i.test(text)) {
                        return [0, 0, 1];
                    }

                    return [1, 1, 1];
                }),
            ),
        };

        retriever = new Retriever(provider, store);
    });

    it('完整执行文档索引与 Top-K 检索', async () => {
        expect(
            await retriever.indexDocuments(
                documents,
                fullTextOptions,
            ),
        ).toBe(3);

        expect(retriever.size).toBe(3);

        const results = await retriever.retrieve(
            'How does MCP work?',
            2,
        );

        expect(results).toHaveLength(2);
        expect(results[0]?.chunk.documentId).toBe('mcp');
        expect(results[0]?.score).toBeCloseTo(1, 12);
        expect(results[1]?.score).toBe(0);
    });

    it('不同 Query 召回不同文档', async () => {
        await retriever.indexDocuments(
            documents,
            fullTextOptions,
        );

        for (const id of ['mcp', 'skill', 'plugin']) {
            const results = await retriever.retrieve(id, 1);

            expect(results[0]?.chunk.documentId).toBe(id);
            expect(results[0]?.score).toBeCloseTo(1, 12);
        }
    });

    it('检索结果可以根据 metadata 还原原文', async () => {
        const doc = createDocument('ABCDEFGHIJ');

        await retriever.indexDocuments([doc], options);

        const results = await retriever.retrieve('test', 10);

        expect(results).toHaveLength(3);

        for (const { chunk } of results) {
            expect(chunk.documentId).toBe(doc.id);

            expect(chunk.content).toBe(
                doc.content.slice(chunk.start, chunk.end),
            );

            expect(chunk).not.toHaveProperty('embedding');
        }
    });

    it('Provider 失败时已有索引保持不变', async () => {
        await retriever.indexDocuments(
            documents,
            fullTextOptions,
        );

        const before = await retriever.retrieve('MCP', 3);

        vi.mocked(provider.embed).mockRejectedValueOnce(
            new Error('Embedding failed'),
        );

        await expect(
            retriever.indexDocuments([
                createDocument('new document', 'new'),
            ], fullTextOptions),
        ).rejects.toThrow();

        expect(retriever.size).toBe(3);

        expect(
            await retriever.retrieve('MCP', 3),
        ).toEqual(before);
    });

    it('非法向量导致整个索引批次回滚', async () => {
        await retriever.indexDocuments(
            [documents[0]!],
            fullTextOptions,
        );

        vi.mocked(provider.embed).mockResolvedValueOnce([
            [0, 1, 0],
            [0, 0, 0],
        ]);

        await expect(
            retriever.indexDocuments([
                createDocument('Skill', 'new-skill'),
                createDocument('Plugin', 'new-plugin'),
            ], fullTextOptions),
        ).rejects.toThrow();

        expect(retriever.size).toBe(1);

        const results = await retriever.retrieve('MCP', 10);

        expect(results.map(r => r.chunk.documentId))
            .toEqual(['mcp']);
    });

    it('删除文档后不再召回该文档', async () => {
        await retriever.indexDocuments(
            documents,
            fullTextOptions,
        );

        expect(retriever.removeDocument('mcp')).toBe(1);
        expect(retriever.size).toBe(2);

        const results = await retriever.retrieve('MCP', 10);

        expect(results).toHaveLength(2);

        expect(
            results.some(r => r.chunk.documentId === 'mcp'),
        ).toBe(false);
    });

    it('clear 后可以重新建立索引', async () => {
        await retriever.indexDocuments(
            documents,
            fullTextOptions,
        );

        retriever.clear();

        expect(retriever.size).toBe(0);

        await expect(
            retriever.retrieve('MCP', 3),
        ).resolves.toEqual([]);

        vi.mocked(provider.embed).mockResolvedValueOnce([
            [1, 0],
        ]);

        await retriever.indexDocuments([
            createDocument('new index', 'new'),
        ], fullTextOptions);

        expect(retriever.size).toBe(1);

        vi.mocked(provider.embed).mockResolvedValueOnce([
            [1, 0],
        ]);

        const results = await retriever.retrieve('new', 1);

        expect(results[0]?.chunk.documentId).toBe('new');
    });

    it('V1 重复索引使用追加及同 ID 覆盖语义', async () => {
        const config = {
            chunkSize: 4,
            overlap: 0,
        };

        await retriever.indexDocuments([
            createDocument('ABCDEFGHIJKL'),
        ], config);

        expect(retriever.size).toBe(3);

        const count = await retriever.indexDocuments([
            createDocument('XYZ'),
        ], config);

        expect(count).toBe(1);
        expect(retriever.size).toBe(3);

        const results = await retriever.retrieve('test', 10);

        const byId = new Map(
            results.map(r => [
                r.chunk.id,
                r.chunk.content,
            ]),
        );

        expect(byId.get('doc-1:0')).toBe('XYZ');
        expect(byId.get('doc-1:1')).toBe('EFGH');
        expect(byId.get('doc-1:2')).toBe('IJKL');
    });
});
it('retrieveChunks 保留 CodeChunk 的类型及行号元数据', async () => {
    const store = new InMemoryVectorStore<CodeChunk>();

    const chunk: CodeChunk = {
        id: 'a.ts:0',
        documentId: 'a.ts',
        content: 'function test() {}',
        index: 0,
        start: 0,
        end: 18,
        startLine: 10,
        endLine: 10,
    };

    store.add([
        {
            chunk,
            embedding: [3, 4],
        },
    ]);

    const provider: EmbeddingProvider = {
        embed: vi.fn().mockResolvedValue([[3, 4]]),
    };

    const results = await retrieveChunks(
        provider,
        store,
        'test function',
        1,
    );

    expect(results).toHaveLength(1);
    expect(results[0]?.chunk).toEqual(chunk);
    expect(results[0]?.chunk.startLine).toBe(10);
    expect(results[0]?.chunk.endLine).toBe(10);
    expect(results[0]?.score).toBeCloseTo(1);
});