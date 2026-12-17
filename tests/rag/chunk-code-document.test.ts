
import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';

import {
    chunkCodeDocument,
} from '../../src/rag/code-chunker.js';

import {
    TypeScriptParser,
} from '../../src/rag/typescript-parser.js';

import type {
    CodeDocument,
    CodeParser,
    CodeSpan,
    CodeChunk,
    ChunkOptions,
} from '../../src/rag/types.js';

// ==================== Test Helpers ====================

function createDocument(
    content: string,
    id = 'src/index.ts',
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

function createParser(spans: CodeSpan[]) {
    return {
        parse: vi.fn<CodeParser['parse']>()
            .mockResolvedValue(spans),
    };
}

const defaultOptions: ChunkOptions = {
    chunkSize: 100,
    overlap: 20,
};

function expectValidChunks(
    chunks: readonly CodeChunk[],
    document: CodeDocument,
    chunkSize: number,
): void {
    for (const [index, chunk] of chunks.entries()) {
        expect(chunk.id).toBe(`${document.id}:${index}`);
        expect(chunk.documentId).toBe(document.id);
        expect(chunk.index).toBe(index);

        expect(chunk.start).toBeGreaterThanOrEqual(0);
        expect(chunk.end).toBeGreaterThan(chunk.start);
        expect(chunk.end)
            .toBeLessThanOrEqual(document.content.length);

        expect(chunk.content).toBe(
            document.content.slice(chunk.start, chunk.end),
        );

        expect(chunk.content.length)
            .toBeLessThanOrEqual(chunkSize);

        expect(chunk.startLine).toBeGreaterThanOrEqual(1);
        expect(chunk.endLine)
            .toBeGreaterThanOrEqual(chunk.startLine);
    }
}

function expectFullCoverage(
    chunks: readonly CodeChunk[],
    content: string,
): void {
    let cursor = 0;
    let restored = '';

    for (const chunk of chunks) {
        // 不允许缺口
        expect(chunk.start).toBeLessThanOrEqual(cursor);

        // 每个窗口都必须提供新增内容
        expect(chunk.end).toBeGreaterThan(cursor);

        restored += content.slice(
            Math.max(cursor, chunk.start),
            chunk.end,
        );

        cursor = chunk.end;
    }

    expect(cursor).toBe(content.length);
    expect(restored).toBe(content);
}

// ==================== Mock Parser ====================

describe('chunkCodeDocument: Mock Parser', () => {
    describe('基础行为', () => {
        it('空源码返回空数组', async () => {
            const document = createDocument('');
            const parser = createParser([]);

            expect(
                await chunkCodeDocument(
                    document,
                    parser,
                    defaultOptions,
                ),
            ).toEqual([]);
        });

        it('纯空白源码不主动丢弃', async () => {
            const document = createDocument(' \t\n ');
            const parser = createParser([]);

            const chunks = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            expect(chunks).toHaveLength(1);
            expect(chunks[0]?.content).toBe(document.content);
        });

        it('正确向 Parser 传递源码和文件路径', async () => {
            const document = createDocument(
                'const x = 1;',
                'src/utils/example.ts',
            );

            const parser = createParser([]);

            await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            expect(parser.parse).toHaveBeenCalledTimes(1);

            expect(parser.parse).toHaveBeenCalledWith(
                document.content,
                document.id,
            );
        });

        it('构建完整的 CodeChunk 对象', async () => {
            const document = createDocument(
                'const x = 1;',
            );

            const parser = createParser([
                { start: 0, end: document.content.length },
            ]);

            expect(
                await chunkCodeDocument(
                    document,
                    parser,
                    defaultOptions,
                ),
            ).toEqual([
                {
                    id: 'src/index.ts:0',
                    documentId: 'src/index.ts',
                    index: 0,
                    content: document.content,
                    start: 0,
                    end: document.content.length,
                    startLine: 1,
                    endLine: 1,
                },
            ]);
        });
    });

    describe('流水线行为', () => {
        it('补齐 Parser 未覆盖的区间', async () => {
            const document = createDocument('abcdefghij');

            const parser = createParser([
                { start: 2, end: 5 },
                { start: 7, end: 9 },
            ]);

            const chunks = await chunkCodeDocument(
                document,
                parser,
                { chunkSize: 3, overlap: 0 },
            );

            expect(
                chunks.map(({ start, end }) => ({
                    start,
                    end,
                })),
            ).toEqual([
                { start: 0, end: 2 },
                { start: 2, end: 5 },
                { start: 5, end: 7 },
                { start: 7, end: 10 },
            ]);

            expectFullCoverage(chunks, document.content);
        });

        it('贪心合并相邻的小语法节点', async () => {
            const document = createDocument(
                'a'.repeat(30) +
                'b'.repeat(40) +
                'c'.repeat(50),
            );

            const parser = createParser([
                { start: 0, end: 30 },
                { start: 30, end: 70 },
                { start: 70, end: 120 },
            ]);

            const chunks = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            expect(
                chunks.map(chunk => chunk.content.length),
            ).toEqual([70, 50]);
        });

        it('正常语法节点不会受到 overlap 影响', async () => {
            const document = createDocument('x'.repeat(140));

            const parser = createParser([
                { start: 0, end: 70 },
                { start: 70, end: 140 },
            ]);

            const chunks = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            expect(
                chunks.map(({ start, end }) => ({
                    start,
                    end,
                })),
            ).toEqual([
                { start: 0, end: 70 },
                { start: 70, end: 140 },
            ]);
        });

        it('超长节点使用滑动窗口切分', async () => {
            const document = createDocument('x'.repeat(250));

            const parser = createParser([
                { start: 0, end: 250 },
            ]);

            const chunks = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            expect(
                chunks.map(({ start, end }) => ({
                    start,
                    end,
                })),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 180 },
                { start: 160, end: 250 },
            ]);
        });

        it('overlap 为 0 时仍执行超长切分', async () => {
            const document = createDocument('x'.repeat(250));

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                { chunkSize: 100, overlap: 0 },
            );

            expect(
                chunks.map(chunk => chunk.content.length),
            ).toEqual([100, 100, 50]);

            expect(
                chunks.map(chunk => chunk.content).join(''),
            ).toBe(document.content);
        });

        it('同时执行补齐、合并与超长切分', async () => {
            const document = createDocument('x'.repeat(300));

            const parser = createParser([
                { start: 10, end: 30 },
                { start: 30, end: 70 },
                { start: 70, end: 250 },
                { start: 250, end: 280 },
            ]);

            const chunks = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            expect(
                chunks.map(({ start, end }) => ({
                    start,
                    end,
                })),
            ).toEqual([
                { start: 0, end: 70 },
                { start: 70, end: 170 },
                { start: 150, end: 250 },
                { start: 250, end: 300 },
            ]);

            expectValidChunks(chunks, document, 100);
            expectFullCoverage(chunks, document.content);
        });

        it('Parser 返回空数组时使用通用切分', async () => {
            const document = createDocument('x'.repeat(180));

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                defaultOptions,
            );

            expect(
                chunks.map(({ start, end }) => ({
                    start,
                    end,
                })),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 180 },
            ]);
        });
    });

    describe('行号映射', () => {
        it.each([
            '\n',
            '\r\n',
            '\r',
        ])('正确映射换行符 %j', async newline => {
            const document = createDocument(
                ['abc', 'def', 'ghi'].join(newline),
            );

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                {
                    chunkSize: 3 + newline.length,
                    overlap: 0,
                },
            );

            expect(
                chunks.map(chunk => [
                    chunk.startLine,
                    chunk.endLine,
                ]),
            ).toEqual([
                [1, 1],
                [2, 2],
                [3, 3],
            ]);
        });

        it('正确处理 end 的排他边界', async () => {
            const document = createDocument('abc\ndef');

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                { chunkSize: 4, overlap: 0 },
            );

            expect(chunks[0]).toMatchObject({
                content: 'abc\n',
                start: 0,
                end: 4,
                startLine: 1,
                endLine: 1,
            });

            expect(chunks[1]).toMatchObject({
                content: 'def',
                start: 4,
                end: 7,
                startLine: 2,
                endLine: 2,
            });
        });

        it('正确处理跨越多行的 Chunk', async () => {
            const document = createDocument('a\nb\nc');

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                defaultOptions,
            );

            expect(chunks[0]).toMatchObject({
                startLine: 1,
                endLine: 3,
            });
        });

        it('正确处理文件末尾换行符', async () => {
            const document = createDocument('abc\n');

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                defaultOptions,
            );

            expect(chunks[0]).toMatchObject({
                startLine: 1,
                endLine: 1,
            });
        });

        it('正确处理连续空行', async () => {
            const document = createDocument('a\n\n\nb');

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                defaultOptions,
            );

            expect(chunks[0]).toMatchObject({
                startLine: 1,
                endLine: 4,
            });
        });

        it('正确处理仅包含换行符的源码', async () => {
            const document = createDocument('\n');

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                defaultOptions,
            );

            expect(chunks[0]).toMatchObject({
                content: '\n',
                startLine: 1,
                endLine: 1,
            });
        });

        it('正确处理 UTF-16 偏移量', async () => {
            const document = createDocument('你好😀\nx');

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                { chunkSize: 5, overlap: 0 },
            );

            expect(chunks[0]).toMatchObject({
                content: '你好😀\n',
                start: 0,
                end: 5,
                startLine: 1,
                endLine: 1,
            });

            expect(chunks[1]).toMatchObject({
                content: 'x',
                start: 5,
                end: 6,
                startLine: 2,
                endLine: 2,
            });
        });

        it('重叠窗口使用原始文件的行号', async () => {
            const document = createDocument(
                'abc\ndef\nghi\njkl',
            );

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                { chunkSize: 8, overlap: 4 },
            );

            expect(
                chunks.map(chunk => [
                    chunk.startLine,
                    chunk.endLine,
                ]),
            ).toEqual([
                [1, 2],
                [2, 3],
                [3, 4],
            ]);
        });
    });

    describe('错误处理', () => {
        const invalidOptions: ChunkOptions[] = [
            { chunkSize: 0, overlap: 0 },
            { chunkSize: -1, overlap: 0 },
            { chunkSize: 1.5, overlap: 0 },
            { chunkSize: NaN, overlap: 0 },
            { chunkSize: Infinity, overlap: 0 },
            { chunkSize: 100, overlap: -1 },
            { chunkSize: 100, overlap: 0.5 },
            { chunkSize: 100, overlap: 100 },
            { chunkSize: 100, overlap: 101 },
        ];

        it.each(invalidOptions)(
            '在调用 Parser 前拒绝非法配置：%j',
            async options => {
                const parser = createParser([]);

                await expect(
                    chunkCodeDocument(
                        createDocument('abc'),
                        parser,
                        options,
                    ),
                ).rejects.toThrow();

                expect(parser.parse).not.toHaveBeenCalled();
            },
        );

        it('空源码同样需要校验配置', async () => {
            const parser = createParser([]);

            await expect(
                chunkCodeDocument(
                    createDocument(''),
                    parser,
                    { chunkSize: 0, overlap: 0 },
                ),
            ).rejects.toThrow();

            expect(parser.parse).not.toHaveBeenCalled();
        });

        it('传播 Parser 抛出的异常', async () => {
            const error = new Error('Parser failed');

            const parser: CodeParser = {
                parse: vi.fn<CodeParser['parse']>()
                    .mockRejectedValue(error),
            };

            await expect(
                chunkCodeDocument(
                    createDocument('abc'),
                    parser,
                    defaultOptions,
                ),
            ).rejects.toBe(error);
        });

        const invalidSpanCases: {
            name: string;
            spans: CodeSpan[];
        }[] = [
                {
                    name: '负数偏移量',
                    spans: [{ start: -1, end: 3 }],
                },
                {
                    name: '超出源码范围',
                    spans: [{ start: 0, end: 11 }],
                },
                {
                    name: '零长度区间',
                    spans: [{ start: 3, end: 3 }],
                },
                {
                    name: '逆向区间',
                    spans: [{ start: 5, end: 3 }],
                },
                {
                    name: '区间重叠',
                    spans: [
                        { start: 0, end: 5 },
                        { start: 3, end: 8 },
                    ],
                },
                {
                    name: '区间顺序错误',
                    spans: [
                        { start: 5, end: 8 },
                        { start: 0, end: 3 },
                    ],
                },
            ];

        it.each(invalidSpanCases)(
            '拒绝 Parser 返回的非法区间：$name',
            async ({ spans }) => {
                await expect(
                    chunkCodeDocument(
                        createDocument('abcdefghij'),
                        createParser(spans),
                        defaultOptions,
                    ),
                ).rejects.toThrow();
            },
        );
    });

    describe('确定性与状态隔离', () => {
        it('相同输入产生相同输出', async () => {
            const document = createDocument('x'.repeat(250));
            const parser = createParser([]);

            const first = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            const second = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            expect(first).toEqual(second);
        });

        it('Chunk ID 和 index 连续且确定', async () => {
            const document = createDocument(
                'x'.repeat(250),
                'src/example.ts',
            );

            const chunks = await chunkCodeDocument(
                document,
                createParser([]),
                defaultOptions,
            );

            expect(chunks.map(chunk => chunk.id)).toEqual([
                'src/example.ts:0',
                'src/example.ts:1',
                'src/example.ts:2',
            ]);

            expect(chunks.map(chunk => chunk.index))
                .toEqual([0, 1, 2]);
        });

        it('不同文件不会产生相同 Chunk ID', async () => {
            const parser = createParser([]);

            const first = await chunkCodeDocument(
                createDocument('abc', 'src/a.ts'),
                parser,
                defaultOptions,
            );

            const second = await chunkCodeDocument(
                createDocument('abc', 'src/b.ts'),
                parser,
                defaultOptions,
            );

            expect(first[0]?.id).not.toBe(second[0]?.id);
        });

        it('不修改输入 Document', async () => {
            const document = Object.freeze(
                createDocument('x'.repeat(250)),
            );

            const original = { ...document };

            await chunkCodeDocument(
                document,
                createParser([]),
                defaultOptions,
            );

            expect(document).toEqual(original);
        });

        it('不修改 Parser 返回的 Span 对象', async () => {
            const spans = [
                { start: 0, end: 30 },
                { start: 30, end: 50 },
            ];

            const original = spans.map(span => ({
                ...span,
            }));

            for (const span of spans) {
                Object.freeze(span);
            }

            Object.freeze(spans);

            await chunkCodeDocument(
                createDocument('x'.repeat(50)),
                createParser(spans),
                defaultOptions,
            );

            expect(spans).toEqual(original);
        });

        it('每次调用返回独立的 Chunk 对象', async () => {
            const document = createDocument('abc');
            const parser = createParser([]);

            const first = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            const second = await chunkCodeDocument(
                document,
                parser,
                defaultOptions,
            );

            expect(first[0]).not.toBe(second[0]);

            first[0]!.content = 'modified';

            expect(second[0]?.content).toBe('abc');
        });

        it('并发解析不同文件不会发生状态污染', async () => {
            const parser = createParser([]);

            const [first, second] = await Promise.all([
                chunkCodeDocument(
                    createDocument('abc', 'src/a.ts'),
                    parser,
                    defaultOptions,
                ),
                chunkCodeDocument(
                    createDocument('xyz', 'src/b.ts'),
                    parser,
                    defaultOptions,
                ),
            ]);

            expect(first[0]).toMatchObject({
                documentId: 'src/a.ts',
                content: 'abc',
            });

            expect(second[0]).toMatchObject({
                documentId: 'src/b.ts',
                content: 'xyz',
            });
        });

        it('异步解析期间使用一致的配置快照', async () => {
            const options: ChunkOptions = {
                chunkSize: 100,
                overlap: 20,
            };

            const parser: CodeParser = {
                async parse() {
                    // 模拟 Parser 执行期间外部修改配置
                    await Promise.resolve();

                    options.chunkSize = 50;
                    options.overlap = 0;

                    return [];
                },
            };

            const chunks = await chunkCodeDocument(
                createDocument('x'.repeat(180)),
                parser,
                options,
            );

            expect(
                chunks.map(({ start, end }) => ({
                    start,
                    end,
                })),
            ).toEqual([
                { start: 0, end: 100 },
                { start: 80, end: 180 },
            ]);
        });
    });
});

// ==================== Real Parser ====================

describe('chunkCodeDocument: TypeScriptParser', () => {
    const parser = new TypeScriptParser();

    it('真实 Parser 正确处理空文件', async () => {
        expect(
            await chunkCodeDocument(
                createDocument(''),
                parser,
                defaultOptions,
            ),
        ).toEqual([]);
    });

    it('保留纯注释文件的内容', async () => {
        const document = createDocument(
            '// important documentation',
        );

        const chunks = await chunkCodeDocument(
            document,
            parser,
            defaultOptions,
        );

        expect(chunks).toHaveLength(1);
        expect(chunks[0]?.content).toBe(document.content);
    });

    it('保留完整函数的语义边界', async () => {
        const first =
            'function add(a: number, b: number) {\n' +
            '    return a + b;\n' +
            '}';

        const second =
            '\n\nfunction subtract(a: number, b: number) {\n' +
            '    return a - b;\n' +
            '}';

        const document = createDocument(first + second);

        const chunks = await chunkCodeDocument(
            document,
            parser,
            { chunkSize: 100, overlap: 20 },
        );

        expect(chunks.map(chunk => chunk.content))
            .toEqual([first, second]);
    });

    it('保留函数前导注释', async () => {
        const content =
            '// Calculate sum\n' +
            'function add(a, b) { return a + b; }';

        const chunks = await chunkCodeDocument(
            createDocument(content),
            parser,
            defaultOptions,
        );

        expect(chunks[0]?.content).toBe(content);
    });

    it('保留 JSDoc 与对应函数', async () => {
        const content = [
            '/**',
            ' * Calculate sum.',
            ' */',
            'function add(a, b) { return a + b; }',
        ].join('\n');

        const chunks = await chunkCodeDocument(
            createDocument(content),
            parser,
            defaultOptions,
        );

        expect(chunks).toHaveLength(1);
        expect(chunks[0]?.content).toBe(content);
    });

    it('不会遗漏文件末尾的独立注释', async () => {
        const content =
            'const x = 1;\n\n' +
            '// Important trailing documentation';

        const chunks = await chunkCodeDocument(
            createDocument(content),
            parser,
            { chunkSize: 20, overlap: 0 },
        );

        expectFullCoverage(chunks, content);

        expect(
            chunks.map(chunk => chunk.content).join(''),
        ).toBe(content);
    });

    it('将多个 import 合并为一个 Chunk', async () => {
        const content = [
            "import fs from 'node:fs';",
            "import path from 'node:path';",
            "import os from 'node:os';",
        ].join('\n');

        const chunks = await chunkCodeDocument(
            createDocument(content),
            parser,
            defaultOptions,
        );

        expect(chunks).toHaveLength(1);
        expect(chunks[0]?.content).toBe(content);
    });

    it('大小合适的 Class 不会拆散', async () => {
        const content = [
            'class Calculator {',
            '    add(a, b) { return a + b; }',
            '    sub(a, b) { return a - b; }',
            '}',
        ].join('\n');

        const chunks = await chunkCodeDocument(
            createDocument(content),
            parser,
            { chunkSize: 200, overlap: 20 },
        );

        expect(chunks).toHaveLength(1);
        expect(chunks[0]?.content).toBe(content);
    });

    it('超长函数自动降级切分', async () => {
        const content =
            'function run() {\n' +
            '    console.log("hello");\n'.repeat(30) +
            '}';

        const document = createDocument(content);

        const chunks = await chunkCodeDocument(
            document,
            parser,
            defaultOptions,
        );

        expect(chunks.length).toBeGreaterThan(1);

        expectValidChunks(chunks, document, 100);
        expectFullCoverage(chunks, content);

        for (let i = 1; i < chunks.length; i++) {
            expect(
                chunks[i - 1]!.end - chunks[i]!.start,
            ).toBe(20);
        }
    });

    it('支持实际 TSX 源码', async () => {
        const document = createDocument(
            'const App = () => <div>Hello</div>;',
            'src/App.tsx',
        );

        const chunks = await chunkCodeDocument(
            document,
            parser,
            defaultOptions,
        );

        expect(chunks).toHaveLength(1);

        expectValidChunks(chunks, document, 100);
        expectFullCoverage(chunks, document.content);
    });

    it('支持实际 JSX 源码', async () => {
        const document = createDocument(
            'const App = () => <div>Hello</div>;',
            'src/App.jsx',
        );

        const chunks = await chunkCodeDocument(
            document,
            parser,
            defaultOptions,
        );

        expectValidChunks(chunks, document, 100);
        expectFullCoverage(chunks, document.content);
    });

    it.each([
        'README.md',
        'config.json',
        'src/Main.java',
        'src/main.py',
    ])('不支持的语言自动降级：%s', async filePath => {
        const document = createDocument(
            'x'.repeat(180),
            filePath,
        );

        const chunks = await chunkCodeDocument(
            document,
            parser,
            defaultOptions,
        );

        expect(
            chunks.map(({ start, end }) => ({
                start,
                end,
            })),
        ).toEqual([
            { start: 0, end: 100 },
            { start: 80, end: 180 },
        ]);
    });

    it('支持 Markdown 文档的通用切分', async () => {
        const document = createDocument(
            '# Dev Agent\n\n' +
            'A TypeScript coding agent.\n'.repeat(20),
            'README.md',
        );

        const chunks = await chunkCodeDocument(
            document,
            parser,
            defaultOptions,
        );

        expectValidChunks(chunks, document, 100);
        expectFullCoverage(chunks, document.content);
    });

    it('支持尚未完成的源码', async () => {
        const document = createDocument(
            'function run() {\n    const x = ',
        );

        const chunks = await chunkCodeDocument(
            document,
            parser,
            defaultOptions,
        );

        expectValidChunks(chunks, document, 100);
        expectFullCoverage(chunks, document.content);
    });

    it('真实源码的行号基于原始文件', async () => {
        const first = 'const a = 1;';
        const second = '\nconst b = 2;';

        const document = createDocument(first + second);

        const chunks = await chunkCodeDocument(
            document,
            parser,
            { chunkSize: 13, overlap: 0 },
        );

        expect(chunks).toHaveLength(2);

        expect(chunks[0]).toMatchObject({
            content: first,
            startLine: 1,
            endLine: 1,
        });

        expect(chunks[1]).toMatchObject({
            content: second,
            startLine: 1,
            endLine: 2,
        });
    });

    it('复杂源码保持所有 Chunk 的契约', async () => {
        const content = [
            "import fs from 'node:fs';",
            '',
            'interface User {',
            '    id: string;',
            '    name: string;',
            '}',
            '',
            '// Create a user',
            'function createUser(name: string): User {',
            '    return { id: "1", name };',
            '}',
            '',
            'class Repository {',
            '    private users: User[] = [];',
            '',
            '    add(user: User) {',
            '        this.users.push(user);',
            '    }',
            '',
            '    getAll() {',
            '        return this.users;',
            '    }',
            '}',
            '',
            'export { createUser, Repository };',
            '',
            '// End of file',
        ].join('\n');

        const document = createDocument(content);

        const chunks = await chunkCodeDocument(
            document,
            parser,
            { chunkSize: 120, overlap: 20 },
        );

        expect(chunks.length).toBeGreaterThan(1);

        expectValidChunks(chunks, document, 120);
        expectFullCoverage(chunks, content);
    });
});
