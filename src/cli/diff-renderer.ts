import { foreground } from './terminal-text.js';
import stringWidth from 'string-width';
import { parseDiff, type DiffRow } from './diff-parser.js';
import { highlightHunk, type Span } from './syntax-highlighter.js';
import { escapeTerminalField } from './terminal-text.js';

export interface DiffDisplay {
    columns: number;
    depth: number;
    light: boolean;
}

const reset = '\x1b[0m';
const indent = '  ';
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function background(kind: DiffRow['kind'], { depth, light }: DiffDisplay) {
    if (kind !== 'add' && kind !== 'remove') return '';
    const add = kind === 'add';
    if (depth < 8) return add ? '\x1b[32m' : '\x1b[31m';
    if (depth < 24) return '\x1b[48;5;' + (light ? (add ? 194 : 224) : (add ? 22 : 52)) + 'm';
    const rgb = light ? (add ? '218;250;228' : '255;228;230') : (add ? '21;54;40' : '65;31;39');
    return '\x1b[48;2;' + rgb + 'm';
}

function renderRow(row: DiffRow, tokens: Span[] | undefined, digits: number, display: DiffDisplay, maxRows: number) {
    const add = row.kind === 'add';
    const sign = add ? '+' : row.kind === 'remove' ? '-' : ' ';
    const number = String(row.newLine ?? row.oldLine ?? '').padStart(digits);
    const bg = background(row.kind, display);
    const signColor = add ? '\x1b[32;1m' : '\x1b[31;1m';
    const gutter = indent + '\x1b[2m' + number + reset + ' ' +
        (bg ? signColor + sign + reset : sign) + ' ';
    // Leave the final terminal column free to avoid an extra wrap on newline.
    const capacity = display.columns - digits - 6;
    const lines: string[] = [];
    let width = 0;
    let text = '';
    let lastColor = '';
    let tokenIndex = 0;
    let end = tokens?.[0]?.content.length ?? 0;
    function flush() {
        const prefix = lines.length ? ' '.repeat(digits + 5) : gutter;
        lines.push(prefix + bg + text + (bg ? ' '.repeat(capacity - width) : '') + reset);
        text = lastColor = '';
        width = 0;
    }

    for (const { segment, index } of graphemes.segment(row.content)) {
        const size = stringWidth(segment);
        if (width + size > capacity) {
            flush();
            if (lines.length >= maxRows) return lines;
        }
        while (tokens && tokenIndex < tokens.length && index >= end) {
            end += tokens[++tokenIndex]?.content.length ?? 0;
        }
        const color = tokens?.[tokenIndex]?.color ?? '';
        if (color !== lastColor) {
            text += color ? foreground(color, display.depth) : '\x1b[39m';
            lastColor = color;
        }
        text += segment;
        width += size;
    }
    flush();
    return lines;
}

/** Return undefined to keep the original escaped unified diff on unsupported input. */
export async function renderDiff(
    diff: string, path: string, mode: 'preview' | 'full', display: DiffDisplay,
): Promise<string | undefined> {
    if (display.depth < 4 || display.columns < 24 || diff.length > 256 * 1024) return;
    const { hunks, added, removed } = parseDiff(diff);
    const summary = '\x1b[1mDiff' + reset + '  \x1b[32m+' + added + reset + '  \x1b[31m-' + removed + reset;
    return [summary, await renderRows(hunks, path, mode, display)].join('\n');
}

export async function renderSource(
    content: string, path: string, mode: 'preview' | 'full', display: DiffDisplay, startLine?: number,
) {
    const lines = content.split('\n');
    if (content.endsWith('\n')) lines.pop();
    const rows = lines.map((text, i): DiffRow => ({
        kind: startLine === undefined ? 'add' : 'context',
        newLine: (startLine ?? 1) + i,
        content: text,
    }));
    return renderRows([rows], path, mode, display, 'Content');
}

async function renderRows(
    hunks: DiffRow[][], path: string, mode: 'preview' | 'full', display: DiffDisplay, label = 'Diff',
) {
    let digits = 1;
    for (const rows of hunks) {
        for (const row of rows) {
            digits = Math.max(digits, String(row.oldLine ?? 0).length, String(row.newLine ?? 0).length);
        }
    }
    const limit = mode === 'preview' ? 20 : Infinity;
    const lines: string[] = [];
    let truncated = false;
    outer: for (const hunk of hunks) {
        if (lines.length >= limit - 1) {
            truncated = true;
            break;
        }
        if (lines.length) lines.push(indent + '\x1b[2m⋯' + reset);
        const rows = hunk.slice(0, limit).map(row => ({
            ...row, content: escapeTerminalField(row.content),
        }));
        if (rows.length < hunk.length) truncated = true;
        const tokens = display.depth >= 8 && rows.every(row => row.content.length <= 4096)
            ? await highlightHunk(rows, path, display.light) : undefined;
        for (const row of rows) {
            const remaining = limit - lines.length;
            const parts = renderRow(row, tokens?.get(row), digits, display, remaining + 1);
            for (const part of parts.slice(0, remaining)) lines.push(part);
            if (parts.length > remaining) {
                truncated = true;
                break outer;
            }
        }
    }
    if (truncated) lines.push(`  … 输入 v 查看完整 ${label}`);
    return lines.join('\n');
}
