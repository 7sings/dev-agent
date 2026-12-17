
import { describe, it, expect } from 'vitest';

import {
    completeSpans,
    mergeSpans,
    splitOversizedSpans,
} from '../../src/rag/code-chunker.js';

import type {
    CodeSpan,
} from '../../src/rag/types.js';

describe('completeSpans', () => {
    describe('基础场景', () => {
        it('空源码和空区间返回空数组', () => {
            expect(completeSpans([], 0)).toEqual([]);
        });

        it('非空源码和空区间返回完整区间', () => {
            expect(completeSpans([], 100)).toEqual([
                { start: 0, end: 100 },
            ]);
        });

        it('支持只有一个字符的源码', () => {
            expect(completeSpans([], 1)).toEqual([
                { start: 0, end: 1 },
            ]);
        });

        it('单个区间已完整覆盖源码', () => {
            expect(
                completeSpans([
                    { start: 0, end: 100 },
                ], 100),
            ).toEqual([
                { start: 0, end: 100 },
            ]);
        });

        it('多个连续区间保持原有边界', () => {
            const spans = [
                { start: 0, end: 10 },
                { start: 10, end: 20 },
                { start: 20, end: 30 },
            ];

            expect(
                completeSpans(spans, 30),
            ).toEqual(spans);
        });
    });

    describe('区间补齐', () => {
        it('补齐头部缺失区间', () => {
            expect(
                completeSpans([
                    { start: 10, end: 30 },
                ], 30),
            ).toEqual([
                { start: 0, end: 10 },
                { start: 10, end: 30 },
            ]);
        });

        it('补齐尾部缺失区间', () => {
            expect(
                completeSpans([
                    { start: 0, end: 20 },
                ], 30),
            ).toEqual([
                { start: 0, end: 20 },
                { start: 20, end: 30 },
            ]);
        });

        it('补齐中间缺失区间', () => {
            expect(
                completeSpans([
                    { start: 0, end: 10 },
                    { start: 20, end: 30 },
                ], 30),
            ).toEqual([
                { start: 0, end: 10 },
                { start: 10, end: 20 },
                { start: 20, end: 30 },
            ]);
        });

        it('同时补齐头部、中间和尾部', () => {
            expect(
                completeSpans([
                    { start: 10, end: 30 },
                    { start: 40, end: 60 },
                ], 80),
            ).toEqual([
                { start: 0, end: 10 },
                { start: 10, end: 30 },
                { start: 30, end: 40 },
                { start: 40, end: 60 },
                { start: 60, end: 80 },
            ]);
        });

        it('连续区间之间不产生零长度区间', () => {
            expect(
                completeSpans([
                    { start: 3, end: 8 },
                    { start: 12, end: 18 },
                    { start: 18, end: 25 },
                ], 30),
            ).toEqual([
                { start: 0, end: 3 },
                { start: 3, end: 8 },
                { start: 8, end: 12 },
                { start: 12, end: 18 },
                { start: 18, end: 25 },
                { start: 25, end: 30 },
            ]);
        });

        it('支持长度为 1 的缺失区间', () => {
            expect(
                completeSpans([
                    { start: 1, end: 2 },
                    { start: 3, end: 4 },
                ], 5),
            ).toEqual([
                { start: 0, end: 1 },
                { start: 1, end: 2 },
                { start: 2, end: 3 },
                { start: 3, end: 4 },
                { start: 4, end: 5 },
            ]);
        });

        it('保留原有区间，不主动合并', () => {
            expect(
                completeSpans([
                    { start: 0, end: 2 },
                    { start: 2, end: 4 },
                ], 4),
            ).toEqual([
                { start: 0, end: 2 },
                { start: 2, end: 4 },
            ]);
        });
    });

    describe('contentLength 参数校验', () => {
        it.each([
            -1,
            -100,
            0.5,
            1.5,
            NaN,
            Infinity,
            -Infinity,
            Number.MAX_SAFE_INTEGER + 1,
        ])('拒绝非法 contentLength：%s', length => {
            expect(() =>
                completeSpans([], length),
            ).toThrow();
        });

        it('支持最大安全整数作为源码长度', () => {
            expect(
                completeSpans([], Number.MAX_SAFE_INTEGER),
            ).toEqual([
                {
                    start: 0,
                    end: Number.MAX_SAFE_INTEGER,
                },
            ]);
        });
    });

    describe('Span 边界校验', () => {
        const invalidNumbers = [
            -1,
            0.5,
            NaN,
            Infinity,
            -Infinity,
            Number.MAX_SAFE_INTEGER + 1,
        ];

        it.each(invalidNumbers)(
            '拒绝非法 start：%s',
            start => {
                expect(() =>
                    completeSpans([
                        { start, end: 10 },
                    ], 100),
                ).toThrow();
            },
        );

        it.each(invalidNumbers)(
            '拒绝非法 end：%s',
            end => {
                expect(() =>
                    completeSpans([
                        { start: 0, end },
                    ], 100),
                ).toThrow();
            },
        );

        it('拒绝零长度区间', () => {
            expect(() =>
                completeSpans([
                    { start: 10, end: 10 },
                ], 100),
            ).toThrow();
        });

        it('拒绝 start 大于 end 的区间', () => {
            expect(() =>
                completeSpans([
                    { start: 20, end: 10 },
                ], 100),
            ).toThrow();
        });

        it('拒绝 end 超过源码长度', () => {
            expect(() =>
                completeSpans([
                    { start: 0, end: 101 },
                ], 100),
            ).toThrow();
        });

        it('拒绝整个区间位于源码范围之外', () => {
            expect(() =>
                completeSpans([
                    { start: 110, end: 120 },
                ], 100),
            ).toThrow();
        });

        it('空源码不允许存在非空区间', () => {
            expect(() =>
                completeSpans([
                    { start: 0, end: 1 },
                ], 0),
            ).toThrow();
        });

        it('允许 end 恰好等于 contentLength', () => {
            expect(
                completeSpans([
                    { start: 0, end: 10 },
                ], 10),
            ).toEqual([
                { start: 0, end: 10 },
            ]);
        });
    });

    describe('区间顺序与重叠校验', () => {
        it('拒绝部分重叠', () => {
            expect(() =>
                completeSpans([
                    { start: 0, end: 18 },
                    { start: 15, end: 25 },
                ], 30),
            ).toThrow();
        });

        it('拒绝完全包含的区间', () => {
            expect(() =>
                completeSpans([
                    { start: 0, end: 20 },
                    { start: 5, end: 10 },
                ], 30),
            ).toThrow();
        });

        it('拒绝重复区间', () => {
            expect(() =>
                completeSpans([
                    { start: 0, end: 10 },
                    { start: 0, end: 10 },
                ], 30),
            ).toThrow();
        });

        it('拒绝 start 相同但 end 不同的区间', () => {
            expect(() =>
                completeSpans([
                    { start: 0, end: 10 },
                    { start: 0, end: 20 },
                ], 30),
            ).toThrow();
        });

        it('拒绝 end 相同的重叠区间', () => {
            expect(() =>
                completeSpans([
                    { start: 0, end: 20 },
                    { start: 10, end: 20 },
                ], 30),
            ).toThrow();
        });

        it('拒绝顺序错误但互不重叠的区间', () => {
            expect(() =>
                completeSpans([
                    { start: 20, end: 30 },
                    { start: 0, end: 10 },
                ], 30),
            ).toThrow();
        });

        it('拒绝最后一个非法区间', () => {
            expect(() =>
                completeSpans([
                    { start: 0, end: 10 },
                    { start: 10, end: 20 },
                    { start: 19, end: 30 },
                ], 30),
            ).toThrow();
        });
    });

    describe('不可变性与引用独立性', () => {
        it('不修改输入数组及其对象', () => {
            const spans = Object.freeze([
                Object.freeze({ start: 5, end: 10 }),
                Object.freeze({ start: 15, end: 20 }),
            ]);

            expect(
                completeSpans(spans, 25),
            ).toEqual([
                { start: 0, end: 5 },
                { start: 5, end: 10 },
                { start: 10, end: 15 },
                { start: 15, end: 20 },
                { start: 20, end: 25 },
            ]);

            expect(spans).toEqual([
                { start: 5, end: 10 },
                { start: 15, end: 20 },
            ]);
        });

        it('返回新的数组', () => {
            const spans = [
                { start: 0, end: 10 },
            ];

            const result = completeSpans(spans, 10);

            expect(result).not.toBe(spans);
        });

        it('返回独立的区间对象', () => {
            const spans = [
                { start: 0, end: 10 },
            ];

            const result = completeSpans(spans, 10);

            expect(result[0]).not.toBe(spans[0]);
        });

        it('修改返回对象不会影响原始对象', () => {
            const spans = [
                { start: 0, end: 10 },
            ];

            const result = completeSpans(spans, 10);

            result[0]!.end = 5;

            expect(spans[0]?.end).toBe(10);
        });

        it('修改原始对象不会影响返回对象', () => {
            const spans = [
                { start: 0, end: 10 },
            ];

            const result = completeSpans(spans, 10);

            spans[0]!.end = 5;

            expect(result[0]?.end).toBe(10);
        });

        it('多次调用返回相互独立的结果', () => {
            const spans = [
                { start: 5, end: 10 },
            ];

            const first = completeSpans(spans, 20);
            const second = completeSpans(spans, 20);

            first[0]!.end = 2;
            first[1]!.end = 8;

            expect(second).toEqual([
                { start: 0, end: 5 },
                { start: 5, end: 10 },
                { start: 10, end: 20 },
            ]);
        });

        it('抛出异常时也不修改输入', () => {
            const spans = [
                { start: 0, end: 10 },
                { start: 5, end: 20 },
            ];

            expect(() =>
                completeSpans(spans, 30),
            ).toThrow();

            expect(spans).toEqual([
                { start: 0, end: 10 },
                { start: 5, end: 20 },
            ]);
        });
    });

    describe('算法不变量与源码完整性', () => {
        const spans: CodeSpan[] = [
            { start: 3, end: 8 },
            { start: 12, end: 18 },
            { start: 18, end: 25 },
        ];

        it('第一个区间从 0 开始', () => {
            const result = completeSpans(spans, 30);

            expect(result[0]?.start).toBe(0);
        });

        it('最后一个区间结束于源码末尾', () => {
            const result = completeSpans(spans, 30);

            expect(result.at(-1)?.end).toBe(30);
        });

        it('相邻区间之间没有缺口或重叠', () => {
            const result = completeSpans(spans, 30);

            for (let i = 1; i < result.length; i++) {
                expect(result[i]?.start).toBe(
                    result[i - 1]?.end,
                );
            }
        });

        it('所有区间均为非空合法区间', () => {
            const result = completeSpans(spans, 30);

            for (const span of result) {
                expect(span.start)
                    .toBeGreaterThanOrEqual(0);

                expect(span.end)
                    .toBeGreaterThan(span.start);

                expect(span.end)
                    .toBeLessThanOrEqual(30);
            }
        });

        it('所有区间的长度之和等于源码长度', () => {
            const result = completeSpans(spans, 30);

            const totalLength = result.reduce(
                (sum, span) =>
                    sum + span.end - span.start,
                0,
            );

            expect(totalLength).toBe(30);
        });

        it('保留所有原始语法区间', () => {
            const result = completeSpans(spans, 30);

            for (const span of spans) {
                expect(result).toContainEqual(span);
            }
        });

        it('切片并拼接后能无损还原源码', () => {
            const content =
                '// 你好😀\r\n' +
                'const x = 1;\n' +
                'function run() {}\n' +
                '// trailing comment';

            const start = content.indexOf('const');
            const end = start + 'const x = 1;'.length;

            const result = completeSpans([
                { start, end },
            ], content.length);

            const restored = result
                .map(span =>
                    content.slice(span.start, span.end),
                )
                .join('');

            expect(restored).toBe(content);
        });

        it('补齐后的区间再次补齐结果不变', () => {
            const first = completeSpans(spans, 30);
            const second = completeSpans(first, 30);

            expect(second).toEqual(first);
        });

        it('支持大量区间', () => {
            const count = 10_000;

            const input = Array.from(
                { length: count },
                (_, i) => ({
                    start: i * 4 + 1,
                    end: i * 4 + 3,
                }),
            );

            const length = count * 4;
            const result = completeSpans(input, length);

            expect(result).toHaveLength(count * 2 + 1);

            let cursor = 0;

            for (const span of result) {
                expect(span.start).toBe(cursor);
                expect(span.end)
                    .toBeGreaterThan(span.start);

                cursor = span.end;
            }

            expect(cursor).toBe(length);
        });
    });
});


describe('mergeSpans', () => {
    describe('基础场景', () => {
        it('空数组返回空数组', () => {
            expect(mergeSpans([], 100)).toEqual([]);
        });

        it('单个小区间保持不变', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 30 },
                ], 100),
            ).toEqual([
                { start: 0, end: 30 },
            ]);
        });

        it('单个区间恰好等于 chunkSize', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 100 },
                ], 100),
            ).toEqual([
                { start: 0, end: 100 },
            ]);
        });

        it('单个超长区间保持完整', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 150 },
                ], 100),
            ).toEqual([
                { start: 0, end: 150 },
            ]);
        });

        it('支持最小合法 chunkSize', () => {
            const spans = [
                { start: 0, end: 1 },
                { start: 1, end: 2 },
            ];

            expect(mergeSpans(spans, 1)).toEqual(spans);
        });
    });

    describe('贪心合并', () => {
        it('将多个小区间合并为一个区间', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 10 },
                    { start: 10, end: 30 },
                    { start: 30, end: 60 },
                ], 100),
            ).toEqual([
                { start: 0, end: 60 },
            ]);
        });

        it('合并后恰好达到 chunkSize', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 40 },
                    { start: 40, end: 100 },
                ], 100),
            ).toEqual([
                { start: 0, end: 100 },
            ]);
        });

        it('合并后超过 chunkSize 时开启新组', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 30 },
                    { start: 30, end: 70 },
                    { start: 70, end: 120 },
                ], 100),
            ).toEqual([
                { start: 0, end: 70 },
                { start: 70, end: 120 },
            ]);
        });

        it('超过 chunkSize 一个字符也不合并', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 50 },
                    { start: 50, end: 101 },
                ], 100),
            ).toEqual([
                { start: 0, end: 50 },
                { start: 50, end: 101 },
            ]);
        });

        it('连续多次执行贪心合并', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 30 },
                    { start: 30, end: 70 },
                    { start: 70, end: 120 },
                    { start: 120, end: 140 },
                    { start: 140, end: 200 },
                ], 100),
            ).toEqual([
                { start: 0, end: 70 },
                { start: 70, end: 140 },
                { start: 140, end: 200 },
            ]);
        });

        it('所有相邻区间都无法合并', () => {
            const spans = [
                { start: 0, end: 60 },
                { start: 60, end: 120 },
                { start: 120, end: 180 },
            ];

            expect(
                mergeSpans(spans, 100),
            ).toEqual(spans);
        });

        it('不拆散较小节点来填满前一个区间', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 80 },
                    { start: 80, end: 110 },
                    { start: 110, end: 150 },
                ], 100),
            ).toEqual([
                { start: 0, end: 80 },
                { start: 80, end: 150 },
            ]);
        });

        it('不跳过中间节点进行非相邻合并', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 40 },
                    { start: 40, end: 120 },
                    { start: 120, end: 160 },
                ], 100),
            ).toEqual([
                { start: 0, end: 40 },
                { start: 40, end: 120 },
                { start: 120, end: 160 },
            ]);
        });
    });

    describe('超长区间处理', () => {
        it('超长区间位于开头', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 150 },
                    { start: 150, end: 180 },
                    { start: 180, end: 220 },
                ], 100),
            ).toEqual([
                { start: 0, end: 150 },
                { start: 150, end: 220 },
            ]);
        });

        it('超长区间位于中间', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 30 },
                    { start: 30, end: 180 },
                    { start: 180, end: 200 },
                ], 100),
            ).toEqual([
                { start: 0, end: 30 },
                { start: 30, end: 180 },
                { start: 180, end: 200 },
            ]);
        });

        it('超长区间位于末尾', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 30 },
                    { start: 30, end: 70 },
                    { start: 70, end: 220 },
                ], 100),
            ).toEqual([
                { start: 0, end: 70 },
                { start: 70, end: 220 },
            ]);
        });

        it('多个连续超长区间保持独立', () => {
            const spans = [
                { start: 0, end: 150 },
                { start: 150, end: 350 },
                { start: 350, end: 600 },
            ];

            expect(
                mergeSpans(spans, 100),
            ).toEqual(spans);
        });

        it('超长区间前后的小区间分别合并', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 20 },
                    { start: 20, end: 50 },
                    { start: 50, end: 250 },
                    { start: 250, end: 280 },
                    { start: 280, end: 310 },
                ], 100),
            ).toEqual([
                { start: 0, end: 50 },
                { start: 50, end: 250 },
                { start: 250, end: 310 },
            ]);
        });

        it('恰好等于 chunkSize 的区间独立保存', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 20 },
                    { start: 20, end: 120 },
                    { start: 120, end: 150 },
                    { start: 150, end: 180 },
                ], 100),
            ).toEqual([
                { start: 0, end: 20 },
                { start: 20, end: 120 },
                { start: 120, end: 180 },
            ]);
        });

        it('超长区间与小区间交替出现', () => {
            const spans = [
                { start: 0, end: 20 },
                { start: 20, end: 170 },
                { start: 170, end: 190 },
                { start: 190, end: 340 },
                { start: 340, end: 360 },
            ];

            expect(
                mergeSpans(spans, 100),
            ).toEqual(spans);
        });
    });

    describe('chunkSize 参数校验', () => {
        it.each([
            0,
            -1,
            -100,
            0.5,
            1.5,
            NaN,
            Infinity,
            -Infinity,
            Number.MAX_SAFE_INTEGER + 1,
        ])('拒绝非法 chunkSize：%s', chunkSize => {
            expect(() =>
                mergeSpans([], chunkSize),
            ).toThrow();
        });

        it('非空输入也拒绝非法 chunkSize', () => {
            expect(() =>
                mergeSpans([
                    { start: 0, end: 10 },
                ], 0),
            ).toThrow();
        });

        it('支持最大安全整数作为 chunkSize', () => {
            expect(
                mergeSpans([
                    { start: 0, end: 10 },
                    { start: 10, end: 20 },
                ], Number.MAX_SAFE_INTEGER),
            ).toEqual([
                { start: 0, end: 20 },
            ]);
        });
    });

    describe('不可变性与引用独立性', () => {
        it('不修改输入数组及其对象', () => {
            const spans = Object.freeze([
                Object.freeze({ start: 0, end: 30 }),
                Object.freeze({ start: 30, end: 60 }),
                Object.freeze({ start: 60, end: 210 }),
            ]);

            expect(
                mergeSpans(spans, 100),
            ).toEqual([
                { start: 0, end: 60 },
                { start: 60, end: 210 },
            ]);

            expect(spans).toEqual([
                { start: 0, end: 30 },
                { start: 30, end: 60 },
                { start: 60, end: 210 },
            ]);
        });

        it('返回新的数组', () => {
            const spans = [
                { start: 0, end: 10 },
            ];

            expect(
                mergeSpans(spans, 100),
            ).not.toBe(spans);
        });

        it('未合并的小区间也返回独立对象', () => {
            const spans = [
                { start: 0, end: 10 },
            ];

            const result = mergeSpans(spans, 100);

            expect(result[0]).not.toBe(spans[0]);
        });

        it('超长区间也返回独立对象', () => {
            const spans = [
                { start: 0, end: 150 },
            ];

            const result = mergeSpans(spans, 100);

            expect(result[0]).not.toBe(spans[0]);
        });

        it('修改合并后的对象不会影响输入', () => {
            const spans = [
                { start: 0, end: 20 },
                { start: 20, end: 40 },
            ];

            const result = mergeSpans(spans, 100);

            result[0]!.end = 10;

            expect(spans).toEqual([
                { start: 0, end: 20 },
                { start: 20, end: 40 },
            ]);
        });

        it('修改输入不会影响输出', () => {
            const spans = [
                { start: 0, end: 20 },
                { start: 20, end: 40 },
            ];

            const result = mergeSpans(spans, 100);

            spans[0]!.start = 5;
            spans[1]!.end = 30;

            expect(result).toEqual([
                { start: 0, end: 40 },
            ]);
        });

        it('多次调用的结果相互独立', () => {
            const spans = [
                { start: 0, end: 20 },
                { start: 20, end: 40 },
            ];

            const first = mergeSpans(spans, 100);
            const second = mergeSpans(spans, 100);

            first[0]!.end = 10;

            expect(second).toEqual([
                { start: 0, end: 40 },
            ]);
        });
    });

    describe('算法不变量', () => {
        const spans: CodeSpan[] = [
            { start: 0, end: 30 },
            { start: 30, end: 70 },
            { start: 70, end: 120 },
            { start: 120, end: 270 },
            { start: 270, end: 290 },
            { start: 290, end: 330 },
        ];

        it('正确处理完整的混合区间序列', () => {
            expect(
                mergeSpans(spans, 100),
            ).toEqual([
                { start: 0, end: 70 },
                { start: 70, end: 120 },
                { start: 120, end: 270 },
                { start: 270, end: 330 },
            ]);
        });

        it('保持完整的源码覆盖范围', () => {
            const result = mergeSpans(spans, 100);

            expect(result[0]?.start).toBe(0);
            expect(result.at(-1)?.end).toBe(330);

            for (let i = 1; i < result.length; i++) {
                expect(result[i]?.start).toBe(
                    result[i - 1]?.end,
                );
            }
        });

        it('区间长度之和保持不变', () => {
            const result = mergeSpans(spans, 100);

            const totalLength = result.reduce(
                (sum, span) =>
                    sum + span.end - span.start,
                0,
            );

            expect(totalLength).toBe(330);
        });

        it('合并结果不产生零长度区间', () => {
            const result = mergeSpans(spans, 100);

            for (const span of result) {
                expect(span.end)
                    .toBeGreaterThan(span.start);
            }
        });

        it('只有原本超长的区间可以超过 chunkSize', () => {
            const result = mergeSpans(spans, 100);

            for (const span of result) {
                if (span.end - span.start > 100) {
                    expect(spans).toContainEqual(span);
                }
            }
        });

        it('每个原始区间都完整属于某个合并结果', () => {
            const result = mergeSpans(spans, 100);

            for (const original of spans) {
                expect(
                    result.some(span =>
                        span.start <= original.start &&
                        span.end >= original.end,
                    ),
                ).toBe(true);
            }
        });

        it('任意两个相邻输出区间都无法继续合并', () => {
            const result = mergeSpans(spans, 100);

            for (let i = 1; i < result.length; i++) {
                const previous = result[i - 1]!;
                const current = result[i]!;

                expect(current.end - previous.start)
                    .toBeGreaterThan(100);
            }
        });

        it('重复合并具有幂等性', () => {
            const first = mergeSpans(spans, 100);
            const second = mergeSpans(first, 100);

            expect(second).toEqual(first);
        });

        it('合并后区间数量不会增加', () => {
            const result = mergeSpans(spans, 100);

            expect(result.length)
                .toBeLessThanOrEqual(spans.length);
        });

        it('支持大量连续小区间', () => {
            const spans = Array.from(
                { length: 10_000 },
                (_, i) => ({
                    start: i,
                    end: i + 1,
                }),
            );

            const result = mergeSpans(spans, 100);

            expect(result).toHaveLength(100);

            for (const [i, span] of result.entries()) {
                expect(span).toEqual({
                    start: i * 100,
                    end: (i + 1) * 100,
                });
            }
        });
    });

    describe('与 completeSpans 集成', () => {
        it('补齐缺失区间后执行贪心合并', () => {
            const spans = completeSpans([
                { start: 10, end: 30 },
                { start: 40, end: 60 },
            ], 80);

            expect(
                mergeSpans(spans, 40),
            ).toEqual([
                { start: 0, end: 40 },
                { start: 40, end: 80 },
            ]);
        });

        it('合并后的区间能够无损还原源码', () => {
            const content =
                '// 你好😀\r\n' +
                'const x = 1;\n' +
                'function run() {}\n' +
                '// trailing comment';

            const start = content.indexOf('const');
            const end = start + 'const x = 1;'.length;

            const completed = completeSpans([
                { start, end },
            ], content.length);

            const merged = mergeSpans(completed, 20);

            const restored = merged
                .map(span =>
                    content.slice(span.start, span.end),
                )
                .join('');

            expect(restored).toBe(content);
        });
    });
});


describe('splitOversizedSpans', () => {
    describe('基础场景', () => {
        it('空数组返回空数组', () => {
            expect(
                splitOversizedSpans([], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([]);
        });

        it('无重叠配置下空数组返回空数组', () => {
            expect(
                splitOversizedSpans([], {
                    chunkSize: 100,
                    overlap: 0,
                }),
            ).toEqual([]);
        });

        it('小于 chunkSize 的区间保持不变', () => {
            const spans = [
                { start: 0, end: 60 },
            ];

            expect(
                splitOversizedSpans(spans, {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual(spans);
        });

        it('恰好等于 chunkSize 的区间保持不变', () => {
            const spans = [
                { start: 0, end: 100 },
            ];

            expect(
                splitOversizedSpans(spans, {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual(spans);
        });

        it('正常区间之间不引入 overlap', () => {
            const spans = [
                { start: 0, end: 60 },
                { start: 60, end: 140 },
                { start: 140, end: 240 },
            ];

            expect(
                splitOversizedSpans(spans, {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual(spans);
        });
    });

    describe('无重叠切分', () => {
        it('overlap 为 0 时仍然切分超长区间', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 250 },
                ], {
                    chunkSize: 100,
                    overlap: 0,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 100, end: 200 },
                { start: 200, end: 250 },
            ]);
        });

        it('支持非零起始偏移量', () => {
            expect(
                splitOversizedSpans([
                    { start: 70, end: 320 },
                ], {
                    chunkSize: 100,
                    overlap: 0,
                }),
            ).toEqual([
                { start: 70, end: 170 },
                { start: 170, end: 270 },
                { start: 270, end: 320 },
            ]);
        });

        it('长度恰好是 chunkSize 的整数倍', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 300 },
                ], {
                    chunkSize: 100,
                    overlap: 0,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 100, end: 200 },
                { start: 200, end: 300 },
            ]);
        });

        it('仅超过 chunkSize 一个字符', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 101 },
                ], {
                    chunkSize: 100,
                    overlap: 0,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 100, end: 101 },
            ]);
        });

        it('支持最小合法 chunkSize', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 4 },
                ], {
                    chunkSize: 1,
                    overlap: 0,
                }),
            ).toEqual([
                { start: 0, end: 1 },
                { start: 1, end: 2 },
                { start: 2, end: 3 },
                { start: 3, end: 4 },
            ]);
        });

        it('无重叠切分后相邻区间恰好连续', () => {
            const result = splitOversizedSpans([
                { start: 0, end: 351 },
            ], {
                chunkSize: 100,
                overlap: 0,
            });

            for (let i = 1; i < result.length; i++) {
                expect(result[i]?.start).toBe(
                    result[i - 1]?.end,
                );
            }
        });
    });

    describe('有重叠切分', () => {
        it('按照 chunkSize - overlap 推进窗口', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 250 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 180 },
                { start: 160, end: 250 },
            ]);
        });

        it('支持非零起始偏移量', () => {
            expect(
                splitOversizedSpans([
                    { start: 70, end: 320 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 70, end: 170 },
                { start: 150, end: 250 },
                { start: 230, end: 320 },
            ]);
        });

        it('最后一个窗口恰好覆盖原始区间末尾', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 180 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 180 },
            ]);
        });

        it('最后一个窗口不足 chunkSize', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 181 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 180 },
                { start: 160, end: 181 },
            ]);
        });

        it('超长一个字符时保留指定 overlap', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 101 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 101 },
            ]);
        });

        it('支持 overlap 为 1', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 9 },
                ], {
                    chunkSize: 4,
                    overlap: 1,
                }),
            ).toEqual([
                { start: 0, end: 4 },
                { start: 3, end: 7 },
                { start: 6, end: 9 },
            ]);
        });

        it('支持最大合法 overlap', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 7 },
                ], {
                    chunkSize: 4,
                    overlap: 3,
                }),
            ).toEqual([
                { start: 0, end: 4 },
                { start: 1, end: 5 },
                { start: 2, end: 6 },
                { start: 3, end: 7 },
            ]);
        });

        it('相邻切分窗口具有精确的 overlap', () => {
            const result = splitOversizedSpans([
                { start: 10, end: 500 },
            ], {
                chunkSize: 100,
                overlap: 30,
            });

            for (let i = 1; i < result.length; i++) {
                const previous = result[i - 1]!;
                const current = result[i]!;

                expect(previous.end - current.start)
                    .toBe(30);
            }
        });

        it('每个新窗口都覆盖至少一个新增字符', () => {
            const result = splitOversizedSpans([
                { start: 0, end: 1000 },
            ], {
                chunkSize: 100,
                overlap: 90,
            });

            for (let i = 1; i < result.length; i++) {
                expect(result[i]!.end)
                    .toBeGreaterThan(result[i - 1]!.end);
            }
        });
    });

    describe('混合区间处理', () => {
        it('只切分中间的超长区间', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 70 },
                    { start: 70, end: 320 },
                    { start: 320, end: 380 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 70 },
                { start: 70, end: 170 },
                { start: 150, end: 250 },
                { start: 230, end: 320 },
                { start: 320, end: 380 },
            ]);
        });

        it('超长区间位于开头', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 180 },
                    { start: 180, end: 240 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 180 },
                { start: 180, end: 240 },
            ]);
        });

        it('超长区间位于末尾', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 60 },
                    { start: 60, end: 240 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 60 },
                { start: 60, end: 160 },
                { start: 140, end: 240 },
            ]);
        });

        it('多个连续超长区间分别切分', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 180 },
                    { start: 180, end: 360 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 180 },
                { start: 180, end: 280 },
                { start: 260, end: 360 },
            ]);
        });

        it('无重叠配置也支持混合区间', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 50 },
                    { start: 50, end: 200 },
                    { start: 200, end: 250 },
                ], {
                    chunkSize: 100,
                    overlap: 0,
                }),
            ).toEqual([
                { start: 0, end: 50 },
                { start: 50, end: 150 },
                { start: 150, end: 200 },
                { start: 200, end: 250 },
            ]);
        });

        it('不会重新合并切分产生的小区间', () => {
            expect(
                splitOversizedSpans([
                    { start: 0, end: 110 },
                    { start: 110, end: 130 },
                ], {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 110 },
                { start: 110, end: 130 },
            ]);
        });
    });

    describe('参数校验', () => {
        it.each([
            0,
            -1,
            0.5,
            NaN,
            Infinity,
            -Infinity,
        ])('拒绝非法 chunkSize：%s', chunkSize => {
            expect(() =>
                splitOversizedSpans([], {
                    chunkSize,
                    overlap: 0,
                }),
            ).toThrow();
        });

        it.each([
            -1,
            0.5,
            NaN,
            Infinity,
            -Infinity,
        ])('拒绝非法 overlap：%s', overlap => {
            expect(() =>
                splitOversizedSpans([], {
                    chunkSize: 100,
                    overlap,
                }),
            ).toThrow();
        });

        it('拒绝 overlap 等于 chunkSize', () => {
            expect(() =>
                splitOversizedSpans([], {
                    chunkSize: 100,
                    overlap: 100,
                }),
            ).toThrow();
        });

        it('拒绝 overlap 大于 chunkSize', () => {
            expect(() =>
                splitOversizedSpans([], {
                    chunkSize: 100,
                    overlap: 101,
                }),
            ).toThrow();
        });

        it('非空输入同样执行参数校验', () => {
            expect(() =>
                splitOversizedSpans([
                    { start: 0, end: 100 },
                ], {
                    chunkSize: 0,
                    overlap: 0,
                }),
            ).toThrow();
        });
    });

    describe('不可变性与引用独立性', () => {
        it('不修改输入数组及其对象', () => {
            const spans = Object.freeze([
                Object.freeze({ start: 0, end: 50 }),
                Object.freeze({ start: 50, end: 250 }),
            ]);

            splitOversizedSpans(spans, {
                chunkSize: 100,
                overlap: 20,
            });

            expect(spans).toEqual([
                { start: 0, end: 50 },
                { start: 50, end: 250 },
            ]);
        });

        it('返回新的数组', () => {
            const spans = [
                { start: 0, end: 50 },
            ];

            expect(
                splitOversizedSpans(spans, {
                    chunkSize: 100,
                    overlap: 20,
                }),
            ).not.toBe(spans);
        });

        it.each([0, 20])(
            'overlap 为 %s 时正常区间也返回独立对象',
            overlap => {
                const spans = [
                    { start: 0, end: 50 },
                ];

                const result = splitOversizedSpans(
                    spans,
                    { chunkSize: 100, overlap },
                );

                expect(result[0]).not.toBe(spans[0]);
            },
        );

        it('切分产生的区间对象彼此独立', () => {
            const result = splitOversizedSpans([
                { start: 0, end: 180 },
            ], {
                chunkSize: 100,
                overlap: 20,
            });

            expect(result[0]).not.toBe(result[1]);

            result[0]!.end = 90;

            expect(result[1]).toEqual({
                start: 80,
                end: 180,
            });
        });

        it('修改输出对象不会影响输入对象', () => {
            const spans = [
                { start: 0, end: 250 },
            ];

            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            result[0]!.end = 50;

            expect(spans[0]).toEqual({
                start: 0,
                end: 250,
            });
        });

        it('修改输入对象不会影响输出对象', () => {
            const spans = [
                { start: 0, end: 50 },
            ];

            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 0 },
            );

            spans[0]!.end = 20;

            expect(result[0]?.end).toBe(50);
        });
    });

    describe('算法不变量与源码完整性', () => {
        const spans: CodeSpan[] = [
            { start: 0, end: 70 },
            { start: 70, end: 320 },
            { start: 320, end: 380 },
        ];

        it('所有输出区间均不超过 chunkSize', () => {
            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            for (const span of result) {
                expect(span.end - span.start)
                    .toBeLessThanOrEqual(100);
            }
        });

        it('所有输出区间均为非空区间', () => {
            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            for (const span of result) {
                expect(span.end)
                    .toBeGreaterThan(span.start);
            }
        });

        it('保持源码的起始与结束位置', () => {
            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            expect(result[0]?.start).toBe(0);
            expect(result.at(-1)?.end).toBe(380);
        });

        it('输出区间按照 start 严格递增', () => {
            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            for (let i = 1; i < result.length; i++) {
                expect(result[i]!.start)
                    .toBeGreaterThan(result[i - 1]!.start);
            }
        });

        it('相邻输出区间之间不存在缺口', () => {
            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            for (let i = 1; i < result.length; i++) {
                expect(result[i]!.start)
                    .toBeLessThanOrEqual(
                        result[i - 1]!.end,
                    );
            }
        });

        it('每个输出区间都属于某个原始区间', () => {
            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            for (const chunk of result) {
                expect(
                    spans.some(span =>
                        span.start <= chunk.start &&
                        span.end >= chunk.end,
                    ),
                ).toBe(true);
            }
        });

        it('所有原始位置均被至少一个窗口覆盖', () => {
            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            for (let i = 0; i < 380; i++) {
                expect(
                    result.some(span =>
                        span.start <= i &&
                        i < span.end,
                    ),
                ).toBe(true);
            }
        });

        it('再次切分具有幂等性', () => {
            const options = {
                chunkSize: 100,
                overlap: 20,
            };

            const first = splitOversizedSpans(
                spans,
                options,
            );

            const second = splitOversizedSpans(
                first,
                options,
            );

            expect(second).toEqual(first);
        });

        it('输出区间数量不会减少', () => {
            const result = splitOversizedSpans(
                spans,
                { chunkSize: 100, overlap: 20 },
            );

            expect(result.length)
                .toBeGreaterThanOrEqual(spans.length);
        });

        it('支持大量切分窗口', () => {
            const result = splitOversizedSpans([
                { start: 0, end: 100_000 },
            ], {
                chunkSize: 100,
                overlap: 50,
            });

            expect(result).toHaveLength(1999);

            expect(result[0]).toEqual({
                start: 0,
                end: 100,
            });

            expect(result.at(-1)).toEqual({
                start: 99_900,
                end: 100_000,
            });
        });
    });

    describe('与前置切分流程集成', () => {
        it('依次完成区间补齐、合并和切分', () => {
            const completed = completeSpans([
                { start: 10, end: 30 },
                { start: 30, end: 70 },
                { start: 70, end: 250 },
                { start: 250, end: 280 },
            ], 300);

            const merged = mergeSpans(completed, 100);

            const result = splitOversizedSpans(
                merged,
                { chunkSize: 100, overlap: 20 },
            );

            expect(result).toEqual([
                { start: 0, end: 70 },
                { start: 70, end: 170 },
                { start: 150, end: 250 },
                { start: 250, end: 300 },
            ]);
        });

        it('无重叠时切片拼接能够无损还原源码', () => {
            const content = [
                '// 你好😀',
                'const a = 1;',
                'function run() {',
                '    return a;',
                '}',
                '// trailing comment',
            ].join('\r\n');

            const start = content.indexOf('function');
            const end = content.indexOf('}') + 1;

            const completed = completeSpans([
                { start, end },
            ], content.length);

            const merged = mergeSpans(completed, 20);

            const result = splitOversizedSpans(
                merged,
                { chunkSize: 20, overlap: 0 },
            );

            const restored = result
                .map(span =>
                    content.slice(span.start, span.end),
                )
                .join('');

            expect(restored).toBe(content);
        });

        it('有重叠时去除重复部分后能无损还原源码', () => {
            const content =
                '// 示例😀\n' +
                'function run() {\n' +
                '    const result = 1 + 2;\n'.repeat(20) +
                '    return result;\n' +
                '}\n' +
                '// end';

            const completed = completeSpans(
                [],
                content.length,
            );

            const merged = mergeSpans(completed, 100);

            const result = splitOversizedSpans(
                merged,
                { chunkSize: 100, overlap: 20 },
            );

            let cursor = 0;
            let restored = '';

            for (const span of result) {
                restored += content.slice(
                    Math.max(cursor, span.start),
                    span.end,
                );

                cursor = span.end;
            }

            expect(cursor).toBe(content.length);
            expect(restored).toBe(content);
        });
    });
});
