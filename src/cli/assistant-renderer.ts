import type { GrammarState } from 'shiki';
import { escapeTerminalField, escapeTerminalText, foreground, terminalDisplay, type Terminal } from './terminal-text.js';
import { languages } from './syntax-highlighter.js';

const supported = [...new Set(Object.values(languages))];
type Language = typeof supported[number];
const aliases = new Map<string, Language>();
for (const [ext, name] of Object.entries(languages)) {
    aliases.set(ext.slice(1), name);
    aliases.set(name, name);
}
aliases.set('bash', 'shellscript');

// Load before the synchronous event callback starts, so tokens cannot overtake tool prompts.
export async function prepareColors(terminal: Terminal) {
    const display = terminalDisplay(terminal);
    if (!display || display.depth < 8) return;
    const theme = display.light ? 'github-light' : 'github-dark';
    const { getSingletonHighlighter } = await import('shiki');
    const highlighter = await getSingletonHighlighter({ langs: supported, themes: [theme] });
    return (line: string, lang: Language, grammarState?: GrammarState) => {
        const { tokens } = highlighter.codeToTokens(line, { lang, theme, grammarState });
        const state = highlighter.getLastGrammarState(tokens);
        const spans = tokens[0];
        if (!spans || spans.map(span => span.content).join('') !== line) return { text: line, state };
        const text = spans.map(span => span.color
            ? foreground(span.color, display.depth) + span.content + '\x1b[39m'
            : span.content).join('');
        return { text, state };
    };
}

export async function createAssistantRenderer(terminal: Terminal = process.stdout) {
    let paint = await prepareColors(terminal).catch(() => undefined);
    let fence = '';
    let language: Language | undefined;
    let state: GrammarState | undefined;
    let pending = '';
    let prose = false;

    function completeLine(line: string) {
        if (prose) {
            prose = false;
            return line;
        }
        if (!fence) {
            const opening = /^ {0,3}(`{3,}|~{3,})[ \t]*(\S*)/.exec(line);
            if (opening) {
                fence = opening[1]!;
                language = aliases.get(opening[2]!.toLowerCase());
                state = undefined;
            }
            return line;
        }
        const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
        if (closing?.startsWith(fence)) {
            fence = '';
            return line;
        }
        if (!paint || !language || line.length > 4096) {
            state = undefined;
            return line;
        }
        try {
            const result = paint(line, language, state);
            state = result.state;
            return result.text;
        } catch {
            paint = undefined;
            return line;
        }
    }

    function write(delta: string) {
        const safe = escapeTerminalText(delta);
        if (!paint) {
            const tail = pending;
            pending = '';
            return tail + safe;
        }
        const lines = (pending + safe).split('\n');
        pending = lines.pop()!;
        let output = '';
        for (const line of lines) output += completeLine(line) + '\n';
        // Stream prose immediately. Buffer only possible fences and an unfinished code line.
        if (prose || (!fence && !/^ {0,3}(?:`{1,2}$|~{1,2}$|`{3}|~{3}|$)/.test(pending)) ||
            pending.length > 8192) {
            prose = true;
            output += pending;
            pending = '';
        }
        return output;
    }
    function end() {
        const tail = completeLine(pending);
        pending = fence = '';
        language = state = undefined;
        prose = false;
        return tail;
    }
    return { write, end };
}

export async function formatReadHistory(raw: string, terminal: Terminal = process.stdout) {
    try {
        const display = terminalDisplay(terminal);
        if (display && display.columns >= 24) {
            const { success, data } = JSON.parse(raw);
            if (success === true && typeof data?.path === 'string' && typeof data.content === 'string'
                && Number.isSafeInteger(data.startLine) && data.startLine > 0) {
                const { renderSource } = await import('./diff-renderer.js');
                const { content, ...metadata } = data;
                const body = await renderSource(content, data.path, 'full', display, data.startLine);
                return escapeTerminalField(JSON.stringify({ success, data: metadata })) + '\n' + body;
            }
        }
    } catch {
        // Keep malformed or failed tool responses visible.
    }
    return escapeTerminalText(raw);
}
