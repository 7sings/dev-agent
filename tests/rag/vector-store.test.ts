import { describe, it, expect, beforeEach } from 'vitest';

import { InMemoryVectorStore } from '../../src/rag/vector-store.js';

import type {
    Chunk,
    CodeChunk,
    EmbeddedChunk,
} from '../../src/rag/types.js';

function createChunk(
    id: string,
    embedding: number[],
    documentId = 'doc-1',
    content = `content-${id}`,
): EmbeddedChunk {
    return {
        chunk: {
            id,
            documentId,
            content,
            index: 0,
            start: 0,
            end: content.length,
        },
        embedding,
    };
}

describe('InMemoryVectorStore', () => {
    let store: InMemoryVectorStore;

    beforeEach(() => {
        store = new InMemoryVectorStore();
    });

    describe('基础存储', () => {
        it('初始 size 为 0', () => {
            expect(store.size).toBe(0);
        });

        it('添加单个 Chunk', () => {
            store.add([createChunk('a', [1, 0])]);

            expect(store.size).toBe(1);
        });

        it('批量添加 Chunk', () => {
            store.add([
                createChunk('a', [1, 0]),
                createChunk('b', [0, 1]),
                createChunk('c', [1, 1]),
            ]);

            expect(store.size).toBe(3);
        });

        it('添加空数组不改变状态', () => {
            store.add([createChunk('a', [1, 0])]);
            store.add([]);

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 1)[0]?.chunk.id)
                .toBe('a');
        });

        it('相同 ID 覆盖已有 Chunk', () => {
            store.add([createChunk('a', [1, 0])]);
            store.add([
                createChunk('a', [0, 1], 'doc-1', 'updated'),
            ]);

            expect(store.size).toBe(1);

            const result = store.search([0, 1], 1);

            expect(result[0]?.chunk.content).toBe('updated');
            expect(result[0]?.score).toBeCloseTo(1, 12);
        });

        it('同一批次重复 ID 时后者覆盖前者', () => {
            store.add([
                createChunk('a', [1, 0]),
                createChunk('a', [0, 1]),
            ]);

            expect(store.size).toBe(1);
            expect(store.search([0, 1], 1)[0]?.score)
                .toBeCloseTo(1, 12);
        });
    });

    describe('向量与维度校验', () => {
        it.each([
            { name: '空向量', vector: [] },
            { name: '零向量', vector: [0, 0] },
            { name: 'NaN', vector: [NaN, 1] },
            { name: 'Infinity', vector: [Infinity, 1] },
            { name: '数组空槽', vector: new Array<number>(2) },
        ])('拒绝 $name', ({ vector }) => {
            expect(() => store.add([
                createChunk('a', vector),
            ])).toThrow();

            expect(store.size).toBe(0);
        });

        it('拒绝与已有 Store 维度不一致的向量', () => {
            store.add([createChunk('a', [1, 0])]);

            expect(() => store.add([
                createChunk('b', [1, 0, 0]),
            ])).toThrow();

            expect(store.size).toBe(1);
        });

        it('允许后续添加相同维度的向量', () => {
            store.add([createChunk('a', [1, 0])]);
            store.add([createChunk('b', [0, 1])]);

            expect(store.size).toBe(2);
        });
    });

    describe('批量原子性', () => {
        it('空 Store 批次内部维度不一致时整批拒绝', () => {
            expect(() => store.add([
                createChunk('a', [1, 0]),
                createChunk('b', [1, 0, 0]),
            ])).toThrow();

            expect(store.size).toBe(0);
        });

        it('非空 Store 批次内部维度不一致时整批拒绝', () => {
            store.add([createChunk('original', [1, 0])]);

            expect(() => store.add([
                createChunk('a', [0, 1]),
                createChunk('b', [1, 0, 0]),
            ])).toThrow();

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 10)
                .map(r => r.chunk.id))
                .toEqual(['original']);
        });

        it('批次中途出现零向量时整批拒绝', () => {
            expect(() => store.add([
                createChunk('a', [1, 0]),
                createChunk('b', [0, 0]),
            ])).toThrow();

            expect(store.size).toBe(0);
        });

        it('首次批量写入失败不锁定维度', () => {
            expect(() => store.add([
                createChunk('a', [1, 0]),
                createChunk('b', [0, 0]),
            ])).toThrow();

            store.add([
                createChunk('c', [1, 0, 0]),
            ]);

            expect(store.size).toBe(1);
            expect(store.search([1, 0, 0], 1)[0]?.chunk.id)
                .toBe('c');
        });

        it('批次失败不会覆盖已有同名 Chunk', () => {
            store.add([
                createChunk('a', [1, 0], 'doc-1', 'original'),
            ]);

            expect(() => store.add([
                createChunk('a', [0, 1], 'doc-1', 'updated'),
                createChunk('b', [0, 0]),
            ])).toThrow();

            expect(store.size).toBe(1);

            const result = store.search([1, 0], 1);

            expect(result[0]?.chunk.content).toBe('original');
            expect(result[0]?.score).toBeCloseTo(1, 12);
        });
    });

    describe('Top-K 检索', () => {
        beforeEach(() => {
            // 故意打乱相关性与插入顺序
            store.add([
                createChunk('orthogonal', [0, 1]),
                createChunk('same', [10, 0]),
                createChunk('opposite', [-1, 0]),
                createChunk('similar', [1, 1]),
            ]);
        });

        it('按相似度降序返回', () => {
            expect(store.search([1, 0], 4)
                .map(r => r.chunk.id))
                .toEqual([
                    'same',
                    'similar',
                    'orthogonal',
                    'opposite',
                ]);
        });

        it('正确截取 Top-1', () => {
            const result = store.search([1, 0], 1);

            expect(result).toHaveLength(1);
            expect(result[0]?.chunk.id).toBe('same');
        });

        it('正确截取 Top-2', () => {
            expect(store.search([1, 0], 2)
                .map(r => r.chunk.id))
                .toEqual(['same', 'similar']);
        });

        it('topK 大于 size 时仍然降序返回全部结果', () => {
            expect(store.search([1, 0], 100)
                .map(r => r.chunk.id))
                .toEqual([
                    'same',
                    'similar',
                    'orthogonal',
                    'opposite',
                ]);
        });

        it('使用余弦相似度而非原始点积', () => {
            const results = store.search([100, 0], 4);

            expect(results[0]?.score).toBeCloseTo(1, 12);
            expect(results[1]?.score)
                .toBeCloseTo(Math.SQRT1_2, 12);
            expect(results[2]?.score).toBe(0);
            expect(results[3]?.score).toBeCloseTo(-1, 12);
        });

        it('允许负相似度参与检索', () => {
            const result = store.search([1, 0], 4);

            expect(result.at(-1)?.score)
                .toBeCloseTo(-1, 12);
        });

        it('相同分数保持 Map 遍历顺序', () => {
            store.clear();

            store.add([
                createChunk('a', [1, 0]),
                createChunk('b', [2, 0]),
                createChunk('c', [3, 0]),
            ]);

            expect(store.search([1, 0], 3)
                .map(r => r.chunk.id))
                .toEqual(['a', 'b', 'c']);
        });

        it('相似度始终位于 [-1, 1]', () => {
            store.clear();

            store.add([
                createChunk('same', [1, 1, 1]),
                createChunk('opposite', [-1, -1, -1]),
            ]);

            const result = store.search([1, 1, 1], 2);

            expect(result).toHaveLength(2);

            for (const item of result) {
                expect(Number.isFinite(item.score)).toBe(true);
                expect(item.score).toBeGreaterThanOrEqual(-1);
                expect(item.score).toBeLessThanOrEqual(1);
            }

            expect(result[0]?.score).toBeCloseTo(1, 12);
            expect(result[1]?.score).toBeCloseTo(-1, 12);
        });

        it('多次查询不改变 Store 内容和顺序', () => {
            const before = store.search([1, 0], 4);

            store.search([0, 1], 2);
            store.search([-1, 0], 1);

            expect(store.size).toBe(4);
            expect(store.search([1, 0], 4)).toEqual(before);
        });
    });

    describe('Query 与 topK 校验', () => {
        it.each([
            0,
            -1,
            1.5,
            NaN,
            Infinity,
        ])('拒绝非法 topK: %s', topK => {
            expect(() => store.search([1, 0], topK))
                .toThrow();
        });

        it('空 Store 合法查询返回空数组', () => {
            expect(store.search([1, 0], 3)).toEqual([]);
        });

        it.each([
            { name: '空向量', query: [] },
            { name: '零向量', query: [0, 0] },
            { name: 'NaN', query: [NaN, 1] },
            { name: 'Infinity', query: [Infinity, 1] },
        ])('空 Store 仍拒绝非法 Query: $name', ({ query }) => {
            expect(() => store.search(query, 3)).toThrow();

            store.add([createChunk('a', [1, 0])]);

            expect(() => store.search(query, 3)).toThrow();
        });

        it('拒绝 Query 与 Store 维度不一致', () => {
            store.add([createChunk('a', [1, 0])]);

            expect(() => store.search([1, 0, 0], 1))
                .toThrow();
        });
    });

    describe('数据隔离', () => {
        it('修改原始 Chunk 不影响存储内容', () => {
            const entry = createChunk('a', [1, 0]);

            store.add([entry]);

            entry.chunk.content = 'modified';
            entry.chunk.documentId = 'another-doc';
            entry.chunk.id = 'modified-id';

            const result = store.search([1, 0], 1);

            expect(result[0]?.chunk.id).toBe('a');
            expect(result[0]?.chunk.content).toBe('content-a');
            expect(result[0]?.chunk.documentId).toBe('doc-1');
        });

        it('修改原始向量不影响存储向量', () => {
            const embedding = [1, 0];

            store.add([createChunk('a', embedding)]);

            embedding[0] = 0;
            embedding[1] = 1;

            expect(store.search([1, 0], 1)[0]?.score)
                .toBeCloseTo(1, 12);
        });

        it('检索结果不暴露 embedding 且保留全部 metadata', () => {
            const chunk = createChunk('a', [1, 0]);

            store.add([chunk]);

            const result = store.search([1, 0], 1);

            expect(result[0]?.chunk).toEqual({
                id: 'a',
                documentId: 'doc-1',
                content: 'content-a',
                index: 0,
                start: 0,
                end: 'content-a'.length,
            });

            expect(result[0]?.chunk)
                .not.toHaveProperty('embedding');

            expect(result[0]).not.toHaveProperty('embedding');
        });

        it('修改检索结果不影响内部 Store', () => {
            store.add([createChunk('a', [1, 0])]);

            const first = store.search([1, 0], 1);
            const item = first[0];

            if (!item) {
                throw new Error('Expected one search result');
            }

            item.chunk.content = 'modified';
            item.chunk.id = 'modified-id';
            item.score = -1;

            first.length = 0;

            const second = store.search([1, 0], 1);

            expect(second).toHaveLength(1);
            expect(second[0]?.chunk.id).toBe('a');
            expect(second[0]?.chunk.content).toBe('content-a');
            expect(second[0]?.score).toBeCloseTo(1, 12);
        });
    });

    describe('删除与清理', () => {
        it('删除指定文档下全部 Chunk', () => {
            store.add([
                createChunk('a', [1, 0], 'doc-1'),
                createChunk('b', [0, 1], 'doc-1'),
                createChunk('c', [1, 1], 'doc-2'),
            ]);

            expect(store.removeDocument('doc-1')).toBe(2);
            expect(store.size).toBe(1);

            expect(store.search([1, 0], 10)
                .map(r => r.chunk.id))
                .toEqual(['c']);
        });

        it('删除不存在的文档返回 0', () => {
            store.add([createChunk('a', [1, 0])]);

            expect(store.removeDocument('unknown')).toBe(0);
            expect(store.size).toBe(1);
        });

        it('部分删除后保持原有维度', () => {
            store.add([
                createChunk('a', [1, 0], 'doc-1'),
                createChunk('b', [0, 1], 'doc-2'),
            ]);

            store.removeDocument('doc-1');

            expect(() => store.add([
                createChunk('c', [1, 0, 0]),
            ])).toThrow();

            expect(store.size).toBe(1);
        });

        it('删除最后一个 Chunk 后允许使用新维度', () => {
            store.add([createChunk('a', [1, 0])]);

            expect(store.removeDocument('doc-1')).toBe(1);
            expect(store.size).toBe(0);
            expect(store.search([1, 0, 0], 3)).toEqual([]);

            store.add([createChunk('b', [1, 0, 0])]);

            expect(store.size).toBe(1);
        });

        it('clear 清空数据并重置维度', () => {
            store.add([
                createChunk('a', [1, 0]),
                createChunk('b', [0, 1]),
            ]);

            store.clear();

            expect(store.size).toBe(0);
            expect(store.search([1, 0], 3)).toEqual([]);

            store.add([createChunk('c', [1, 0, 0])]);

            expect(store.search([1, 0, 0], 1)[0]?.chunk.id)
                .toBe('c');
        });

        it('clear 可以重复执行', () => {
            store.clear();
            store.clear();

            expect(store.size).toBe(0);
            expect(store.removeDocument('doc-1')).toBe(0);

            store.add([createChunk('a', [1])]);

            expect(store.size).toBe(1);
        });
    });
});


describe('InMemoryVectorStore 泛型扩展', () => {
    function createCodeChunk(
        id: string,
        embedding: number[],
        startLine = 10,
        endLine = 20,
        documentId = 'src/example.ts',
    ): EmbeddedChunk<CodeChunk> {
        return {
            chunk: {
                id,
                documentId,
                content: `content-${id}`,
                index: 0,
                start: 0,
                end: `content-${id}`.length,
                startLine,
                endLine,
            },
            embedding,
        };
    }

    it('支持 CodeChunk 并完整保留行号信息', () => {
        const store = new InMemoryVectorStore<CodeChunk>();
        const entry = createCodeChunk('a', [1, 0]);

        store.add([entry]);

        const result = store.search([1, 0], 1);

        expect(result).toHaveLength(1);
        expect(result[0]?.chunk).toEqual(entry.chunk);
        expect(result[0]?.chunk.startLine).toBe(10);
        expect(result[0]?.chunk.endLine).toBe(20);
    });

    it('不同 CodeChunk 保留各自的行号', () => {
        const store = new InMemoryVectorStore<CodeChunk>();

        store.add([
            createCodeChunk('a', [1, 0], 1, 10),
            createCodeChunk('b', [0, 1], 11, 30),
        ]);

        const result = store.search([0, 1], 2);

        expect(result.map(item => ({
            id: item.chunk.id,
            startLine: item.chunk.startLine,
            endLine: item.chunk.endLine,
        }))).toEqual([
            { id: 'b', startLine: 11, endLine: 30 },
            { id: 'a', startLine: 1, endLine: 10 },
        ]);
    });

    it('CodeChunk 检索结果不暴露外层 embedding', () => {
        const store = new InMemoryVectorStore<CodeChunk>();

        store.add([
            createCodeChunk('a', [1, 0]),
        ]);

        const result = store.search([1, 0], 1);

        expect(result).toHaveLength(1);
        expect(result[0]).not.toHaveProperty('embedding');
        expect(result[0]?.chunk)
            .not.toHaveProperty('embedding');
    });

    it('修改原始 CodeChunk 行号不影响 Store', () => {
        const store = new InMemoryVectorStore<CodeChunk>();
        const entry = createCodeChunk('a', [1, 0]);

        store.add([entry]);

        entry.chunk.startLine = 100;
        entry.chunk.endLine = 200;

        const result = store.search([1, 0], 1);

        expect(result[0]?.chunk.startLine).toBe(10);
        expect(result[0]?.chunk.endLine).toBe(20);
    });

    it('修改检索结果的行号不影响 Store', () => {
        const store = new InMemoryVectorStore<CodeChunk>();

        store.add([
            createCodeChunk('a', [1, 0]),
        ]);

        const first = store.search([1, 0], 1)[0];

        if (!first) {
            throw new Error('Expected one search result');
        }

        first.chunk.startLine = 100;
        first.chunk.endLine = 200;

        const second = store.search([1, 0], 1);

        expect(second[0]?.chunk.startLine).toBe(10);
        expect(second[0]?.chunk.endLine).toBe(20);
    });

    it('覆盖相同 ID 时更新 CodeChunk 元数据', () => {
        const store = new InMemoryVectorStore<CodeChunk>();

        store.add([
            createCodeChunk('a', [1, 0], 10, 20),
        ]);

        store.add([
            createCodeChunk('a', [0, 1], 30, 50),
        ]);

        const result = store.search([0, 1], 1);

        expect(store.size).toBe(1);
        expect(result[0]?.chunk.startLine).toBe(30);
        expect(result[0]?.chunk.endLine).toBe(50);
        expect(result[0]?.score).toBeCloseTo(1, 12);
    });

    it('支持删除指定代码文档下的所有 Chunk', () => {
        const store = new InMemoryVectorStore<CodeChunk>();

        store.add([
            createCodeChunk('a', [1, 0], 1, 10, 'a.ts'),
            createCodeChunk('b', [0, 1], 11, 20, 'a.ts'),
            createCodeChunk('c', [1, 1], 1, 20, 'b.ts'),
        ]);

        expect(store.removeDocument('a.ts')).toBe(2);
        expect(store.size).toBe(1);

        const result = store.search([1, 0], 10);

        expect(result.map(item => item.chunk.id))
            .toEqual(['c']);
    });

    it('自定义 Chunk 的 embedding 字段与外层向量互不冲突', () => {
        interface CustomChunk extends Chunk {
            language: string;
            embedding: string;
        }

        const store = new InMemoryVectorStore<CustomChunk>();

        const entry: EmbeddedChunk<CustomChunk> = {
            chunk: {
                id: 'a',
                documentId: 'a.ts',
                content: 'hello',
                index: 0,
                start: 0,
                end: 5,
                language: 'typescript',
                embedding: 'custom metadata',
            },
            embedding: [1, 0],
        };

        store.add([entry]);

        const result = store.search([1, 0], 1);

        expect(result[0]?.chunk).toEqual(entry.chunk);

        expect(result[0]?.chunk.language)
            .toBe('typescript');

        expect(result[0]?.chunk.embedding)
            .toBe('custom metadata');

        expect(result[0]?.score).toBeCloseTo(1, 12);
        expect(result[0]).not.toHaveProperty('embedding');
    });
});


describe('InMemoryVectorStore.applyUpdate', () => {
    let store: InMemoryVectorStore;

    beforeEach(() => {
        store = new InMemoryVectorStore();
    });

    describe('基础更新行为', () => {
        it('空 Store 支持首次添加', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', [1, 0]),
                ],
            });

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 1)[0]?.chunk.id)
                .toBe('a');
        });

        it('非空 Store 支持新增 Chunk', () => {
            store.add([createChunk('a', [1, 0])]);

            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('b', [0, 1]),
                ],
            });

            expect(store.size).toBe(2);
        });

        it('支持仅删除文档', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('a:1', [0, 1], 'a'),
                createChunk('b:0', [1, 1], 'b'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [],
            });

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 10)
                .map(r => r.chunk.id))
                .toEqual(['b:0']);
        });

        it('删除依据 documentId 而不是 Chunk ID', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('a:1', [0, 1], 'a'),
                createChunk('a', [1, 1], 'b'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [],
            });

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 1)[0]?.chunk.id)
                .toBe('a');
        });

        it('删除不存在的文档不影响 Store', () => {
            store.add([createChunk('a', [1, 0])]);

            const before = store.search([1, 0], 10);

            store.applyUpdate({
                removeDocumentIds: ['unknown'],
                chunks: [],
            });

            expect(store.search([1, 0], 10))
                .toEqual(before);
        });

        it('支持同时删除多个文档', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('b:0', [0, 1], 'b'),
                createChunk('c:0', [1, 1], 'c'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a', 'b'],
                chunks: [],
            });

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 1)[0]?.chunk.id)
                .toBe('c:0');
        });

        it('重复删除文档 ID 不影响结果', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('b:0', [0, 1], 'b'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a', 'a', 'a'],
                chunks: [],
            });

            expect(store.size).toBe(1);
            expect(store.search([0, 1], 1)[0]?.chunk.id)
                .toBe('b:0');
        });

        it('空 Update 不改变已有状态', () => {
            store.add([
                createChunk('a', [1, 0]),
                createChunk('b', [0, 1]),
            ]);

            const before = store.search([1, 0], 10);

            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [],
            });

            expect(store.size).toBe(2);
            expect(store.search([1, 0], 10))
                .toEqual(before);
        });

        it('空 Store 执行空 Update 仍可正常使用', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [],
            });

            expect(store.size).toBe(0);

            store.add([
                createChunk('a', [1, 0, 0]),
            ]);

            expect(store.size).toBe(1);
        });
    });

    describe('文档替换与过期索引清理', () => {
        it('替换文档时完整删除旧 Chunk', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('a:1', [0, 1], 'a'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk(
                        'a:0', [0, 1], 'a', 'new',
                    ),
                ],
            });

            expect(store.size).toBe(1);

            const result = store.search([0, 1], 10);

            expect(result[0]?.chunk.content).toBe('new');
            expect(result[0]?.score).toBeCloseTo(1, 12);
            expect(result.map(r => r.chunk.id))
                .toEqual(['a:0']);
        });

        it('文件缩短后不残留旧 Chunk', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('a:1', [1, 0], 'a'),
                createChunk('a:2', [1, 0], 'a'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('a:0', [0, 1], 'a'),
                ],
            });

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 10)
                .map(r => r.chunk.id))
                .toEqual(['a:0']);
        });

        it('文件增长后保留全部新 Chunk', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('a:0', [1, 0], 'a'),
                    createChunk('a:1', [0, 1], 'a'),
                    createChunk('a:2', [1, 1], 'a'),
                ],
            });

            expect(store.size).toBe(3);
        });

        it('文件清空后删除所有相关向量', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('a:1', [0, 1], 'a'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [],
            });

            expect(store.size).toBe(0);
            expect(store.search([1, 0], 10))
                .toEqual([]);
        });

        it('替换文档不会影响其他文档', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('b:0', [0, 1], 'b'),
            ]);

            const before = store.search([0, 1], 1)[0];

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('a:0', [1, 1], 'a'),
                ],
            });

            expect(store.search([0, 1], 1)[0])
                .toEqual(before);
        });

        it('支持新增、修改、删除、不变的混合更新', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('b:0', [0, 1], 'b'),
                createChunk('b:1', [0, 1], 'b'),
                createChunk('c:0', [1, 1], 'c'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['b', 'c'],
                chunks: [
                    createChunk(
                        'b:0', [1, 0], 'b', 'updated',
                    ),
                    createChunk('d:0', [0, 1], 'd'),
                ],
            });

            const results = store.search([1, 0], 10);

            expect(store.size).toBe(3);

            expect(new Set(
                results.map(r => r.chunk.id),
            )).toEqual(new Set([
                'a:0', 'b:0', 'd:0',
            ]));

            expect(results.find(
                r => r.chunk.id === 'b:0',
            )?.chunk.content).toBe('updated');
        });

        it('不删除文档时仍支持同 ID 覆盖', () => {
            store.add([
                createChunk('a', [1, 0]),
            ]);

            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk(
                        'a', [0, 1], 'doc-1', 'updated',
                    ),
                ],
            });

            expect(store.size).toBe(1);
            expect(store.search([0, 1], 1)[0]?.chunk.content)
                .toBe('updated');
        });

        it('批次内部重复 Chunk ID 时后者覆盖前者', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk(
                        'a', [1, 0], 'doc-1', 'first',
                    ),
                    createChunk(
                        'a', [0, 1], 'doc-1', 'second',
                    ),
                ],
            });

            expect(store.size).toBe(1);

            const result = store.search([0, 1], 1);

            expect(result[0]?.chunk.content).toBe('second');
            expect(result[0]?.score).toBeCloseTo(1, 12);
        });
    });

    describe('维度管理', () => {
        it('空 Store 由首个向量确定维度', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', [1, 0, 0]),
                    createChunk('b', [0, 1, 0]),
                ],
            });

            expect(store.size).toBe(2);

            expect(() => store.search([1, 0], 1))
                .toThrow();

            expect(store.search([1, 0, 0], 1)[0]?.chunk.id)
                .toBe('a');
        });

        it('保留旧 Chunk 时要求维度一致', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('b:0', [0, 1], 'b'),
            ]);

            expect(() => store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('a:0', [1, 0, 0], 'a'),
                ],
            })).toThrow();

            expect(store.size).toBe(2);
        });

        it('删除全部旧 Chunk 后允许采用新维度', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('b:0', [1, 0, 0], 'b'),
                ],
            });

            expect(store.size).toBe(1);

            expect(() => store.search([1, 0], 1))
                .toThrow();

            expect(store.search([1, 0, 0], 1)[0]?.chunk.id)
                .toBe('b:0');
        });

        it('删除全部 Chunk 后重置维度', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [],
            });

            expect(store.size).toBe(0);
            expect(store.search([1, 0, 0], 1))
                .toEqual([]);

            store.add([
                createChunk('b:0', [1, 0, 0], 'b'),
            ]);

            expect(store.size).toBe(1);
        });

        it('新批次内部维度不一致时拒绝更新', () => {
            expect(() => store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', [1, 0]),
                    createChunk('b', [1, 0, 0]),
                ],
            })).toThrow();

            expect(store.size).toBe(0);
        });

        it('首次更新失败不会锁定维度', () => {
            expect(() => store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', [1, 0]),
                    createChunk('b', [0, 0]),
                ],
            })).toThrow();

            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('c', [1, 0, 0]),
                ],
            });

            expect(store.size).toBe(1);
            expect(store.search([1, 0, 0], 1)[0]?.chunk.id)
                .toBe('c');
        });
    });

    describe('原子性与失败保护', () => {
        it.each([
            { name: '空向量', vector: [] },
            { name: '零向量', vector: [0, 0] },
            { name: 'NaN', vector: [NaN, 1] },
            { name: 'Infinity', vector: [Infinity, 1] },
            {
                name: '数组空槽',
                vector: new Array<number>(2),
            },
            {
                name: '维度不一致',
                vector: [1, 0, 0],
            },
        ])('遇到 $name 时保留整个旧索引', ({ vector }) => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('a:1', [0, 1], 'a'),
                createChunk('b:0', [1, 1], 'b'),
            ]);

            const before = store.search([1, 0], 10);

            expect(() => store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('a:0', [3, 4], 'a'),
                    createChunk('a:1', vector, 'a'),
                ],
            })).toThrow();

            expect(store.size).toBe(3);
            expect(store.search([1, 0], 10))
                .toEqual(before);
        });

        it('删除全部旧 Chunk 后更新失败仍保留旧数据', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
            ]);

            const before = store.search([1, 0], 10);

            expect(() => store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('b:0', [1, 0, 0], 'b'),
                    createChunk('b:1', [0, 0, 0], 'b'),
                ],
            })).toThrow();

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 10))
                .toEqual(before);

            expect(() => store.search([1, 0, 0], 1))
                .toThrow();
        });

        it('更新失败不会覆盖未删除的同名 Chunk', () => {
            store.add([
                createChunk(
                    'a', [1, 0], 'doc-1', 'original',
                ),
            ]);

            expect(() => store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk(
                        'a', [0, 1], 'doc-1', 'updated',
                    ),
                    createChunk('b', [0, 0]),
                ],
            })).toThrow();

            const result = store.search([1, 0], 1);

            expect(result[0]?.chunk.content)
                .toBe('original');

            expect(result[0]?.score).toBeCloseTo(1, 12);
        });

        it('失败后仍可执行新的有效更新', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
            ]);

            expect(() => store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('a:0', [0, 0], 'a'),
                ],
            })).toThrow();

            store.applyUpdate({
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('b:0', [0, 1], 'b'),
                ],
            });

            expect(store.size).toBe(1);
            expect(store.search([0, 1], 1)[0]?.chunk.id)
                .toBe('b:0');
        });

        it('连续失败不会逐步污染原索引', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('b:0', [0, 1], 'b'),
            ]);

            const before = store.search([1, 0], 10);

            for (let i = 0; i < 5; i++) {
                expect(() => store.applyUpdate({
                    removeDocumentIds: ['a'],
                    chunks: [
                        createChunk('c:0', [1, 1], 'c'),
                        createChunk('d:0', [0, 0], 'd'),
                    ],
                })).toThrow();

                expect(store.search([1, 0], 10))
                    .toEqual(before);
            }
        });
    });

    describe('引用隔离与输入不变性', () => {
        it('成功更新不会修改调用方的向量', () => {
            const entry = createChunk('a', [3, 4]);
            const original = entry.embedding;

            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [entry],
            });

            expect(entry.embedding).toBe(original);
            expect(entry.embedding).toEqual([3, 4]);

            expect(store.search([3, 4], 1)[0]?.score)
                .toBeCloseTo(1, 12);
        });

        it('失败更新也不会修改已处理的输入向量', () => {
            const first = createChunk('a', [3, 4]);
            const second = createChunk('b', [0, 0]);
            const original = first.embedding;

            expect(() => store.applyUpdate({
                removeDocumentIds: [],
                chunks: [first, second],
            })).toThrow();

            expect(first.embedding).toBe(original);
            expect(first.embedding).toEqual([3, 4]);
            expect(second.embedding).toEqual([0, 0]);
        });

        it('支持被冻结的输入对象与数组', () => {
            const entry = createChunk('a', [3, 4]);

            Object.freeze(entry.chunk);
            Object.freeze(entry.embedding);
            Object.freeze(entry);

            store.applyUpdate(Object.freeze({
                removeDocumentIds: Object.freeze([]),
                chunks: Object.freeze([entry]),
            }));

            expect(store.size).toBe(1);
        });

        it('更新后修改原 Chunk 不影响内部数据', () => {
            const entry = createChunk('a', [1, 0]);

            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [entry],
            });

            entry.chunk.id = 'modified';
            entry.chunk.content = 'modified';
            entry.chunk.documentId = 'modified';

            const result = store.search([1, 0], 1);

            expect(result[0]?.chunk.id).toBe('a');
            expect(result[0]?.chunk.content)
                .toBe('content-a');

            expect(result[0]?.chunk.documentId)
                .toBe('doc-1');
        });

        it('更新后修改原始向量不影响相似度', () => {
            const vector = [1, 0];

            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', vector),
                ],
            });

            vector[0] = 0;
            vector[1] = 1;

            expect(store.search([1, 0], 1)[0]?.score)
                .toBeCloseTo(1, 12);
        });

        it('更新后修改检索结果不影响内部数据', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', [1, 0]),
                ],
            });

            const result = store.search([1, 0], 1)[0];

            if (!result) {
                throw new Error('Expected search result');
            }

            result.chunk.content = 'modified';

            expect(store.search([1, 0], 1)[0]?.chunk.content)
                .toBe('content-a');
        });

        it('不修改删除 ID 数组', () => {
            const ids = Object.freeze(['a', 'b']);

            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('b:0', [0, 1], 'b'),
            ]);

            store.applyUpdate({
                removeDocumentIds: ids,
                chunks: [],
            });

            expect(ids).toEqual(['a', 'b']);
            expect(store.size).toBe(0);
        });
    });

    describe('CodeChunk 泛型兼容性', () => {
        function codeEntry(
            id: string,
            startLine: number,
            endLine: number,
            embedding = [1, 0],
        ): EmbeddedChunk<CodeChunk> {
            const entry = createChunk(
                id, embedding, 'src/example.ts',
            );

            return {
                chunk: {
                    ...entry.chunk,
                    startLine,
                    endLine,
                },
                embedding,
            };
        }

        it('更新时完整保留 CodeChunk 行号', () => {
            const codeStore =
                new InMemoryVectorStore<CodeChunk>();

            codeStore.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    codeEntry('a', 10, 20),
                ],
            });

            const result = codeStore.search([1, 0], 1);

            expect(result[0]?.chunk.startLine).toBe(10);
            expect(result[0]?.chunk.endLine).toBe(20);
            expect(result[0]?.chunk)
                .not.toHaveProperty('embedding');
        });

        it('替换代码文档后更新行号并清理旧 Chunk', () => {
            const codeStore =
                new InMemoryVectorStore<CodeChunk>();

            codeStore.add([
                codeEntry('a', 1, 10),
                codeEntry('b', 11, 20),
            ]);

            codeStore.applyUpdate({
                removeDocumentIds: ['src/example.ts'],
                chunks: [
                    codeEntry('a', 30, 50),
                ],
            });

            const result = codeStore.search([1, 0], 10);

            expect(result).toHaveLength(1);
            expect(result[0]?.chunk.id).toBe('a');
            expect(result[0]?.chunk.startLine).toBe(30);
            expect(result[0]?.chunk.endLine).toBe(50);
        });

        it('CodeChunk 更新失败时保留旧行号', () => {
            const codeStore =
                new InMemoryVectorStore<CodeChunk>();

            codeStore.add([
                codeEntry('a', 1, 10),
            ]);

            expect(() => codeStore.applyUpdate({
                removeDocumentIds: ['src/example.ts'],
                chunks: [
                    codeEntry('a', 30, 50),
                    codeEntry('b', 51, 60, [0, 0]),
                ],
            })).toThrow();

            const result = codeStore.search([1, 0], 10);

            expect(result).toHaveLength(1);
            expect(result[0]?.chunk.startLine).toBe(1);
            expect(result[0]?.chunk.endLine).toBe(10);
        });

        it('更新后的 CodeChunk 与输入对象引用隔离', () => {
            const codeStore =
                new InMemoryVectorStore<CodeChunk>();

            const entry = codeEntry('a', 10, 20);

            codeStore.applyUpdate({
                removeDocumentIds: [],
                chunks: [entry],
            });

            entry.chunk.startLine = 100;
            entry.chunk.endLine = 200;

            const result = codeStore.search([1, 0], 1);

            expect(result[0]?.chunk.startLine).toBe(10);
            expect(result[0]?.chunk.endLine).toBe(20);
        });
    });

    describe('连续更新与方法兼容性', () => {
        it('相同替换操作重复执行不会累积旧 Chunk', () => {
            store.add([
                createChunk('a:0', [1, 0], 'a'),
                createChunk('a:1', [0, 1], 'a'),
            ]);

            const update = {
                removeDocumentIds: ['a'],
                chunks: [
                    createChunk('a:0', [1, 1], 'a'),
                ],
            };

            store.applyUpdate(update);

            const before = store.search([1, 0], 10);

            store.applyUpdate(update);

            expect(store.size).toBe(1);
            expect(store.search([1, 0], 10))
                .toEqual(before);
        });

        it('applyUpdate 后仍支持 add', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', [1, 0]),
                ],
            });

            store.add([
                createChunk('b', [0, 1]),
            ]);

            expect(store.size).toBe(2);
        });

        it('applyUpdate 后仍支持 removeDocument', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a:0', [1, 0], 'a'),
                    createChunk('b:0', [0, 1], 'b'),
                ],
            });

            expect(store.removeDocument('a')).toBe(1);
            expect(store.size).toBe(1);

            expect(store.search([0, 1], 1)[0]?.chunk.id)
                .toBe('b:0');
        });

        it('applyUpdate 后 clear 仍能重置维度', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', [1, 0]),
                ],
            });

            store.clear();

            expect(store.size).toBe(0);

            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('b', [1, 0, 0]),
                ],
            });

            expect(store.size).toBe(1);
        });

        it('新向量经过归一化并保持正确排序', () => {
            store.applyUpdate({
                removeDocumentIds: [],
                chunks: [
                    createChunk('a', [100, 0]),
                    createChunk('b', [100, 100]),
                    createChunk('c', [0, 100]),
                    createChunk('d', [-100, 0]),
                ],
            });

            const results = store.search([10, 0], 4);

            expect(results.map(r => r.chunk.id))
                .toEqual(['a', 'b', 'c', 'd']);

            expect(results[0]?.score).toBeCloseTo(1, 12);

            expect(results[1]?.score)
                .toBeCloseTo(Math.SQRT1_2, 12);

            expect(results[2]?.score).toBeCloseTo(0, 12);
            expect(results[3]?.score).toBeCloseTo(-1, 12);
        });
    });
});
