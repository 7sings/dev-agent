import { extname } from 'node:path';
import type { DiffRow } from './diff-parser.js';

export const languages = {
    '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'jsx',
    '.json': 'json', '.md': 'markdown', '.py': 'python', '.sh': 'shellscript',
    '.html': 'html', '.css': 'css', '.yaml': 'yaml', '.yml': 'yaml', '.sql': 'sql',
} as const;

export interface Span {
    content: string;
    color?: string;
}

// Shiki caches grammars in its shared highlighter. Only load it on a color terminal.
export async function highlightHunk(rows: DiffRow[], path: string, light: boolean) {
    const spans = new Map<DiffRow, Span[]>();
    const ext = extname(path).toLowerCase();
    if (!Object.hasOwn(languages, ext)) return spans;
    const lang = languages[ext as keyof typeof languages];
    const { codeToTokens } = await import('shiki');
    // Keep removed and inserted code in separate grammar states for multiline tokens.
    for (const side of ['oldLine', 'newLine'] as const) {
        const source = rows.filter(row => row[side] !== undefined);
        if (!source.length) continue;
        const code = source.map(row => row.content).join('\n');
        const { tokens } = await codeToTokens(code, { lang, theme: light ? 'github-light' : 'github-dark' });
        source.forEach((row, i) => {
            const line = tokens[i];
            // A grammar must never be able to change the text being approved.
            if (line && line.map(token => token.content).join('') === row.content) spans.set(row, line);
        });
    }
    return spans;
}
