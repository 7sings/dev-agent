
import { describe, it, expect } from 'vitest';

import {
    dotProduct,
    magnitude,
    normalize,
    cosineSimilarity,
} from '../../src/rag/similarity.js';

describe('Vector Similarity', () => {
    describe('dotProduct', () => {
        it('计算三维向量点积', () => {
            expect(dotProduct([1, 2, 3], [4, 5, 6]))
                .toBe(32);
        });

        it('支持一维向量', () => {
            expect(dotProduct([3], [4])).toBe(12);
        });

        it('支持负数', () => {
            expect(dotProduct([-1, 2], [3, -4]))
                .toBe(-11);
        });

        it('正交向量点积为零', () => {
            expect(dotProduct([1, 0], [0, 1])).toBe(0);
        });

        it('允许零向量参与点积', () => {
            expect(dotProduct([0, 0], [3, 4])).toBe(0);
        });

        it('拒绝维度不一致的向量', () => {
            expect(() => dotProduct([1], [1, 2]))
                .toThrow();
        });

        it('不修改输入向量', () => {
            const a = Object.freeze([1, 2]);
            const b = Object.freeze([3, 4]);

            expect(dotProduct(a, b)).toBe(11);
            expect(a).toEqual([1, 2]);
            expect(b).toEqual([3, 4]);
        });
    });

    describe('magnitude', () => {
        it('计算二维向量模长', () => {
            expect(magnitude([3, 4])).toBe(5);
        });

        it('计算三维向量模长', () => {
            expect(magnitude([1, 2, 2])).toBe(3);
        });

        it('零向量模长为零', () => {
            expect(magnitude([0, 0])).toBe(0);
        });

        it('支持负数分量', () => {
            expect(magnitude([-3, -4])).toBe(5);
        });

        it('支持小数分量', () => {
            expect(magnitude([0.3, 0.4]))
                .toBeCloseTo(0.5, 12);
        });

        it('不修改输入向量', () => {
            const vector = Object.freeze([3, 4]);

            expect(magnitude(vector)).toBe(5);
            expect(vector).toEqual([3, 4]);
        });
    });

    describe('normalize', () => {
        it('正确计算归一化向量', () => {
            expect(normalize([3, 4])).toEqual([0.6, 0.8]);
        });

        it('归一化后模长为 1', () => {
            expect(magnitude(normalize([1, 2, 3])))
                .toBeCloseTo(1, 12);
        });

        it('保留负数分量的方向', () => {
            expect(normalize([-3, 4]))
                .toEqual([-0.6, 0.8]);
        });

        it('支持一维向量', () => {
            expect(normalize([10])).toEqual([1]);
            expect(normalize([-10])).toEqual([-1]);
        });

        it('拒绝零向量', () => {
            expect(() => normalize([0, 0])).toThrow();
        });

        it('单位向量归一化后保持不变', () => {
            expect(normalize([1, 0])).toEqual([1, 0]);
        });

        it('返回新数组且不修改原始输入', () => {
            const vector = Object.freeze([3, 4]);
            const result = normalize(vector);

            expect(result).not.toBe(vector);
            expect(vector).toEqual([3, 4]);
            expect(result).toEqual([0.6, 0.8]);
        });
    });

    describe('cosineSimilarity', () => {
        it('同方向向量相似度为 1', () => {
            expect(cosineSimilarity([1, 0], [10, 0]))
                .toBeCloseTo(1, 12);
        });

        it('正交向量相似度为 0', () => {
            expect(cosineSimilarity([1, 0], [0, 1]))
                .toBe(0);
        });

        it('反方向向量相似度为 -1', () => {
            expect(cosineSimilarity([1, 0], [-1, 0]))
                .toBeCloseTo(-1, 12);
        });

        it('计算夹角为 45 度的向量', () => {
            expect(cosineSimilarity([1, 0], [1, 1]))
                .toBeCloseTo(Math.SQRT1_2, 12);
        });

        it('支持负相似度', () => {
            expect(cosineSimilarity([1, 0], [-1, 1]))
                .toBeCloseTo(-Math.SQRT1_2, 12);
        });

        it('拒绝第一个向量为零向量', () => {
            expect(() => cosineSimilarity([0, 0], [1, 2]))
                .toThrow();
        });

        it('拒绝第二个向量为零向量', () => {
            expect(() => cosineSimilarity([1, 2], [0, 0]))
                .toThrow();
        });

        it('拒绝维度不一致', () => {
            expect(() => cosineSimilarity([1], [1, 2]))
                .toThrow();
        });

        it('浮点数误差不会导致相似度超过边界', () => {
            const vector = [1, 1, 1];
            const opposite = [-1, -1, -1];

            const positive = cosineSimilarity(vector, vector);
            const negative = cosineSimilarity(vector, opposite);

            expect(positive).toBeLessThanOrEqual(1);
            expect(positive).toBeCloseTo(1, 12);

            expect(negative).toBeGreaterThanOrEqual(-1);
            expect(negative).toBeCloseTo(-1, 12);
        });

        it('不修改原始向量', () => {
            const a = Object.freeze([3, 4]);
            const b = Object.freeze([1, 2]);

            cosineSimilarity(a, b);

            expect(a).toEqual([3, 4]);
            expect(b).toEqual([1, 2]);
        });
    });

    describe('公共向量校验', () => {
        const invalidVectors: {
            name: string;
            vector: readonly number[];
        }[] = [
                { name: '空数组', vector: [] },
                { name: 'NaN', vector: [NaN] },
                { name: 'Infinity', vector: [Infinity] },
                { name: '-Infinity', vector: [-Infinity] },
                { name: '数组空槽', vector: new Array<number>(1) },
                {
                    name: '字符串',
                    vector: ['1'] as unknown as number[],
                },
                {
                    name: 'undefined',
                    vector: [undefined] as unknown as number[],
                },
                {
                    name: 'null',
                    vector: [null] as unknown as number[],
                },
                {
                    name: '混合非法分量',
                    vector: [1, NaN, 3],
                },
            ];

        it.each(invalidVectors)(
            '所有公开函数拒绝 $name',
            ({ vector }) => {
                const valid = Array<number>(
                    vector.length,
                ).fill(1);

                expect(() => magnitude(vector)).toThrow();
                expect(() => normalize(vector)).toThrow();

                expect(() => dotProduct(vector, valid))
                    .toThrow();

                expect(() => dotProduct(valid, vector))
                    .toThrow();

                expect(() => cosineSimilarity(vector, valid))
                    .toThrow();

                expect(() => cosineSimilarity(valid, vector))
                    .toThrow();
            },
        );
    });

    describe('数学不变量', () => {
        const vectors: number[][] = [
            [1, 2, 3],
            [-3, 4, -5],
            [0.1, 0.2, 0.3],
            [10, 0, -2],
            [1, 1, 1],
        ];

        it('点积满足交换律', () => {
            for (const a of vectors) {
                for (const b of vectors) {
                    expect(dotProduct(a, b))
                        .toBeCloseTo(dotProduct(b, a), 12);
                }
            }
        });

        it('余弦相似度满足对称性', () => {
            for (const a of vectors) {
                for (const b of vectors) {
                    expect(cosineSimilarity(a, b))
                        .toBeCloseTo(
                            cosineSimilarity(b, a),
                            12,
                        );
                }
            }
        });

        it('余弦相似度不受正数缩放影响', () => {
            for (const a of vectors) {
                for (const b of vectors) {
                    const scaled = a.map(n => n * 10);

                    expect(cosineSimilarity(scaled, b))
                        .toBeCloseTo(
                            cosineSimilarity(a, b),
                            12,
                        );
                }
            }
        });

        it('归一化后的点积等于余弦相似度', () => {
            for (const a of vectors) {
                for (const b of vectors) {
                    expect(dotProduct(normalize(a), normalize(b)))
                        .toBeCloseTo(
                            cosineSimilarity(a, b),
                            12,
                        );
                }
            }
        });

        it('所有正常向量组合的相似度均在合法范围内', () => {
            for (const a of vectors) {
                for (const b of vectors) {
                    const score = cosineSimilarity(a, b);

                    expect(Number.isFinite(score)).toBe(true);
                    expect(score).toBeGreaterThanOrEqual(-1);
                    expect(score).toBeLessThanOrEqual(1);
                }
            }
        });
    });
});
