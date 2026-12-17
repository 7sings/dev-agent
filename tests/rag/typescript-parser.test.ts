
import { describe, it, expect } from 'vitest';

import {
    TypeScriptParser,
} from '../../src/rag/typescript-parser.js';

const parser = new TypeScriptParser();

describe('TypeScriptParser', () => {
    describe('扩展名支持', () => {
        it.each([
            '.ts',
            '.mts',
            '.cts',
            '.tsx',
            '.js',
            '.jsx',
            '.mjs',
            '.cjs',
            '.TS',
            '.TSX',
            '.JS',
            '.JSX',
        ])('支持扩展名 %s', async ext => {
            const content = 'const x = 1;';

            expect(
                await parser.parse(content, `index${ext}`),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it.each([
            'index.java',
            'index.py',
            'index.go',
            'index.rs',
            'index.json',
            'README.md',
            'index.css',
            'index.html',
            'index',
            '',
        ])('不支持的文件返回空数组：%s', async filePath => {
            expect(
                await parser.parse('const x = 1;', filePath),
            ).toEqual([]);
        });

        it('支持嵌套目录中的文件', async () => {
            const content = 'const x = 1;';

            expect(
                await parser.parse(
                    content,
                    'src/utils/index.ts',
                ),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });
    });

    describe('顶层语法结构', () => {
        it.each([
            {
                name: '普通函数',
                content: 'function run() { return 1; }',
            },
            {
                name: '箭头函数',
                content: 'const run = () => 1;',
            },
            {
                name: '异步函数',
                content: 'async function run() { return 1; }',
            },
            {
                name: 'Class',
                content: 'class A { run() { return 1; } }',
            },
            {
                name: 'Interface',
                content: 'interface User { id: string; }',
            },
            {
                name: 'Type Alias',
                content: 'type ID = string | number;',
            },
            {
                name: 'Import',
                content: "import fs from 'node:fs';",
            },
            {
                name: 'Export',
                content: 'export const x = 1;',
            },
            {
                name: 'Enum',
                content: 'enum Status { Pending, Done }',
            },
            {
                name: 'Namespace',
                content: 'namespace A { export const x = 1; }',
            },
            {
                name: '对象方法',
                content: 'const obj = { run() { return 1; } };',
            },
            {
                name: '嵌套函数',
                content:
                    'function outer() {' +
                    ' function inner() { return 1; }' +
                    ' return inner(); }',
            },
        ])('保留完整的 $name', async ({ content }) => {
            const spans = await parser.parse(
                content,
                'index.ts',
            );

            expect(spans).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it('按照源码顺序提取多个顶层语句', async () => {
            const parts = [
                "import fs from 'node:fs';",
                '\n\nfunction run() { return 1; }',
                '\n\nclass A { run() {} }',
                '\n\nconst x = () => 1;',
            ];

            const content = parts.join('');
            const spans = await parser.parse(content, 'index.ts');

            expect(spans).toHaveLength(4);

            expect(
                spans.map(({ start, end }) =>
                    content.slice(start, end),
                ),
            ).toEqual(parts);
        });

        it('不将 Class 方法拆成独立顶层区间', async () => {
            const content = [
                'class Calculator {',
                '    add(a: number, b: number) {',
                '        return a + b;',
                '    }',
                '    subtract(a: number, b: number) {',
                '        return a - b;',
                '    }',
                '}',
            ].join('\n');

            expect(
                await parser.parse(content, 'calculator.ts'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it('支持 TSX 语法', async () => {
            const content =
                'const App = (): JSX.Element => <div>Hello</div>;';

            expect(
                await parser.parse(content, 'App.tsx'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it('支持 JSX 语法', async () => {
            const content =
                'const App = () => <div>Hello</div>;';

            expect(
                await parser.parse(content, 'App.jsx'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });
    });

    describe('注释与空白字符', () => {
        it.each([
            '',
            ' ',
            '\t\n\r\n',
            '// comment only',
            '/* comment only */',
        ])('无顶层语句时返回空数组：%j', async content => {
            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([]);
        });

        it('保留前导单行注释', async () => {
            const content =
                '// 计算两个数字之和\n' +
                'function add(a, b) { return a + b; }';

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it('保留前导多行注释', async () => {
            const content =
                '/*\n * 描述函数行为\n */\n' +
                'function run() {}';

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it('保留 JSDoc', async () => {
            const content =
                '/**\n * Calculate sum.\n */\n' +
                'function add(a, b) { return a + b; }';

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it('保留不同语句之间的注释和空白', async () => {
            const first = 'const a = 1;';
            const second = '\n\n// 第二个变量\nconst b = 2;';
            const content = first + second;

            const spans = await parser.parse(content, 'index.ts');

            expect(
                spans.map(({ start, end }) =>
                    content.slice(start, end),
                ),
            ).toEqual([first, second]);
        });

        it('末尾独立注释不属于顶层语句区间', async () => {
            const code = 'const x = 1;';
            const content = code + '\n\n// trailing comment';

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([
                { start: 0, end: code.length },
            ]);
        });

        it('末尾空白不计入最后一个语句', async () => {
            const code = 'const x = 1;';
            const content = code + '\n\n  ';

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([
                { start: 0, end: code.length },
            ]);
        });
    });

    describe('源码偏移量', () => {
        it('使用 UTF-16 偏移量而非 UTF-8 字节偏移量', async () => {
            const first = 'const text = "你好😀";';
            const second = '\nconst x = 1;';
            const content = first + second;

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([
                {
                    start: 0,
                    end: first.length,
                },
                {
                    start: first.length,
                    end: content.length,
                },
            ]);
        });

        it('正确处理 CRLF 换行', async () => {
            const first = 'const a = 1;';
            const second = '\r\n\r\nconst b = 2;';
            const content = first + second;

            const spans = await parser.parse(content, 'index.ts');

            expect(
                spans.map(({ start, end }) =>
                    content.slice(start, end),
                ),
            ).toEqual([first, second]);
        });

        it('所有区间均处于合法范围且非空', async () => {
            const content = [
                '// import',
                "import fs from 'node:fs';",
                'const a = 1;',
                'function run() { return a; }',
                'class A {}',
                '// end',
            ].join('\n');

            const spans = await parser.parse(content, 'index.ts');

            for (const span of spans) {
                expect(span.start).toBeGreaterThanOrEqual(0);
                expect(span.end).toBeGreaterThan(span.start);
                expect(span.end).toBeLessThanOrEqual(
                    content.length,
                );
            }
        });

        it('区间有序且不重叠', async () => {
            const content = 'const x = 1;\n'.repeat(100);

            const spans = await parser.parse(content, 'index.ts');

            expect(spans).toHaveLength(100);

            let previousEnd = 0;

            for (const span of spans) {
                expect(span.start)
                    .toBeGreaterThanOrEqual(previousEnd);

                previousEnd = span.end;
            }
        });
    });

    describe('容错与稳定性', () => {
        it('支持存在语法错误的源码', async () => {
            const content = 'function run() {';

            const spans = await parser.parse(content, 'index.ts');

            expect(spans.length).toBeGreaterThan(0);

            for (const span of spans) {
                expect(span.start).toBeGreaterThanOrEqual(0);
                expect(span.end).toBeGreaterThan(span.start);
                expect(span.end).toBeLessThanOrEqual(
                    content.length,
                );
            }
        });

        it('不会执行源码中的代码', async () => {
            const content = 'throw new Error("do not execute");';

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it('多次解析相同源码得到一致结果', async () => {
            const content =
                'const a = 1;\nfunction run() {}';

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual(
                await parser.parse(content, 'index.ts'),
            );
        });

        it('不同解析任务之间不存在状态污染', async () => {
            await parser.parse(
                'const a = 1;\nconst b = 2;',
                'first.ts',
            );

            const content = 'function run() {}';

            expect(
                await parser.parse(content, 'second.ts'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });

        it('返回独立的区间数组', async () => {
            const content = 'const x = 1;';

            const first = await parser.parse(content, 'index.ts');

            first.push({ start: 100, end: 200 });

            expect(
                await parser.parse(content, 'index.ts'),
            ).toEqual([
                { start: 0, end: content.length },
            ]);
        });
    });
});
