import { stripVTControlCharacters as plain } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatApproval, formatTerminalApproval } from '../../src/cli/approval.js';
import { createAssistantRenderer, formatReadHistory } from '../../src/cli/assistant-renderer.js';

const tty = { isTTY: true, columns: 80, getColorDepth: () => 24 };
function create(content: string) {
    return {
        toolName: 'create_file' as const, toolCallId: 'c', fingerprint: 'a'.repeat(64),
        canonicalArgs: JSON.stringify({ fileName: 'debounce.ts', content }),
        snapshot: { absolutePath: '/tmp/debounce.ts' },
    };
}
beforeEach(() => {
    vi.stubEnv('NO_COLOR', undefined);
    vi.stubEnv('TERM', 'xterm-256color');
});
afterEach(() => vi.unstubAllEnvs());

it('highlights new files with syntax and added-line backgrounds in preview and full views', async () => {
    const code = Array.from({ length: 25 }, (_, i) => `const item${i} = ${i};`).join('\n');
    const approval = create(code);
    const original = structuredClone(approval);
    for (const mode of ['preview', 'full'] as const) {
        const output = await formatTerminalApproval(approval, mode, tty);
        expect(output).toContain('\x1b[48;2;');
        expect(output).toContain('\x1b[38;2;');
        expect(plain(output)).toContain('1 + const item0 = 0;');
        expect(plain(output).includes('25 + const item24')).toBe(mode === 'full');
        expect(plain(output).includes('输入 v')).toBe(mode === 'preview');
    }
    expect(approval).toEqual(original);
});

it('preserves the visible difference between an empty file and a blank line', async () => {
    expect(plain(await formatTerminalApproval(create(''), 'full', tty))).toContain('空文件');
    expect(plain(await formatTerminalApproval(create('\n'), 'full', tty))).toContain('1 +');
});

it('shows only a summary for new files whose content was already streamed', async () => {
    const approval = create('const item = 1;\n');
    for (const mode of ['preview', 'full'] as const) {
        const output = await formatTerminalApproval(approval, mode, tty, { streamed: true });
        expect(output).toBe(formatApproval(approval, mode, { streamed: true }));
        expect(output).toContain('Lines: 1');
        expect(output).not.toContain('const item');
    }
});

it('never executes terminal escapes from create_file content', async () => {
    const text = await formatTerminalApproval(create('x\x1b[2J\u202e'), 'full', tty);
    expect(text).not.toContain('\x1b[2J');
    expect(plain(text)).toContain('x\\x1b[2J\\u202e');
});

it('streams prose immediately, buffers only a partial code line and flushes unfinished blocks', async () => {
    const stream = await createAssistantRenderer(tty);
    expect(stream.write('你好')).toBe('你好');
    expect(stream.write('\n`')).toBe('\n');
    expect(stream.write('``ts\nconst x')).toBe('```ts\n');
    const line = stream.write(' = 1;\nreturn x');
    expect(plain(line)).toBe('const x = 1;\n');
    expect(line).toContain('\x1b[38;2;');
    expect(plain(stream.end())).toBe('return x');
    expect(stream.write('下一轮')).toBe('下一轮');
});

it('handles fences split at every character and preserves multiline grammar state', async () => {
    const source = '示例\n```typescript\n/* comment\nmore */\nconst x = 1;\n```\n结束';
    const renderer = await createAssistantRenderer(tty);
    const direct = renderer.write(source) + renderer.end();
    const streamed = [...source].map(c => renderer.write(c)).join('') + renderer.end();
    expect(streamed).toBe(direct);
    expect(plain(direct)).toBe(source);
    expect(direct).toContain('\x1b[38;2;');
    expect(direct.endsWith('结束')).toBe(true);
});

it('keeps unrecognized code fences readable and escapes assistant output', async () => {
    const renderer = await createAssistantRenderer(tty);
    const output = renderer.write('~~~unknown\n\x1b[2J\n~~~\n') + renderer.end();
    expect(output).toBe('~~~unknown\n\\x1b[2J\n~~~\n');
});

it('highlights read_file history with the original line offset', async () => {
    const raw = JSON.stringify({ success: true, data: { content: 'const x = 2;\n', path: 'a.ts', startLine: 17 } });
    const text = await formatReadHistory(raw, tty);
    expect(plain(text)).toContain('17   const x = 2;');
    expect(text).toContain('\x1b[38;2;');
    expect(await formatReadHistory('bad JSON', tty)).toBe('bad JSON');
});

it('keeps approval and assistant output plain under NO_COLOR', async () => {
    vi.stubEnv('NO_COLOR', '1');
    const approval = create('const x = 1;');
    expect(await formatTerminalApproval(approval, 'full', tty)).toBe(formatApproval(approval, 'full'));
    const renderer = await createAssistantRenderer(tty);
    expect(renderer.write('```ts\nconst')).toBe('```ts\nconst');
});
