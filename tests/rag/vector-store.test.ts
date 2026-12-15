
import { describe, it, expect, beforeEach } from 'vitest';

import { InMemoryVectorStore } from '../../src/rag/vector-store.js';

import type {
    EmbeddedChunk,
} from '../../src/rag/types.js';

function createChunk(
    id: string,
    embedding: number[],
    documentId = 'doc-1',
): EmbeddedChunk {
    return {
        id,
        documentId,
        content: `content-${id}`,
        index: 0,
        start: 0,
        end: `content-${id}`.length,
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
            store.add([{
                ...createChunk('a', [0, 1]),
                content: 'updated',
            }]);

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
            store.add([{
                ...createChunk('a', [1, 0]),
                content: 'original',
            }]);

            expect(() => store.add([
                {
                    ...createChunk('a', [0, 1]),
                    content: 'updated',
                },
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
            const chunk = createChunk('a', [1, 0]);

            store.add([chunk]);

            chunk.content = 'modified';
            chunk.documentId = 'another-doc';
            chunk.id = 'modified-id';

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
