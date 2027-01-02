import { extname } from 'node:path';
import type { GrammarState } from 'shiki';
import type { AgentEvent } from '../core/agent-events.js';
import { prepareColors } from './assistant-renderer.js';
import { CreateFilePreview } from './create-file-preview.js';
import { languages } from './syntax-highlighter.js';
import { escapeTerminalField, escapeTerminalText, type Terminal } from './terminal-text.js';

interface FileBlock {
    pending: string;
    title?: string;
    grammar?: GrammarState;
}

/** 每次请求独立排队。只允许队首输出，后续文件保留已解码文本。 */
export async function createFilePreviewRenderer(terminal: Terminal = process.stdout) {
    const paint = await prepareColors(terminal).catch(() => undefined);
    const preview = new CreateFilePreview();
    const queue = new Map<number, FileBlock>();
    // 已完整流式展示正文的 create_file 调用；审批发生在 model_end 之后、下一轮 model_start 之前。
    const streamed = new Set<string>();
    let round = '';
    let visible = false;

    function reset() {
        preview.reset();
        queue.clear();
        round = '';
        visible = false;
    }

    function discard() {
        const notice = visible ? '[预览已失效，尚未写入]\n' : '';
        streamed.clear();
        reset();
        return notice;
    }

    function line(block: FileBlock, path: string, raw: string) {
        const safe = escapeTerminalText(raw);
        const ext = extname(path).toLowerCase();
        if (paint && Object.hasOwn(languages, ext) && safe.length <= 4096) {
            try {
                const result = paint(safe, languages[ext as keyof typeof languages], block.grammar);
                block.grammar = result.state;
                return result.text;
            } catch {
                // 语法高亮失败时仍展示转义后的原文。
            }
        }
        block.grammar = undefined;
        return safe;
    }

    function drain() {
        let output = '';
        for (const [index, block] of queue) {
            const status = preview.status(index);
            if (!status) {
                if (block.title) output += '[参数解析失败，停止预览]\n';
                queue.delete(index);
                continue;
            }
            const path = status.fileName ?? '';
            const done = status.contentEnded || status.complete;
            const cut = done ? block.pending.length : block.pending.lastIndexOf('\n') + 1;
            if (cut) {
                if (!block.title) {
                    block.title = escapeTerminalField(path) || '文件 #' + (index + 1);
                    output += '[生成中，尚未写入] ' + block.title + '\n';
                    visible = true;
                }
                const ready = block.pending.slice(0, cut);
                block.pending = block.pending.slice(cut);
                const lines = ready.split('\n');
                if (ready.endsWith('\n')) lines.pop();
                for (const raw of lines) output += '  │ ' + line(block, path, raw) + '\n';
            }
            if (!done) break;
            if (block.title && status.id) streamed.add(status.id);
            queue.delete(index);
        }
        return output;
    }

    function handle(event: AgentEvent): string {
        if (event.type === 'model_retry' || event.type === 'model_start') return discard();
        if (event.type === 'model_end') {
            if (queue.size) return discard();
            reset();
            return '';
        }
        if (event.type !== 'tool_call_delta') return '';

        const current = event.iteration + ':' + event.attempt;
        const notice = round && round !== current ? discard() : '';
        round = current;
        const { index } = event.delta;
        const text = preview.append(event);
        const status = preview.status(index);
        let block = queue.get(index);
        // 一包就拿到完整内容时，直接使用后续正式审批视图。
        if (!block && status && !status.contentEnded && !status.complete && (text || event.delta.argumentsDelta)) {
            block = { pending: '' };
            queue.set(index, block);
        }
        if (block) block.pending += text;
        return notice + drain();
    }

    return { handle, discard, isStreamed: (toolCallId: string) => streamed.has(toolCallId) };
}
