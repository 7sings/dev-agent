/**
 * 匹配需要转义的终端不安全字符：
 * - C0 控制字符（U+0000–U+001F），排除 \t (U+0009) 和 \n (U+000A)
 * - DEL (U+007F) 与 C1 控制字符（U+0080–U+009F）
 * - Unicode 双向文本控制字符（Bidi_Control）：
 *   U+061C (ALM), U+200E (LRM), U+200F (RLM),
 *   U+202A–U+202E (LRE/RLE/PDF/LRO/RLO),
 *   U+2066–U+2069 (LRI/RLI/FSI/PDI)
 */

const UNSAFE_TERMINAL_CHAR_RE =
    // eslint-disable-next-line no-control-regex -- 审批预览需要识别并转义终端控制字符。
    /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

export function escapeTerminalText(text: string): string {
    return text.replace(UNSAFE_TERMINAL_CHAR_RE, (char) => {
        const code = char.charCodeAt(0);
        if (code <= 0xff) {
            return `\\x${code.toString(16).padStart(2, '0')}`;
        }
        return `\\u${code.toString(16).padStart(4, '0')}`;
    });
}

export function escapeTerminalField(text: string): string {
    return escapeTerminalText(text)
        .replaceAll('\n', '\\n')
        .replaceAll('\t', '\\t');
}

export type Terminal = Pick<NodeJS.WriteStream, 'isTTY' | 'columns' | 'getColorDepth'>;

export function terminalDisplay(terminal: Terminal = process.stdout) {
    if (!terminal.isTTY || process.env.NO_COLOR !== undefined || process.env.TERM === 'dumb') return;
    const depth = terminal.getColorDepth();
    if (depth < 4) return;
    const background = process.env.COLORFGBG?.split(';').at(-1);
    return {
        columns: Math.min(terminal.columns || 80, 512),
        depth,
        light: background === '15' || background === '7',
    };
}

export function foreground(hex: string, depth: number) {
    if (!/^#[a-f0-9]{6}$/i.test(hex)) return '';
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    if (depth >= 24) return '\x1b[38;2;' + rgb.join(';') + 'm';
    const cube = rgb.reduce((acc, n) => acc * 6 + Math.round(n / 51), 0);
    return '\x1b[38;5;' + (16 + cube) + 'm';
}
