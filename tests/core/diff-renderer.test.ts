import { stripVTControlCharacters as plain } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import stringWidth from 'string-width';
import { formatApproval, formatTerminalApproval } from '../../src/cli/approval.js';
import { parseDiff } from '../../src/cli/diff-parser.js';
import { renderDiff } from '../../src/cli/diff-renderer.js';
import { createEditDiff } from '../../src/utils/create-edit-diff.js';
import * as syntax from '../../src/cli/syntax-highlighter.js';

const tty = { isTTY: true, columns: 72, getColorDepth: () => 24 };
function edit(oldText: string, newText: string) {
    const diff = createEditDiff('demo.ts', oldText, newText);
    return {
        toolName: 'edit_file' as const, toolCallId: 'id', canonicalArgs: '{}', fingerprint: 'a'.repeat(64),
        snapshot: { absolutePath: '/project/demo.ts', mode: 0o644, diff, contentHash: 'b'.repeat(64) },
    };
}
const sample = edit('const count = 1;\n', 'const count = 2;\n');
beforeEach(() => {
    vi.stubEnv('NO_COLOR', undefined);
    vi.stubEnv('TERM', 'xterm-256color');
    vi.stubEnv('COLORFGBG', '15;0');
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('approval diff', () => {
    it('tracks old and new line numbers across separated hunks and EOF markers', () => {
        const middle = Array.from({ length: 14 }, (_, i) => String(i)).join('\n');
        const { hunks, added, removed } = parseDiff(edit(
            'old\n' + middle + '\nlast', 'one\ntwo\n' + middle + '\nend',
        ).snapshot.diff);
        expect([added, removed, hunks.length]).toEqual([3, 2, 2]);
        expect(hunks[1]).toContainEqual({ kind: 'remove', content: 'last', oldLine: 16 });
        expect(hunks[1]).toContainEqual({ kind: 'add', content: 'end', newLine: 17 });
        expect(hunks[1]?.filter(row => row.kind === 'meta')).toHaveLength(2);
    });

    it('adds background fills and syntax colors without changing the approval', async () => {
        const before = structuredClone(sample);
        const text = await formatTerminalApproval(sample, 'preview', tty);
        expect(text).toContain('\x1b[48;2;');
        expect(new Set(text.match(/\x1b\[38;2;[\d;]+m/g)).size).toBeGreaterThan(1);
        expect(plain(text)).toContain('Diff  +1  -1');
        expect(plain(text)).toContain('1 - const count = 1;');
        expect(plain(text)).toContain('1 + const count = 2;');
        expect(sample).toEqual(before);
    });

    it('wraps wide glyphs and keeps joined emoji intact in 256 colors', async () => {
        const text = await renderDiff(edit('old\n', '中文👩‍💻'.repeat(12) + '\n').snapshot.diff,
            'hello.ts', 'full', { columns: 25, depth: 8, light: false });
        expect(text).toContain('\x1b[48;5;');
        const lines = plain(text ?? '').trimEnd().split('\n');
        expect(lines.length).toBeGreaterThan(3);
        expect(lines.every(line => stringWidth(line) <= 24)).toBe(true);
        expect(lines.join('').match(/👩‍💻/gu)).toHaveLength(12);
    });

    it('escapes untrusted code and paths before applying terminal styles', async () => {
        const approval = edit('old\n', 'x\x1b[2J\u202e\x9b\r\n');
        approval.snapshot.absolutePath = '/bad\x1b[2J\nname.ts';
        const text = await formatTerminalApproval(approval, 'full', tty);
        expect(text).not.toContain('\x1b[2J');
        expect(plain(text)).toContain('x\\x1b[2J\\u202e\\x9b\\x0d');
        expect(plain(text)).toContain('/bad\\x1b[2J\\nname.ts');
    });

    it('limits physical preview rows and reveals the tail on full view', async () => {
        const approval = edit('old\n', 'x'.repeat(2150) + 'END\n');
        const preview = plain(await formatTerminalApproval(approval, 'preview', tty));
        expect(preview).toContain('输入 v');
        expect(preview).not.toContain('END');
        expect(plain(await formatTerminalApproval(approval, 'full', tty))).toContain('END');
    });

    it.each([{ isTTY: false }, { columns: 15 }, { getColorDepth: () => 1 }])(
        'keeps plain output on limited terminals %j', async overrides => {
            expect(await formatTerminalApproval(sample, 'full', { ...tty, ...overrides }))
                .toBe(formatApproval(sample, 'full'));
        },
    );

    it('uses basic colors without a grammar on a 16-color terminal', async () => {
        const text = await formatTerminalApproval(sample, 'full', { ...tty, getColorDepth: () => 4 });
        expect(text).toContain('\x1b[32m');
        expect(text).not.toContain('\x1b[48;');
        expect(plain(text)).toContain('1 + const count = 2;');
    });

    it('honors NO_COLOR', async () => {
        vi.stubEnv('NO_COLOR', '1');
        expect(await formatTerminalApproval(sample, 'full', tty)).toBe(formatApproval(sample, 'full'));
    });

    it('preserves the original escaped patch if highlighting or parsing fails', async () => {
        vi.spyOn(syntax, 'highlightHunk').mockRejectedValue(new Error('no grammar'));
        expect(await formatTerminalApproval(sample, 'full', tty)).toBe(formatApproval(sample, 'full'));
        const bad = edit('a', 'b');
        bad.snapshot.diff = 'invalid\x1b[2J';
        expect(await formatTerminalApproval(bad, 'full', tty)).toContain('invalid\\x1b[2J');
    });
});
