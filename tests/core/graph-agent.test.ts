import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { APIError } from 'openai';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { AgentRuntime } from '../../src/core/agent.js';
import { ChatSession } from '../../src/core/session.js';
import { LLMClient } from '../../src/core/llm.js';
import { ContextManager } from '../../src/core/context-manager.js';
import type { TokenEstimator } from '../../src/core/token-estimator.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { defineTool } from '../../src/tools/define-tool.js';
import type { Message } from '../../src/types.js';

import { FINALIZATION_PROMPT } from '../../src/core/agent-support.js';

const input: Message[] = [{ role: 'system', content: 'system' }, { role: 'user', content: 'task' }];
const answer = (content: string | null = 'ok'): ChatCompletionMessage => ({
    role: 'assistant', content, refusal: null,
});
const calls = (...values: string[]): ChatCompletionMessage => ({
    ...answer(null),
    tool_calls: values.map((value, i) => ({
        type: 'function', id: 'call_' + i,
        function: { name: 'echo', arguments: JSON.stringify({ value }) },
    })),
});
const estimator: TokenEstimator = {
    estimateText: () => 0,
    estimateMessage: () => 10,
    estimateMessages: messages => messages.length * 10,
    estimateTools: tools => tools.length * 10,
};

function setup(context?: ContextManager, legacy = false) {
    const llm = new LLMClient({ apiKey: 'test-key', baseURL: 'https://example.invalid', model: 'test' });
    const complete = vi.spyOn(llm, 'complete').mockRejectedValue(new Error('Unexpected model call'));
    const registry = new ToolRegistry();
    const execute = vi.fn(async (args: { value: string }, _signal?: AbortSignal): Promise<unknown> => args.value);
    registry.register(defineTool({
        name: 'echo', description: 'Echo a value',
        parameters: z.strictObject({ value: z.string() }), execute,
    }));
    const agent = legacy ? new AgentRuntime(llm, registry, context) : new GraphAgentRuntime(llm, registry, context);
    return { agent, llm, complete, registry, execute, session: new ChatSession(llm, 'system', agent, context) };
}

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('GraphAgentRuntime public contract', () => {
    it('returns a direct answer without mutating input', async () => {
        const { agent, complete, registry } = setup();
        const messages = structuredClone(input);
        complete.mockResolvedValueOnce(answer());
        await expect(agent.run(messages)).resolves.toEqual({
            content: 'ok', messages: [...input, answer()], iterations: 1, toolCalls: 0,
        });
        expect(messages).toEqual(input);
        expect(complete).toHaveBeenCalledTimes(1);
        expect(complete.mock.calls[0]?.[0]).toMatchObject({
            messages: input, tools: registry.getSchemas(), toolChoice: 'auto', maxRetries: 0,
        });
    });

    it('matches legacy output, tool order and request history across multiple rounds', async () => {
        const run = async (legacy: boolean) => {
            const { agent, complete, execute } = setup(undefined, legacy);
            // Capture at invocation time: legacy appends to the same messages array.
            const responses = [calls('a', 'b'), calls('c'), answer()];
            const requests: Omit<Parameters<LLMClient['complete']>[0], 'signal'>[] = [];
            complete.mockImplementation(async ({ signal: _signal, ...request }) => {
                const response = responses[requests.length];
                requests.push(structuredClone(request));
                if (!response) throw new Error('Unexpected model call');
                return response;
            });
            const result = await agent.run(structuredClone(input));
            // Independent assertion: neither implementation may see future messages.
            expect(requests.map(request => request.messages.length)).toEqual([2, 5, 7]);
            return {
                result,
                requests,
                values: execute.mock.calls.map(([args]) => args.value),
            };
        };
        const graph = await run(false);
        expect(graph).toEqual(await run(true));
        expect(graph.result).toMatchObject({ iterations: 3, toolCalls: 3 });
        expect(graph.values).toEqual(['a', 'b', 'c']);
        expect(graph.result.messages.filter(m => m.role === 'tool').map(m => m.tool_call_id))
            .toEqual(['call_0', 'call_1', 'call_0']);
    });

    it('reports a tool failure and continues the batch', async () => {
        const { agent, complete, execute } = setup();
        execute.mockRejectedValueOnce(new Error('broken'));
        complete.mockResolvedValueOnce(calls('a', 'b')).mockResolvedValueOnce(answer());
        const result = await agent.run(input);
        const observations = result.messages.filter(m => m.role === 'tool');
        expect(observations).toEqual([
            { role: 'tool', tool_call_id: 'call_0', content: JSON.stringify({ success: false, error: 'broken' }) },
            { role: 'tool', tool_call_id: 'call_1', content: JSON.stringify({ success: true, data: 'b' }) },
        ]);
        expect(result.toolCalls).toBe(2);
        expect(execute).toHaveBeenCalledTimes(2);
    });

    it('executes the final tool batch before rejecting budget exhaustion', async () => {
        const { agent, complete, execute } = setup();
        complete.mockResolvedValueOnce(calls('a')).mockResolvedValueOnce(calls('b'));
        await expect(agent.run(input, { maxIterations: 2 })).rejects.toThrow('Max iterations reached: 2');
        expect(complete).toHaveBeenCalledTimes(2);
        expect(execute.mock.calls.map(([args]) => args.value)).toEqual(['a', 'b']);
    });

    it('honors a larger business budget rather than the framework default', async () => {
        const { agent, complete, execute } = setup();
        complete.mockResolvedValue(calls('a'));
        await expect(agent.run(input, { maxIterations: 20 })).rejects.toThrow('Max iterations reached: 20');
        expect(complete).toHaveBeenCalledTimes(20);
        expect(execute).toHaveBeenCalledTimes(20);
    });

    it('allows an answer on the last iteration', async () => {
        const { agent, complete } = setup();
        complete.mockResolvedValueOnce(calls('a')).mockResolvedValueOnce(answer());
        await expect(agent.run(input, { maxIterations: 2 })).resolves.toMatchObject({ content: 'ok', iterations: 2, toolCalls: 1 });
    });

    it.each(['', null])('rejects an empty final answer (%s)', async content => {
        const { agent, complete } = setup();
        complete.mockResolvedValueOnce(answer(content));
        await expect(agent.run(input)).rejects.toThrow('No content in assistant message');
    });

    it('rejects an unsafe graph recursion limit before model calls', async () => {
        const { agent, complete } = setup();
        await expect(agent.run(input, { maxIterations: Number.MAX_SAFE_INTEGER })).rejects.toThrow('Invalid recursionLimit');
        expect(complete).not.toHaveBeenCalled();
    });

    it('isolates concurrent invocations and their iteration budgets', async () => {
        const { agent, complete } = setup();
        let release!: () => void;
        let enter!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const entered = new Promise<void>(resolve => { enter = resolve; });
        complete.mockImplementation(async ({ messages }) => {
            if (messages.at(-1)?.content === 'A') {
                enter();
                await gate;
                return calls('a');
            }
            return answer('B');
        });
        const taskA = agent.run([{ role: 'user', content: 'A' }], { maxIterations: 1 });
        const rejected = expect(taskA).rejects.toThrow('Max iterations reached: 1');
        try {
            await Promise.race([entered, rejected.then(() => { throw new Error('A ended before model entry'); })]);
            const b = await agent.run([{ role: 'user', content: 'B' }], { maxIterations: 3 });
            expect(b).toEqual({ content: 'B', iterations: 1, toolCalls: 0, messages: [{ role: 'user', content: 'B' }, answer('B')] });
        } finally {
            release();
            await rejected;
        }
    });
});

describe('GraphAgentRuntime reliability and session integration', () => {
    it('retries the next model request without replaying completed tools', async () => {
        vi.useFakeTimers();
        const { agent, complete, execute } = setup();
        complete.mockResolvedValueOnce(calls('a'))
            .mockRejectedValueOnce(new APIError(429, undefined, 'rate limit', undefined))
            .mockResolvedValueOnce(answer());
        const pending = agent.run(input, { maxIterations: 2, llmMaxRetries: 1 });
        const checked = expect(pending).resolves.toMatchObject({ content: 'ok', iterations: 2, toolCalls: 1 });
        await vi.advanceTimersByTimeAsync(500);
        await checked;
        expect(execute).toHaveBeenCalledTimes(1);
        expect(complete).toHaveBeenCalledTimes(3);
        expect(complete.mock.calls[1]?.[0].messages).toEqual(complete.mock.calls[2]?.[0].messages);
        expect(complete.mock.calls[1]?.[0].signal).not.toBe(complete.mock.calls[2]?.[0].signal);
    });

    it('converts a local tool timeout to an observation and continues without tool retry', async () => {
        vi.useFakeTimers();
        const { agent, complete, execute } = setup();
        let timedOut = false;
        execute.mockImplementationOnce((_args, signal) => new Promise((_, reject) => {
            if (!signal) { reject(new Error('Missing signal')); return; }
            signal.addEventListener('abort', () => { timedOut = true; reject(signal.reason); }, { once: true });
        }));
        complete.mockResolvedValueOnce(calls('slow', 'fast')).mockResolvedValueOnce(answer());
        const controller = new AbortController();
        const pending = agent.run(input, { toolTimeoutMs: 30, signal: controller.signal });
        const checked = expect(pending).resolves.toMatchObject({ iterations: 2, toolCalls: 2 });
        await vi.advanceTimersByTimeAsync(30);
        await checked;
        const result = await pending;
        const toolMessages = result.messages.filter(m => m.role === 'tool');
        expect(toolMessages[0]?.content).toMatch(/timeout|timed out/i);
        expect(toolMessages[1]?.content).toBe(JSON.stringify({ success: true, data: 'fast' }));
        expect(timedOut).toBe(true);
        expect(controller.signal.aborted).toBe(false);
        expect(execute).toHaveBeenCalledTimes(2);
    });

    it('preserves the original model cancellation reason and committed history', async () => {
        const { session, complete } = setup();
        complete.mockResolvedValueOnce(answer('first'));
        await session.sendWithTools('first');
        const before = session.getHistory();
        const controller = new AbortController();
        const reason = new Error('cancel model');
        let observed = false;
        complete.mockImplementationOnce(({ signal }) => new Promise((_, reject) => {
            if (!signal) { reject(new Error('Missing signal')); return; }
            signal.addEventListener('abort', () => { observed = true; reject(signal.reason); }, { once: true });
            controller.abort(reason);
        }));
        await expect(session.sendWithTools('cancel', { signal: controller.signal })).rejects.toBe(reason);
        expect(observed).toBe(true);
        expect(session.getHistory()).toEqual(before);
    });

    it('preserves tool cancellation reason, stops the batch and does not commit history', async () => {
        const { session, complete, execute } = setup();
        const before = session.getHistory();
        const controller = new AbortController();
        const reason = new Error('cancel tool');
        let observed = false;
        execute.mockImplementationOnce((_args, signal) => new Promise((_, reject) => {
            if (!signal) { reject(new Error('Missing signal')); return; }
            signal.addEventListener('abort', () => { observed = true; reject(signal.reason); }, { once: true });
            controller.abort(reason);
        }));
        complete.mockResolvedValueOnce(calls('a', 'b'));
        await expect(session.sendWithTools('cancel', { signal: controller.signal })).rejects.toBe(reason);
        expect(observed).toBe(true);
        expect(execute).toHaveBeenCalledTimes(1);
        expect(complete).toHaveBeenCalledTimes(1);
        expect(session.getHistory()).toEqual(before);
    });

    it('recalculates context each iteration while preserving the full committed history', async () => {
        const context = new ContextManager(estimator, { contextWindow: 60, reservedOutputTokens: 0 });
        const { session, complete } = setup(context);
        complete.mockResolvedValueOnce(answer('old')).mockResolvedValueOnce(calls('a')).mockResolvedValueOnce(answer());
        await session.sendWithTools('old');
        await session.sendWithTools('new');
        expect(complete.mock.calls[2]?.[0].messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
        expect(session.getHistory().map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant', 'tool', 'assistant']);
    });

    it('rejects a growing protected current turn before another model request, then accepts a new task', async () => {
        const context = new ContextManager(estimator, { contextWindow: 40, reservedOutputTokens: 0 });
        const { session, complete, execute } = setup(context);
        complete.mockResolvedValueOnce(answer('old'));
        await session.sendWithTools('old');
        const before = session.getHistory();
        complete.mockResolvedValueOnce(calls('a'));
        await expect(session.sendWithTools('review')).rejects.toThrow('Model context is not enough');
        expect(complete).toHaveBeenCalledTimes(2);
        expect(execute).toHaveBeenCalledTimes(1);
        expect(session.getHistory()).toEqual(before);
        complete.mockResolvedValueOnce(answer('recovered'));
        await expect(session.sendWithTools('next')).resolves.toBe('recovered');
        expect(session.getHistory()).toHaveLength(before.length + 2);
    });
});
describe('reserved final iteration parity', () => {
    it.each([false, true])(
        '两个 Runtime 的收尾行为一致，启用 ContextManager=%s',
        async useContext => {
            const run = async (legacy: boolean) => {
                const context = useContext
                    ? new ContextManager(estimator, {
                        contextWindow: 10000,
                        reservedOutputTokens: 1000,
                    })
                    : undefined;

                const {
                    agent,
                    complete,
                    execute,
                    registry,
                } = setup(context, legacy);

                const responses = [
                    calls('a'),
                    answer('任务完成'),
                ];

                const requests: Omit<
                    Parameters<LLMClient['complete']>[0],
                    'signal'
                >[] = [];

                complete.mockImplementation(
                    async ({ signal: _signal, ...request }) => {
                        const response = responses[requests.length];

                        requests.push(structuredClone(request));

                        if (!response) {
                            throw new Error('Unexpected model call');
                        }

                        return response;
                    },
                );

                const result = await agent.run(
                    structuredClone(input),
                    {
                        maxIterations: 2,
                        reserveFinalIteration: true,
                    },
                );

                expect(requests).toHaveLength(2);

                // 第一轮正常暴露工具
                expect(requests[0]?.tools)
                    .toEqual(registry.getSchemas());

                expect(requests[0]?.toolChoice).toBe('auto');

                // 最后一轮不暴露工具
                expect(requests[1]?.tools).toBeUndefined();
                expect(requests[1]?.toolChoice).toBeUndefined();

                expect(requests[1]?.messages[0]).toEqual({
                    role: 'system',
                    content: FINALIZATION_PROMPT,
                });

                // 最后一轮仍能看到之前的工具结果
                expect(requests[1]?.messages).toContainEqual({
                    role: 'tool',
                    tool_call_id: 'call_0',
                    content: JSON.stringify({
                        success: true,
                        data: 'a',
                    }),
                });

                // 最终历史不得包含临时收尾提示
                expect(result.messages).not.toContainEqual({
                    role: 'system',
                    content: FINALIZATION_PROMPT,
                });

                expect(result).toMatchObject({
                    content: '任务完成',
                    iterations: 2,
                    toolCalls: 1,
                });

                expect(execute).toHaveBeenCalledTimes(1);

                return { result, requests };
            };

            const graph = await run(false);
            const legacy = await run(true);

            expect(graph).toEqual(legacy);
        },
    );

    it.each([false, true])(
        '拒绝最终轮次的异常工具调用，legacy=%s',
        async legacy => {
            const { agent, complete, execute } =
                setup(undefined, legacy);

            complete.mockResolvedValue(calls('unexpected'));

            await expect(agent.run(input, {
                maxIterations: 1,
                reserveFinalIteration: true,
            })).rejects.toThrow(
                'Tool calls are not allowed in final iteration',
            );

            expect(complete).toHaveBeenCalledTimes(1);
            expect(execute).not.toHaveBeenCalled();
        },
    );

    it('Graph 可以在预留轮次之前提前结束', async () => {
        const { agent, complete, execute } = setup();

        complete.mockResolvedValueOnce(answer());

        const result = await agent.run(input, {
            maxIterations: 10,
            reserveFinalIteration: true,
        });

        expect(result.iterations).toBe(1);
        expect(result.toolCalls).toBe(0);
        expect(execute).not.toHaveBeenCalled();
        expect(complete).toHaveBeenCalledTimes(1);

        expect(complete.mock.calls[0]?.[0].toolChoice)
            .toBe('auto');
    });
});