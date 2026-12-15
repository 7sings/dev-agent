
import { describe, it, expect } from 'vitest';
import { chunkDocument } from '../../src/rag/chunker.js';
import type {
    Document,
    ChunkOptions,
} from '../../src/rag/types.js';

const createDocument = (content: string): Document => ({
    id: 'doc-1',
    content,
});

describe('chunkDocument', () => {
    describe('基础切分', () => {
        it('空文档返回空数组', () => {
            expect(chunkDocument(createDocument(''), {
                chunkSize: 4,
                overlap: 0,
            })).toEqual([]);
        });

        it('短文档只生成一个完整 Chunk', () => {
            const chunks = chunkDocument(createDocument('ABC'), {
                chunkSize: 4,
                overlap: 1,
            });

            expect(chunks).toEqual([{
                id: 'doc-1:0',
                documentId: 'doc-1',
                content: 'ABC',
                index: 0,
                start: 0,
                end: 3,
            }]);
        });

        it('文档长度等于 chunkSize', () => {
            const chunks = chunkDocument(createDocument('ABCD'), {
                chunkSize: 4,
                overlap: 1,
            });

            expect(chunks).toHaveLength(1);
            expect(chunks[0]?.content).toBe('ABCD');
        });

        it('无重叠且能够整除', () => {
            const chunks = chunkDocument(createDocument('ABCDEFGH'), {
                chunkSize: 4,
                overlap: 0,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'ABCD', 'EFGH',
            ]);
        });

        it('无重叠且不能整除', () => {
            const chunks = chunkDocument(createDocument('ABCDEFGHIJ'), {
                chunkSize: 4,
                overlap: 0,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'ABCD', 'EFGH', 'IJ',
            ]);
        });
    });

    describe('Overlap 与边界处理', () => {
        it('正常重叠切分', () => {
            const chunks = chunkDocument(createDocument('ABCDEFGHIJ'), {
                chunkSize: 4,
                overlap: 1,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'ABCD', 'DEFG', 'GHIJ',
            ]);
        });

        it('重叠长度为 2', () => {
            const chunks = chunkDocument(createDocument('ABCDEFGHIJ'), {
                chunkSize: 4,
                overlap: 2,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'ABCD', 'CDEF', 'EFGH', 'GHIJ',
            ]);
        });

        it('最后一个 Chunk 不足 chunkSize', () => {
            const chunks = chunkDocument(createDocument('ABCDEFGHI'), {
                chunkSize: 4,
                overlap: 1,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'ABCD', 'DEFG', 'GHI',
            ]);
        });

        it('最大合法 overlap', () => {
            const chunks = chunkDocument(createDocument('ABCDE'), {
                chunkSize: 3,
                overlap: 2,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'ABC', 'BCD', 'CDE',
            ]);
        });

        it('最小合法 chunkSize', () => {
            const chunks = chunkDocument(createDocument('ABC'), {
                chunkSize: 1,
                overlap: 0,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'A', 'B', 'C',
            ]);
        });
    });

    describe('Metadata 与可追溯性', () => {
        const doc = createDocument('ABCDEFGHIJ');
        const options = { chunkSize: 4, overlap: 1 };

        it('Chunk ID 与 index 保持一致', () => {
            const chunks = chunkDocument(doc, options);

            expect(chunks.map(c => c.id)).toEqual([
                'doc-1:0',
                'doc-1:1',
                'doc-1:2',
            ]);

            expect(chunks.map(c => c.index)).toEqual([0, 1, 2]);
        });

        it('保留原始 documentId', () => {
            const chunks = chunkDocument(doc, options);

            expect(chunks).toHaveLength(3);
            for (const chunk of chunks) {
                expect(chunk.documentId).toBe(doc.id);
            }
        });

        it('正确记录左闭右开的区间', () => {
            const chunks = chunkDocument(doc, options);

            expect(chunks.map(c => [c.start, c.end])).toEqual([
                [0, 4],
                [3, 7],
                [6, 10],
            ]);
        });

        it('满足切分结果的所有基本不变量', () => {
            const content = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
            const document = createDocument(content);

            for (let size = 1; size <= 10; size++) {
                for (let overlap = 0; overlap < size; overlap++) {
                    const chunks = chunkDocument(document, {
                        chunkSize: size,
                        overlap,
                    });

                    expect(chunks.length).toBeGreaterThan(0);
                    expect(chunks[0]?.start).toBe(0);
                    expect(chunks.at(-1)?.end).toBe(content.length);

                    chunks.forEach((chunk, index) => {
                        expect(chunk.index).toBe(index);
                        expect(chunk.id).toBe(`${document.id}:${index}`);
                        expect(chunk.start).toBeGreaterThanOrEqual(0);
                        expect(chunk.end).toBeLessThanOrEqual(content.length);
                        expect(chunk.end).toBeGreaterThan(chunk.start);
                        expect(chunk.content.length).toBeLessThanOrEqual(size);
                        expect(chunk.content).toBe(
                            content.slice(chunk.start, chunk.end),
                        );

                        const previous = chunks[index - 1];

                        if (previous) {
                            expect(chunk.start).toBe(
                                previous.end - overlap,
                            );
                        }

                        if (index < chunks.length - 1) {
                            expect(chunk.content.length).toBe(size);
                            expect(chunk.end).toBeLessThan(content.length);
                        }
                    });
                }
            }
        });
    });

    describe('非法参数校验', () => {
        const invalidOptions: ChunkOptions[] = [
            { chunkSize: 0, overlap: 0 },
            { chunkSize: -1, overlap: 0 },
            { chunkSize: 1.5, overlap: 0 },
            { chunkSize: NaN, overlap: 0 },
            { chunkSize: Infinity, overlap: 0 },
            { chunkSize: -Infinity, overlap: 0 },
            { chunkSize: 4, overlap: -1 },
            { chunkSize: 4, overlap: 4 },
            { chunkSize: 4, overlap: 5 },
            { chunkSize: 4, overlap: 0.5 },
            { chunkSize: 4, overlap: NaN },
            { chunkSize: 4, overlap: Infinity },
            { chunkSize: 4, overlap: -Infinity },
        ];

        it.each(invalidOptions)(
            '拒绝非法参数 chunkSize=$chunkSize overlap=$overlap',
            (options) => {
                expect(() => chunkDocument(
                    createDocument('ABCDE'),
                    options,
                )).toThrow();
            },
        );

        it('即使文档为空也必须校验参数', () => {
            expect(() => chunkDocument(createDocument(''), {
                chunkSize: 0,
                overlap: 0,
            })).toThrow();
        });
    });

    describe('特殊文本处理', () => {
        it('支持中文文本', () => {
            const chunks = chunkDocument(createDocument('人工智能工程'), {
                chunkSize: 3,
                overlap: 0,
            });

            expect(chunks.map(c => c.content)).toEqual([
                '人工智', '能工程',
            ]);
        });

        it('保留空白字符', () => {
            const chunks = chunkDocument(createDocument('  \t '), {
                chunkSize: 2,
                overlap: 0,
            });

            expect(chunks.map(c => c.content)).toEqual([
                '  ', '\t ',
            ]);
        });

        it('保留换行符', () => {
            const chunks = chunkDocument(createDocument('AB\nCD'), {
                chunkSize: 3,
                overlap: 0,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'AB\n', 'CD',
            ]);
        });

        it('V1 使用 UTF-16 code unit 作为切分单位', () => {
            const chunks = chunkDocument(createDocument('A😀B'), {
                chunkSize: 2,
                overlap: 0,
            });

            expect(chunks.map(c => c.content)).toEqual([
                'A\uD83D',
                '\uDE00B',
            ]);

            expect(chunks.map(c => c.content).join('')).toBe('A😀B');
        });
    });

    describe('不可变性与确定性', () => {
        it('不修改原始文档和配置', () => {
            const doc = Object.freeze(createDocument('ABCDE'));
            const options = Object.freeze({
                chunkSize: 3,
                overlap: 1,
            });

            chunkDocument(doc, options);

            expect(doc).toEqual({
                id: 'doc-1',
                content: 'ABCDE',
            });

            expect(options).toEqual({
                chunkSize: 3,
                overlap: 1,
            });
        });

        it('相同输入生成相同结果', () => {
            const doc = createDocument('ABCDEFGHIJ');
            const options = { chunkSize: 4, overlap: 2 };

            expect(chunkDocument(doc, options)).toEqual(
                chunkDocument(doc, options),
            );
        });

        it('不同调用之间不存在共享状态', () => {
            const options = { chunkSize: 2, overlap: 0 };

            const first = chunkDocument({
                id: 'first',
                content: 'ABCD',
            }, options);

            const second = chunkDocument({
                id: 'second',
                content: 'EFGH',
            }, options);

            expect(first.map(c => c.id)).toEqual([
                'first:0', 'first:1',
            ]);

            expect(second.map(c => c.id)).toEqual([
                'second:0', 'second:1',
            ]);

            expect(first).not.toBe(second);
            expect(first[0]).not.toBe(second[0]);
        });
    });
});
