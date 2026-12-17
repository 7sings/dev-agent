
import { describe, it, expect } from 'vitest';

import {
    buildLineStarts,
    offsetToLine,
} from '../../src/rag/line-map.js';

describe('buildLineStarts', () => {
    describe('基础场景', () => {
        it.each([
            { content: '', expected: [0] },
            { content: 'abc', expected: [0] },
            { content: ' ', expected: [0] },
            { content: '\t', expected: [0] },
            { content: 'const x = 1;', expected: [0] },
        ])('正确处理 $content', ({ content, expected }) => {
            expect(buildLineStarts(content)).toEqual(expected);
        });
    });

    describe('LF 换行', () => {
        it.each([
            { content: '\n', expected: [0, 1] },
            { content: 'a\nb', expected: [0, 2] },
            { content: 'a\nb\nc', expected: [0, 2, 4] },
            { content: 'a\n', expected: [0, 2] },
            { content: '\na', expected: [0, 1] },
            { content: '\n\n', expected: [0, 1, 2] },
            { content: 'a\n\nb', expected: [0, 2, 3] },
        ])('正确处理 LF：$content', ({ content, expected }) => {
            expect(buildLineStarts(content)).toEqual(expected);
        });
    });

    describe('CRLF 换行', () => {
        it.each([
            { content: '\r\n', expected: [0, 2] },
            { content: 'a\r\nb', expected: [0, 3] },
            { content: 'a\r\n', expected: [0, 3] },
            { content: '\r\na', expected: [0, 2] },
            { content: '\r\n\r\n', expected: [0, 2, 4] },
            { content: 'a\r\nb\r\nc', expected: [0, 3, 6] },
        ])('正确处理 CRLF：$content', ({ content, expected }) => {
            expect(buildLineStarts(content)).toEqual(expected);
        });
    });

    describe('单独 CR 换行', () => {
        it.each([
            { content: '\r', expected: [0, 1] },
            { content: 'a\rb', expected: [0, 2] },
            { content: 'a\r', expected: [0, 2] },
            { content: '\ra', expected: [0, 1] },
            { content: '\r\r', expected: [0, 1, 2] },
        ])('正确处理 CR：$content', ({ content, expected }) => {
            expect(buildLineStarts(content)).toEqual(expected);
        });
    });

    describe('混合换行', () => {
        it.each([
            {
                content: 'a\nb\r\nc\rd',
                expected: [0, 2, 5, 7],
            },
            {
                content: '\n\r\n\r',
                expected: [0, 1, 3, 4],
            },
            {
                content: '\r\r\n',
                expected: [0, 1, 3],
            },
            {
                content: '\r\n\n',
                expected: [0, 2, 3],
            },
            {
                content: '\n\r',
                expected: [0, 1, 2],
            },
        ])('正确处理混合换行：$content', ({ content, expected }) => {
            expect(buildLineStarts(content)).toEqual(expected);
        });
    });

    describe('UTF-16 偏移量', () => {
        it.each([
            {
                content: '你好\n世界',
                expected: [0, 3],
            },
            {
                content: '😀\na',
                expected: [0, 3],
            },
            {
                content: '😀\r\n🚀',
                expected: [0, 4],
            },
            {
                content: '中文😀\nabc',
                expected: [0, 5],
            },
            {
                content: '😀\n🚀\n🌍',
                expected: [0, 3, 6],
            },
        ])('正确处理 Unicode：$content', ({ content, expected }) => {
            expect(buildLineStarts(content)).toEqual(expected);
        });
    });

    describe('真实代码及不变量', () => {
        it('能够通过行起始偏移量还原原始内容', () => {
            const content =
                'function run() {\r\n' +
                '    return 1;\n' +
                '}\r';

            const starts = buildLineStarts(content);

            expect(starts).toEqual([0, 18, 32, 34]);

            const lines = starts.map((start, index) =>
                content.slice(
                    start,
                    starts[index + 1] ?? content.length,
                ),
            );

            expect(lines).toEqual([
                'function run() {\r\n',
                '    return 1;\n',
                '}\r',
                '',
            ]);

            expect(lines.join('')).toBe(content);
        });

        it('所有行起始偏移量严格递增', () => {
            const starts = buildLineStarts(
                '\r\nabc\n\n你好\r😀\r\n',
            );

            expect(
                starts.slice(1).every(
                    (value, index) =>
                        value > (starts[index] ?? -1),
                ),
            ).toBe(true);
        });

        it('所有偏移量均在合法范围内', () => {
            const content = 'abc\r\n😀\n';
            const starts = buildLineStarts(content);

            expect(
                starts.every(
                    offset =>
                        offset >= 0 &&
                        offset <= content.length,
                ),
            ).toBe(true);
        });

        it('支持大量代码行', () => {
            const lineCount = 10_000;
            const content = 'abc\n'.repeat(lineCount);

            const starts = buildLineStarts(content);

            expect(starts).toHaveLength(lineCount + 1);

            expect(starts).toEqual(
                Array.from(
                    { length: lineCount + 1 },
                    (_, index) => index * 4,
                ),
            );
        });

        it('每次调用返回独立数组', () => {
            const first = buildLineStarts('a\nb');
            first.push(100);

            expect(buildLineStarts('a\nb')).toEqual([0, 2]);
        });
    });
});


describe('offsetToLine', () => {
    describe('基础查询', () => {
        const lineStarts = [0, 5, 12, 20];

        it.each([
            { offset: 0, expected: 1 },
            { offset: 3, expected: 1 },
            { offset: 4, expected: 1 },
            { offset: 5, expected: 2 },
            { offset: 6, expected: 2 },
            { offset: 11, expected: 2 },
            { offset: 12, expected: 3 },
            { offset: 19, expected: 3 },
            { offset: 20, expected: 4 },
            { offset: 25, expected: 4 },
        ])(
            'offset=$offset 对应第 $expected 行',
            ({ offset, expected }) => {
                expect(
                    offsetToLine(lineStarts, offset),
                ).toBe(expected);
            },
        );
    });

    describe('边界情况', () => {
        it.each([0, 1, 100, Number.MAX_SAFE_INTEGER])(
            '单行索引始终返回 1：%s',
            offset => {
                expect(offsetToLine([0], offset)).toBe(1);
            },
        );

        it('支持连续空行', () => {
            const starts = [0, 1, 2, 3];

            expect(offsetToLine(starts, 0)).toBe(1);
            expect(offsetToLine(starts, 1)).toBe(2);
            expect(offsetToLine(starts, 2)).toBe(3);
            expect(offsetToLine(starts, 3)).toBe(4);
        });

        it('超过最后一个起始偏移量时返回最后一行', () => {
            expect(
                offsetToLine([0, 5, 10], 1000),
            ).toBe(3);
        });

        it('不修改输入数组', () => {
            const starts = Object.freeze([0, 5, 10]);

            expect(offsetToLine(starts, 6)).toBe(2);
            expect(starts).toEqual([0, 5, 10]);
        });
    });

    describe('非法参数', () => {
        it('拒绝空行号索引', () => {
            expect(() =>
                offsetToLine([], 0),
            ).toThrow();
        });

        it.each([
            -1,
            -100,
            0.5,
            1.5,
            NaN,
            Infinity,
            -Infinity,
            Number.MAX_SAFE_INTEGER + 1,
        ])('拒绝非法 offset：%s', offset => {
            expect(() =>
                offsetToLine([0, 5, 10], offset),
            ).toThrow();
        });
    });

    describe('与 buildLineStarts 集成', () => {
        it('支持 LF 换行', () => {
            const starts = buildLineStarts('a\nb\nc');

            const actual = Array.from(
                { length: 6 },
                (_, i) => offsetToLine(starts, i),
            );

            expect(actual).toEqual([
                1, 1, 2, 2, 3, 3,
            ]);
        });

        it('支持 CRLF 换行', () => {
            const starts = buildLineStarts('a\r\nb');

            const actual = Array.from(
                { length: 5 },
                (_, i) => offsetToLine(starts, i),
            );

            expect(actual).toEqual([
                1, 1, 1, 2, 2,
            ]);
        });

        it('支持单独 CR 换行', () => {
            const starts = buildLineStarts('a\rb');

            expect(offsetToLine(starts, 0)).toBe(1);
            expect(offsetToLine(starts, 1)).toBe(1);
            expect(offsetToLine(starts, 2)).toBe(2);
        });

        it('支持混合换行符', () => {
            const starts = buildLineStarts(
                'a\nb\r\nc\rd',
            );

            const actual = Array.from(
                { length: 9 },
                (_, i) => offsetToLine(starts, i),
            );

            expect(actual).toEqual([
                1, 1, 2, 2, 2, 3, 3, 4, 4,
            ]);
        });

        it('支持空文件', () => {
            const starts = buildLineStarts('');

            expect(offsetToLine(starts, 0)).toBe(1);
        });

        it('支持末尾换行产生的空行', () => {
            const starts = buildLineStarts('abc\n');

            expect(offsetToLine(starts, 3)).toBe(1);
            expect(offsetToLine(starts, 4)).toBe(2);
        });

        it('支持 Emoji 的 UTF-16 偏移量', () => {
            const starts = buildLineStarts('😀\na');

            expect(offsetToLine(starts, 0)).toBe(1);
            expect(offsetToLine(starts, 1)).toBe(1);
            expect(offsetToLine(starts, 2)).toBe(1);
            expect(offsetToLine(starts, 3)).toBe(2);
        });

        it('支持大量代码行', () => {
            const content = 'abc\n'.repeat(10_000);
            const starts = buildLineStarts(content);

            expect(offsetToLine(starts, 0)).toBe(1);
            expect(offsetToLine(starts, 20_000)).toBe(5001);
            expect(offsetToLine(starts, 39_999)).toBe(10_000);
            expect(offsetToLine(starts, 40_000)).toBe(10_001);
        });
    });

    describe('算法正确性与复杂度', () => {
        it('二分查找结果与线性查找一致', () => {
            const starts = buildLineStarts(
                'abc\r\n你好\n😀\rtest\n\nend',
            );

            const contentLength = 22;

            for (
                let offset = 0;
                offset <= contentLength + 10;
                offset++
            ) {
                const expected = starts.filter(
                    start => start <= offset,
                ).length;

                expect(
                    offsetToLine(starts, offset),
                ).toBe(expected);
            }
        });

        it('行起点映射到对应的行号', () => {
            const starts = buildLineStarts(
                'a\nbb\r\nccc\rdddd\n',
            );

            starts.forEach((offset, index) => {
                expect(
                    offsetToLine(starts, offset),
                ).toBe(index + 1);
            });
        });

        it('查询结果随 offset 单调不减', () => {
            const starts = [0, 3, 8, 15, 20];

            let previous = 1;

            for (let offset = 0; offset <= 30; offset++) {
                const current = offsetToLine(starts, offset);

                expect(current).toBeGreaterThanOrEqual(
                    previous,
                );

                previous = current;
            }
        });

        it('查询次数符合对数级复杂度', () => {
            const size = 65_536;
            let reads = 0;

            const starts = new Proxy(
                Array.from(
                    { length: size },
                    (_, i) => i * 4,
                ),
                {
                    get(target, property, receiver) {
                        if (
                            typeof property === 'string' &&
                            /^\d+$/.test(property)
                        ) {
                            reads++;
                        }

                        return Reflect.get(
                            target,
                            property,
                            receiver,
                        );
                    },
                },
            );

            expect(
                offsetToLine(starts, 123_456),
            ).toBe(30_865);

            expect(reads).toBeGreaterThan(0);

            expect(reads).toBeLessThanOrEqual(
                Math.floor(Math.log2(size)) + 1,
            );
        });
    });
});
