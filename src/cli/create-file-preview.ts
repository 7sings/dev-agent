import { jsonParser, type ParserOptions, type TokenSource } from 'stream-json/core/parser.js';
import type { AgentEvent } from '../core/agent-events.js';

// stream-json 3.7.0 导出了同步分词器，但声明中只列出了异步包装器。
declare module 'stream-json/core/parser.js' {
    function jsonParser(options?: ParserOptions): TokenSource;
}

type ToolEvent = Extract<AgentEvent, { type: 'tool_call_delta' }>;

class ContentReader {
    private readonly parse = jsonParser({ streamKeys: false, packStrings: false });
    private depth = 0;
    private key = '';
    private path = '';
    fileName?: string;
    contentEnded = false;
    complete = false;
    private reading = false;
    private seen = false;
    private carry = '';

    read(fragment: string): string {
        const tokens = this.parse(fragment);
        if (typeof tokens === 'symbol') return '';

        let result = this.carry;
        for (const token of tokens.values) {
            if (token.name === 'startObject' || token.name === 'startArray') {
                this.depth++;
                this.key = '';
            } else if (token.name === 'endObject' || token.name === 'endArray') {
                this.depth--;
                this.complete = this.depth === 0;
            } else if (this.depth === 1) {
                switch (token.name) {
                    case 'keyValue':
                        this.key = token.value;
                        if (this.key === 'content' && this.seen) throw new Error('Duplicate content');
                        if (this.key === 'content') this.seen = true;
                        break;
                    case 'startString':
                        this.reading = this.key === 'content';
                        this.path = '';
                        break;
                    case 'stringChunk':
                        if (this.reading) result += token.value;
                        if (this.key === 'fileName') this.path += token.value;
                        break;
                    case 'endString':
                        if (this.key === 'fileName') this.fileName = this.path;
                        if (this.reading) this.contentEnded = true;
                        this.reading = false;
                        break;
                }
            }
        }
        // 避免将一个 emoji 的两个 UTF-16 代理项分开写到终端。
        this.carry = this.reading && /[\uD800-\uDBFF]$/.test(result) ? result.slice(-1) : '';
        return result.slice(0, result.length - this.carry.length);
    }
}

interface Call {
    name?: string;
    id?: string;
    pending: string;
    reader?: ContentReader;
}

/** 每次 sendWithTools 使用一个实例。仅返回新增的预览文本，不参与参数校验。 */
export class CreateFilePreview {
    private readonly calls = new Map<number, Call | null>();
    private round = '';

    reset(): void {
        this.calls.clear();
        this.round = '';
    }

    status(index: number) {
        const call = this.calls.get(index);
        const reader = call?.reader;
        if (!reader) return;
        const { fileName, contentEnded, complete } = reader;
        return { id: call.id, fileName, contentEnded, complete };
    }

    append({ iteration, attempt, delta }: ToolEvent): string {
        const round = iteration + ':' + attempt;
        if (this.round !== round) {
            this.reset();
            this.round = round;
        }
        const { index, toolName, toolCallId, argumentsDelta } = delta;
        const existing = this.calls.get(index);
        if (existing === null) return '';
        const call: Call = existing ?? { pending: '' };
        this.calls.set(index, call);
        call.name ??= toolName;
        call.id ??= toolCallId;
        if (call.name !== undefined && call.name !== 'create_file') {
            this.calls.set(index, null);
            return '';
        }
        if (!call.name || !call.id) {
            call.pending += argumentsDelta;
            return '';
        }

        try {
            call.reader ??= new ContentReader();
            const input = call.pending + argumentsDelta;
            call.pending = '';
            return input ? call.reader.read(input) : '';
        } catch {
            // 预览失败只停用这一次调用。完整参数仍交由原审批链路处理。
            this.calls.set(index, null);
            return '';
        }
    }
}
