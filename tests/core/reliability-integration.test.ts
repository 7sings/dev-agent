import type { ToolExecutionContext } from '../../src/tools/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError, APIConnectionError } from 'openai';
import { z } from 'zod';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import type { Message } from '../../src/types.js';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import { ChatSession } from '../../src/core/session.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { defineTool } from '../../src/tools/define-tool.js';
import { TimeoutError, abortableSleep } from '../../src/utils/reliability.js';

const final: ChatCompletionMessage = { role: 'assistant', content: 'ok', refusal: null };
const calls: ChatCompletionMessage = {
    role: 'assistant', content: null, refusal: null,
    tool_calls: ['one', 'two'].map(id => ({
        id, type: 'function', function: { name: 'demo', arguments: JSON.stringify({ value: id }) }
    })),
};
const single: ChatCompletionMessage = { ...calls, tool_calls: calls.tool_calls!.slice(0, 1) };
const messages: Message[] = [{ role: 'system', content: 'system' }, { role: 'user', content: 'test' }];
const pending = <T>() => new Promise<T>(() => {});
function setup() {
    const llm = new LLMClient({ apiKey: 'test-key', baseURL: 'https://example.com', model: 'test-model' });
    const complete = vi.spyOn(llm, 'complete').mockRejectedValue(new Error('Unexpected LLM call'));
    const registry = new ToolRegistry();
    const execute = vi.fn(async (args: { value: string }, _context?: ToolExecutionContext): Promise<unknown> => args.value);
    const tool = defineTool({ name: 'demo', permission: 'allow', description: 'test', parameters: z.strictObject({ value: z.string() }), execute });
    registry.register(tool);
    const agent = new GraphAgentRuntime(llm, registry);
    return { llm, complete, registry, execute, tool, agent, session: new ChatSession(llm, 'system', agent) };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Agent reliability', () => {
    it('retries a timed-out model request with a fresh internal signal and unchanged context', async () => {
        const { agent, complete } = setup();
        const c = new AbortController();
        complete.mockImplementationOnce(() => pending()).mockResolvedValueOnce(final);
        const p = agent.run(messages, { signal: c.signal, llmTimeoutMs: 20, llmMaxRetries: 1 });
        await vi.advanceTimersByTimeAsync(20);
        expect(complete).toHaveBeenCalledTimes(1);
        const first = complete.mock.calls[0]![0];
        expect(first.signal?.reason).toBeInstanceOf(TimeoutError);
        expect(c.signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(500);
        const result = await p;
        const second = complete.mock.calls[1]![0];
        expect(first.signal).not.toBe(c.signal);
        expect(second.signal).not.toBe(first.signal);
        expect(second.signal?.aborted).toBe(false);
        expect(first.maxRetries).toBe(0);
        expect(second.maxRetries).toBe(0);
        expect(second.messages).toBe(first.messages);
        expect(result.iterations).toBe(1);
        expect(result.messages).toEqual([...messages, final]);
        expect(vi.getTimerCount()).toBe(0);
    });
    it.each([408, 429, 500, 503, 599])('retries HTTP %s', async status => {
        const { agent, complete } = setup();
        complete.mockRejectedValueOnce(new APIError(status, undefined, 'transient', undefined)).mockResolvedValueOnce(final);
        const p = agent.run(messages);
        await vi.advanceTimersByTimeAsync(500);
        await expect(p).resolves.toMatchObject({ content: 'ok', iterations: 1 });
        expect(complete).toHaveBeenCalledTimes(2);
    });
    it.each([400, 401, 403, 404, 499, 600])('does not retry HTTP %s', async status => {
        const { agent, complete } = setup();
        const error = new APIError(status, undefined, 'permanent', undefined);
        complete.mockRejectedValueOnce(error);
        await expect(agent.run(messages)).rejects.toBe(error);
        expect(complete).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it('retries connection errors', async () => {
        const { agent, complete } = setup();
        complete.mockRejectedValueOnce(new APIConnectionError({ message: 'network' })).mockResolvedValueOnce(final);
        const p = agent.run(messages);
        await vi.advanceTimersByTimeAsync(500);
        await expect(p).resolves.toMatchObject({ content: 'ok' });
        expect(complete).toHaveBeenCalledTimes(2);
    });
    it('does not retry unknown errors or a request with zero retries', async () => {
        const { agent, complete } = setup();
        const error = new Error('unknown');
        complete.mockRejectedValueOnce(error);
        await expect(agent.run(messages)).rejects.toBe(error);
        const transient = new TimeoutError(10);
        complete.mockRejectedValueOnce(transient);
        await expect(agent.run(messages, { llmMaxRetries: 0 })).rejects.toBe(transient);
        expect(complete).toHaveBeenCalledTimes(2);
    });
    it('does not replay a completed tool when the next model request retries', async () => {
        const { agent, complete, execute } = setup();
        complete.mockResolvedValueOnce(single).mockRejectedValueOnce(new TimeoutError(20)).mockResolvedValueOnce(final);
        const p = agent.run(messages);
        await vi.advanceTimersByTimeAsync(500);
        const result = await p;
        expect(result.iterations).toBe(2);
        expect(result.toolCalls).toBe(1);
        expect(execute).toHaveBeenCalledOnce();
        expect(complete).toHaveBeenCalledTimes(3);
        expect(result.messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'assistant']);
    });
    it('reports tool timeout to the model without retrying the tool or cancelling its parent', async () => {
        const { agent, complete, execute } = setup();
        const c = new AbortController();
        complete.mockResolvedValueOnce(single).mockResolvedValueOnce(final);
        execute.mockImplementationOnce(() => pending());
        const p = agent.run(messages, { signal: c.signal, toolTimeoutMs: 20, llmTimeoutMs: 1000 });
        await vi.advanceTimersByTimeAsync(20);
        const result = await p;
        const inner = execute.mock.calls[0]![1]!.signal!;
        expect(inner.reason).toBeInstanceOf(TimeoutError);
        expect(inner).not.toBe(c.signal);
        expect(c.signal.aborted).toBe(false);
        expect(execute).toHaveBeenCalledOnce();
        expect(result.toolCalls).toBe(1);
        expect(result.messages[3]).toMatchObject({ role: 'tool', tool_call_id: 'one', content: JSON.stringify({ success: false, error: 'Task timed out after 20ms' }) });
        expect(complete).toHaveBeenCalledTimes(2);
    });
    it('cancels an active model request and preserves committed history', async () => {
        const { session, complete, execute } = setup();
        const c = new AbortController();
        const reason = new Error('cancel');
        const before = session.getHistory();
        complete.mockImplementationOnce(() => pending());
        const p = session.sendWithTools('test', { signal: c.signal });
        const check = expect(p).rejects.toBe(reason);
        await vi.advanceTimersByTimeAsync(0);
        c.abort(reason);
        await check;
        expect(complete.mock.calls[0]![0].signal?.reason).toBe(reason);
        expect(complete).toHaveBeenCalledOnce();
        expect(execute).not.toHaveBeenCalled();
        expect(session.getHistory()).toEqual(before);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('cancels during model backoff and preserves history', async () => {
        const { session, complete } = setup();
        const c = new AbortController();
        complete.mockRejectedValueOnce(new TimeoutError(10));
        const before = session.getHistory();
        const p = session.sendWithTools('test', { signal: c.signal });
        const check = expect(p).rejects.toBe('stop');
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(1);
        c.abort('stop');
        await check;
        expect(complete).toHaveBeenCalledOnce();
        expect(session.getHistory()).toEqual(before);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('cancels a running tool, skips later tools and does not commit history', async () => {
        const { session, complete, execute } = setup();
        const c = new AbortController();
        complete.mockResolvedValueOnce(calls);
        execute.mockImplementationOnce(async (_, s) => { await abortableSleep(100, s?.signal); return 'late'; });
        const before = session.getHistory();
        const p = session.sendWithTools('test', { signal: c.signal });
        const check = expect(p).rejects.toBe('stop');
        await vi.advanceTimersByTimeAsync(0);
        expect(execute).toHaveBeenCalledOnce();
        c.abort('stop');
        await check;
        expect(execute.mock.calls[0]![1]?.signal?.reason).toBe('stop');
        expect(execute).toHaveBeenCalledOnce();
        expect(complete).toHaveBeenCalledOnce();
        expect(session.getHistory()).toEqual(before);
        expect(vi.getTimerCount()).toBe(0);
        complete.mockResolvedValueOnce(final);
        await expect(session.sendWithTools('next', { signal: new AbortController().signal })).resolves.toBe('ok');
        expect(session.getHistory()).toHaveLength(3);
    });
    it('does not start a pre-cancelled Agent or session', async () => {
        const { agent, session, complete, execute } = setup();
        const c = new AbortController();
        c.abort('stop');
        await expect(agent.run(messages, { signal: c.signal })).rejects.toBe('stop');
        await expect(session.sendWithTools('test', { signal: c.signal })).rejects.toBe('stop');
        expect(complete).not.toHaveBeenCalled();
        expect(execute).not.toHaveBeenCalled();
    });
    it.each([{ llmTimeoutMs: 0 }, { llmMaxRetries: -1 }, { toolTimeoutMs: Infinity }])('rejects invalid configuration before model calls %j', async options => {
        const { agent, complete } = setup();
        await expect(agent.run(messages, options)).rejects.toThrow(/Invalid/);
        expect(complete).not.toHaveBeenCalled();
    });
    it('rejects an approval addressed to another tool before dispatch', async () => {
        const { registry, execute } = setup();
        await expect(registry.execute('demo', { value: 'test' }, {
            approval: { toolName: 'create_file', snapshot: { absolutePath: '/project/demo.ts' } },
        })).rejects.toThrow(/approval does not match/i);
        expect(execute).not.toHaveBeenCalled();
    });

    it('forwards the exact signal through registry and defineTool, rejecting pre-cancelled calls', async () => {
        const { registry, tool, execute } = setup();
        const c = new AbortController();
        const args = { value: 'test' };
        await expect(registry.execute('demo', args, { signal: c.signal })).resolves.toBe('test');
        expect(execute.mock.calls[0]![1]?.signal).toBe(c.signal);
        c.abort('stop');
        await expect(registry.execute('demo', args, { signal: c.signal })).rejects.toBe('stop');
        await expect(tool.execute(args, { signal: c.signal })).rejects.toBe('stop');
        expect(execute).toHaveBeenCalledOnce();
    });
});
