import { describe, it, expect } from 'vitest';
import type { ChatCompletionChunk } from 'openai/resources/chat/completions';
import { StreamAccumulator } from '../../src/core/stream-accumulator.js';

function chunk(
    delta: ChatCompletionChunk.Choice['delta'] = {},
    finishReason: ChatCompletionChunk.Choice['finish_reason'] = null,
): ChatCompletionChunk {
    return {
        id: 'completion-1',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'mock-model',
        choices: [{
            index: 0,
            delta,
            finish_reason: finishReason,
        }],
    };
}

describe('StreamAccumulator', () => {
    it('累计正文并返回本次增量', () => {
        const acc = new StreamAccumulator();

        expect(acc.append(chunk({ role: 'assistant' }))).toEqual({ contentDelta: '', toolCallDeltas: [] });
        expect(acc.append(chunk({ content: '你好' }))).toEqual({ contentDelta: '你好', toolCallDeltas: [] });
        expect(acc.append(chunk({ content: '，泽群' }))).toEqual({ contentDelta: '，泽群', toolCallDeltas: [] });

        acc.append(chunk({}, 'stop'));

        expect(acc.finalize()).toEqual({
            role: 'assistant',
            content: '你好，泽群',
            refusal: null,
        });
    });

    it('忽略空 choices，包括结束后的统计 Chunk', () => {
        const acc = new StreamAccumulator();

        expect(acc.append({
            ...chunk(),
            choices: [],
        })).toEqual({ contentDelta: '', toolCallDeltas: [] });

        acc.append(chunk({ content: 'hello' }, 'stop'));

        expect(acc.append({
            ...chunk(),
            choices: [],
        })).toEqual({ contentDelta: '', toolCallDeltas: [] });

        expect(acc.finalize().content).toBe('hello');
    });

    it('累计 refusal', () => {
        const acc = new StreamAccumulator();

        acc.append(chunk({ refusal: '抱歉，' }));
        acc.append(chunk({ refusal: '无法执行。' }, 'stop'));

        expect(acc.finalize()).toEqual({
            role: 'assistant',
            content: null,
            refusal: '抱歉，无法执行。',
        });
    });

    it('按 index 组装交错到达的工具调用', () => {
        const acc = new StreamAccumulator();

        acc.append(chunk({
            tool_calls: [{
                index: 1,
                id: 'call-2',
                type: 'function',
                function: {
                    name: 'read_file',
                    arguments: '{"path":',
                },
            }],
        }));

        acc.append(chunk({
            tool_calls: [{
                index: 0,
                id: 'call-1',
                type: 'function',
                function: {
                    name: 'search_code',
                    arguments: '{"query":',
                },
            }],
        }));

        acc.append(chunk({
            tool_calls: [
                { index: 0 },
                {
                    index: 1,
                    function: { arguments: '"src/index.ts"}' },
                },
                {
                    index: 0,
                    function: { arguments: '"index"}' },
                },
            ],
        }, 'tool_calls'));

        expect(acc.finalize()).toEqual({
            role: 'assistant',
            content: null,
            refusal: null,
            tool_calls: [
                {
                    id: 'call-1',
                    type: 'function',
                    function: {
                        name: 'search_code',
                        arguments: '{"query":"index"}',
                    },
                },
                {
                    id: 'call-2',
                    type: 'function',
                    function: {
                        name: 'read_file',
                        arguments: '{"path":"src/index.ts"}',
                    },
                },
            ],
        });
    });

    it('拒绝冲突的工具调用 ID', () => {
        const acc = new StreamAccumulator();

        acc.append(chunk({
            tool_calls: [{ index: 0, id: 'call-1' }],
        }));

        expect(() => acc.append(chunk({
            tool_calls: [{ index: 0, id: 'call-2' }],
        }))).toThrow('Conflicting tool call id');
    });

    it('拒绝冲突的工具名称', () => {
        const acc = new StreamAccumulator();

        acc.append(chunk({
            tool_calls: [{
                index: 0,
                function: { name: 'search_code' },
            }],
        }));

        expect(() => acc.append(chunk({
            tool_calls: [{
                index: 0,
                function: { name: 'read_file' },
            }],
        }))).toThrow('Conflicting tool call name');
    });

    it.each([-1, 0.5, Infinity])(
        '拒绝非法工具调用 index: %s',
        index => {
            const acc = new StreamAccumulator();

            expect(() => acc.append(chunk({
                tool_calls: [{ index }],
            }))).toThrow();
        },
    );

    it.each([null, 'length', 'content_filter'] as const)(
        '拒绝未正常结束的响应: %s',
        reason => {
            const acc = new StreamAccumulator();

            acc.append(chunk({ content: 'partial' }, reason));

            expect(() => acc.finalize()).toThrow();
        },
    );

    it('拒绝结束后继续追加正文', () => {
        const acc = new StreamAccumulator();

        acc.append(chunk({ content: 'hello' }, 'stop'));

        expect(() => acc.append(
            chunk({ content: 'world' })
        )).toThrow();
    });

    it('拒绝缺少工具调用 ID 的响应', () => {
        const acc = new StreamAccumulator();

        acc.append(chunk({
            tool_calls: [{
                index: 0,
                function: {
                    name: 'search_code',
                    arguments: '{}',
                },
            }],
        }, 'tool_calls'));

        expect(() => acc.finalize()).toThrow();
    });

    it('拒绝缺少工具名称的响应', () => {
        const acc = new StreamAccumulator();

        acc.append(chunk({
            tool_calls: [{
                index: 0,
                id: 'call-1',
                function: { arguments: '{}' },
            }],
        }, 'tool_calls'));

        expect(() => acc.finalize()).toThrow();
    });
});