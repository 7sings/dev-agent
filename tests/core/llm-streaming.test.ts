import { createFilePreviewRenderer } from '../../src/cli/file-preview-renderer.js';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '../../src/core/agent-events.js';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { ChatSession } from '../../src/core/session.js';
import { createBuiltinRegistry } from '../../src/tools/builtins.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatCompletionChunk } from 'openai/resources/chat/completions';
import { LLMClient } from '../../src/core/llm.js';

const { create } = vi.hoisted(() => ({
    create: vi.fn<
        (...args: unknown[]) =>
            Promise<AsyncIterable<ChatCompletionChunk>>
    >(),
}));

vi.mock('openai', async importOriginal => ({
    ...await importOriginal<typeof import('openai')>(),
    default: class {
        chat = {
            completions: { create },
        };
    },
}));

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

async function* createStream(
    ...chunks: ChatCompletionChunk[]
): AsyncGenerator<ChatCompletionChunk> {
    yield* chunks;
}

describe('LLMClient.streamComplete', () => {
    let llm: LLMClient;

    beforeEach(() => {
        create.mockReset();
        create.mockRejectedValue(new Error('Unexpected model request'));

        llm = new LLMClient({
            apiKey: 'test-key',
            baseURL: 'https://example.invalid/v1',
            model: 'mock-model',
        });
    });

    it('实时通知正文增量并返回完整消息', async () => {
        create.mockResolvedValueOnce(createStream(
            chunk({ role: 'assistant' }),
            chunk({ content: '你好' }),
            chunk({ content: '，泽群' }),
            chunk({}, 'stop'),
        ));

        const onTextDelta = vi.fn();

        const result = await llm.streamComplete({
            messages: [{ role: 'user', content: '你好' }],
            onTextDelta,
        });

        expect(onTextDelta.mock.calls).toEqual([
            ['你好'],
            ['，泽群'],
        ]);

        expect(result).toEqual({
            role: 'assistant',
            content: '你好，泽群',
            refusal: null,
        });
    });

    it('传递请求配置并正确组装工具调用', async () => {
        const controller = new AbortController();

        create.mockResolvedValueOnce(createStream(
            chunk({
                tool_calls: [{
                    index: 0,
                    id: 'call-1',
                    type: 'function',
                    function: {
                        name: 'search_code',
                        arguments: '{"query":',
                    },
                }],
            }),
            chunk({
                tool_calls: [{
                    index: 0,
                    function: {
                        arguments: '"index"}',
                    },
                }],
            }, 'tool_calls'),
        ));

        const messages = [
            { role: 'user' as const, content: '搜索代码' },
        ];

        const tools = [{
            type: 'function' as const,
            function: {
                name: 'search_code',
            },
        }];

        const onTextDelta = vi.fn();

        const result = await llm.streamComplete({
            messages,
            tools,
            toolChoice: 'auto',
            signal: controller.signal,
            maxRetries: 0,
            onTextDelta,
        });

        expect(create).toHaveBeenCalledWith({
            model: 'mock-model',
            messages,
            tools,
            tool_choice: 'auto',
            stream: true,
        }, {
            signal: controller.signal,
            maxRetries: 0,
        });

        expect(onTextDelta).not.toHaveBeenCalled();

        expect(result.tool_calls).toEqual([{
            id: 'call-1',
            type: 'function',
            function: {
                name: 'search_code',
                arguments: '{"query":"index"}',
            },
        }]);
    });

    it('请求前已取消时不调用 SDK', async () => {
        const controller = new AbortController();
        const reason = new Error('Cancelled');

        controller.abort(reason);

        await expect(llm.streamComplete({
            messages: [],
            signal: controller.signal,
        })).rejects.toBe(reason);

        expect(create).not.toHaveBeenCalled();
    });

    it('流消费期间取消时停止通知并拒绝返回消息', async () => {
        const controller = new AbortController();
        const reason = new Error('Cancelled');
        const onTextDelta = vi.fn();

        async function* stream() {
            yield chunk({ content: 'first' });

            controller.abort(reason);

            yield chunk({ content: 'second' }, 'stop');
        }

        create.mockResolvedValueOnce(stream());

        await expect(llm.streamComplete({
            messages: [],
            signal: controller.signal,
            onTextDelta,
        })).rejects.toBe(reason);

        expect(onTextDelta.mock.calls).toEqual([
            ['first'],
        ]);
    });

    it('流结束前取消时不返回最终消息', async () => {
        const controller = new AbortController();
        const reason = new Error('Cancelled');

        async function* stream() {
            yield chunk({ content: 'hello' }, 'stop');
            controller.abort(reason);
        }

        create.mockResolvedValueOnce(stream());

        await expect(llm.streamComplete({
            messages: [],
            signal: controller.signal,
        })).rejects.toBe(reason);
    });

    it('连接中断时传播异常，不返回部分消息', async () => {
        const reason = new Error('Connection interrupted');
        const onTextDelta = vi.fn();

        async function* stream() {
            yield chunk({ content: 'partial' });
            throw reason;
        }

        create.mockResolvedValueOnce(stream());

        await expect(llm.streamComplete({
            messages: [],
            onTextDelta,
        })).rejects.toBe(reason);

        expect(onTextDelta.mock.calls).toEqual([
            ['partial'],
        ]);

        expect(create).toHaveBeenCalledTimes(1);
    });

    it('流正常关闭但缺少结束标记时拒绝返回消息', async () => {
        create.mockResolvedValueOnce(createStream(
            chunk({ content: 'partial' }),
        ));

        await expect(llm.streamComplete({
            messages: [],
        })).rejects.toThrow('Stream did not complete normally');
    });
    it('最后一片到达前 CLI 监听器已收到交错参数，审批及历史仍等待完整消息', async () => {
        const root = await mkdtemp(join(tmpdir(), 'agent-stream-'));
        const { registry } = createBuiltinRegistry(root);
        const agent = new GraphAgentRuntime(llm, registry, undefined, root);
        const session = new ChatSession(llm, 'system', agent);
        const before = session.getHistory();
        const events: AgentEvent[] = [];
        const files = await createFilePreviewRenderer({ isTTY: false, columns: 80, getColorDepth: () => 1 });
        let output = '';
        let approvals = 0;
        const ids = ['a', 'b'];
        const first = ids.map(id => '{"fileName":"' + id + '.ts","content":"' + id + '\\n');

        async function* stream() {
            yield chunk({ tool_calls: ids.map((id, index) => ({
                index, id, type: 'function',
                function: { name: 'create_file', arguments: first[index] },
            })) });
            // 消费者请求下一片时，首片必须已经传到 Session 的 onEvent。
            expect(events).toEqual([
                { type: 'model_start', iteration: 1 },
                ...ids.map((id, index) => ({
                    type: 'tool_call_delta', iteration: 1, attempt: 1,
                    delta: { index, toolCallId: id, toolName: 'create_file', argumentsDelta: first[index] },
                })),
            ]);
            expect(output).toContain('a.ts\n  │ a\n');
            expect(output).not.toContain('b.ts');
            expect(approvals).toBe(0);
            expect(session.getHistory()).toEqual(before);
            expect(await readdir(root)).toEqual([]);
            yield chunk({ tool_calls: [
                { index: 1, function: { arguments: 'B"}' } },
                { index: 0, function: { arguments: 'A"}' } },
            ] }, 'tool_calls');
        }

        create.mockResolvedValueOnce(stream())
            .mockResolvedValueOnce(createStream(chunk({ content: 'done' }, 'stop')));
        try {
            const answer = await session.sendWithTools('task', {
                onEvent: event => {
                    events.push(event);
                    output += files.handle(event);
                },
                onApproval: async request => {
                    expect(output).toContain('  │ A\n[生成中，尚未写入] b.ts\n  │ b\n  │ B\n');
                    approvals++;
                    return {
                        taskId: request.taskId, requestId: request.requestId,
                        decisions: request.pendingApprovalList.map(({ toolCallId, fingerprint }) => ({
                            toolCallId, fingerprint, decision: 'rejected' as const,
                        })),
                    };
                },
            });
            expect(answer).toBe('done');
            expect(approvals).toBe(1);
            expect(events.filter(e => e.type === 'text_delta').map(e => e.delta)).toEqual(['done']);
            const deltas = events.filter(e => e.type === 'tool_call_delta').map(e => e.delta);
            expect(deltas.slice(2)).toStrictEqual([
                { index: 1, argumentsDelta: 'B"}' },
                { index: 0, argumentsDelta: 'A"}' },
            ]);
            const calls = session.getHistory().flatMap(m => m.role === 'assistant' ? m.tool_calls ?? [] : []);
            expect(calls.map(c => c.type === 'function' && c.function.arguments))
                .toEqual(first.map((prefix, i) => prefix + (i ? 'B' : 'A') + '"}'));
            expect(await readdir(root)).toEqual([]);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});
