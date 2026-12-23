import { describe, it, expect, vi } from 'vitest';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { ChatSession } from '../../src/core/session.js';
import { ContextManager } from '../../src/core/context-manager.js';
import type { TokenEstimator } from '../../src/core/token-estimator.js';
import { LLMClient } from '../../src/core/llm.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { getCurrentTimeTool } from '../../src/tools/get-current-time.js';
import type { Message } from '../../src/types.js';

const S: Message = { role: 'system', content: 'system' };
const U1: Message = { role: 'user', content: 'old question' };
const A1: Message = { role: 'assistant', content: 'old answer' };
const U2: Message = { role: 'user', content: 'current task' };
const AC: ChatCompletionMessage = {
    role: 'assistant', content: null, refusal: null,
    tool_calls: [{
        id: 'call_1', type: 'function',
        function: { name: 'get_current_time', arguments: '{"timezone":"Asia/Shanghai"}' },
    }],
};
const T: Message = {
    role: 'tool', tool_call_id: 'call_1',
    content: JSON.stringify({ success: true, data: '12:00' }),
};
const FINAL: ChatCompletionMessage = { role: 'assistant', content: 'done', refusal: null };

// Each message costs 10, each schema costs 10. No real API call is allowed.
function setup(budget: number) {
    const llm = new LLMClient({ apiKey: 'test-key', baseURL: 'https://example.com', model: 'test-model' });
    const registry = new ToolRegistry();
    registry.register(getCurrentTimeTool);
    const estimator: TokenEstimator = {
        estimateText: () => 0,
        estimateMessage: () => 10,
        estimateMessages: messages => messages.length * 10,
        estimateTools: tools => tools.length * 10,
    };
    const context = new ContextManager(estimator, { contextWindow: budget, reservedOutputTokens: 0 });
    const agent = new GraphAgentRuntime(llm, registry, context);
    const session = new ChatSession(llm, 'system', agent, context);
    const complete = vi.spyOn(llm, 'complete').mockRejectedValue(new Error('Unexpected LLM call'));
    const chat = vi.spyOn(llm, 'chat').mockRejectedValue(new Error('Unexpected chat call'));
    const stream = vi.spyOn(llm, 'streamChat').mockImplementation(async function* () {
        throw new Error('Unexpected stream call');
    });
    const execute = vi.spyOn(registry, 'execute').mockRejectedValue(new Error('Unexpected tool call'));
    return { llm, registry, context, agent, session, complete, chat, stream, execute };
}

async function collect(generator: AsyncGenerator<string>): Promise<string[]> {
    const chunks: string[] = [];
    for await (const chunk of generator) chunks.push(chunk);
    return chunks;
}

describe('GraphAgentRuntime context integration', () => {
    it('recalculates each iteration and preserves full history after trimming', async () => {
        const { agent, context, registry, complete, execute } = setup(60);
        const input = [S, U1, A1, U2];
        const before = structuredClone(input);
        const snapshots: Message[][] = [];
        const responses = [AC, FINAL];
        const prepare = vi.spyOn(context, 'prepare');
        complete.mockImplementation(async options => {
            snapshots.push(structuredClone(options.messages));
            const response = responses.shift();
            if (!response) throw new Error('Unexpected LLM call');
            return response;
        });
        execute.mockResolvedValueOnce('12:00');

        const result = await agent.run(input);

        expect(snapshots).toEqual([[S, U1, A1, U2], [S, U2, AC, T]]);
        expect(prepare).toHaveBeenCalledTimes(2);
        expect(prepare.mock.results.map(result => result.value.removedTurns)).toEqual([0, 1]);
        for (const [, tools] of prepare.mock.calls) expect(tools).toEqual(registry.getSchemas());
        expect(result).toEqual({
            content: 'done', iterations: 2, toolCalls: 1,
            messages: [S, U1, A1, U2, AC, T, FINAL],
        });
        expect(input).toEqual(before);
        expect(execute).toHaveBeenCalledTimes(1);
    });

    it('does not call the model when initial protected context exceeds budget', async () => {
        const { agent, complete, execute } = setup(29);
        await expect(agent.run([S, U2])).rejects.toThrow('Model context is not enough');
        expect(complete).not.toHaveBeenCalled();
        expect(execute).not.toHaveBeenCalled();
    });

    it('blocks the next request when a tool result exhausts the protected budget', async () => {
        const { agent, complete, execute } = setup(40);
        const input = [S, U2];
        const before = structuredClone(input);
        complete.mockResolvedValueOnce(AC);
        execute.mockResolvedValueOnce('12:00');
        await expect(agent.run(input)).rejects.toThrow('Model context is not enough');
        expect(complete).toHaveBeenCalledTimes(1);
        expect(execute).toHaveBeenCalledTimes(1);
        expect(input).toEqual(before);
    });
});

describe('ChatSession context integration', () => {
    it('trims ordinary requests but commits full history', async () => {
        const { session, chat } = setup(30);
        chat.mockResolvedValueOnce('old answer').mockResolvedValueOnce('done');
        await session.send('old question');
        expect(await session.send('current task')).toBe('done');
        expect(chat).toHaveBeenNthCalledWith(2, [S, U2]);
        expect(session.getHistory()).toEqual([S, U1, A1, U2, { role: 'assistant', content: 'done' }]);
    });

    it('trims streaming requests and commits only after completion', async () => {
        const { session, chat, stream } = setup(30);
        chat.mockResolvedValueOnce('old answer');
        await session.send('old question');
        const before = session.getHistory();
        stream.mockImplementationOnce(async function* () { yield 'do'; yield 'ne'; });
        const iterator = session.streamSend('current task');
        expect(stream).not.toHaveBeenCalled();
        expect(await iterator.next()).toEqual({ value: 'do', done: false });
        expect(session.getHistory()).toEqual(before);
        expect(await collect(iterator)).toEqual(['ne']);
        expect(stream).toHaveBeenCalledWith([S, U2]);
        expect(session.getHistory()).toEqual([...before, U2, { role: 'assistant', content: 'done' }]);
    });

    it('does not commit history when streaming is stopped early', async () => {
        const { session, stream } = setup(30);
        const before = session.getHistory();
        stream.mockImplementationOnce(async function* () { yield 'partial'; yield 'rest'; });
        for await (const chunk of session.streamSend('current task')) {
            expect(chunk).toBe('partial');
            break;
        }
        expect(session.getHistory()).toEqual(before);
    });

    it('does not commit history when streaming fails after a chunk', async () => {
        const { session, stream } = setup(30);
        const before = session.getHistory();
        stream.mockImplementationOnce(async function* () { yield 'partial'; throw new Error('Network error'); });
        await expect(collect(session.streamSend('current task'))).rejects.toThrow('Network error');
        expect(session.getHistory()).toEqual(before);
    });

    it('does not commit history when ordinary chat fails', async () => {
        const { session, chat } = setup(30);
        const before = session.getHistory();
        chat.mockRejectedValueOnce(new Error('Network error'));
        await expect(session.send('current task')).rejects.toThrow('Network error');
        expect(session.getHistory()).toEqual(before);
    });

    it('blocks an ordinary request on budget overflow', async () => {
        const { session, chat } = setup(19);
        const before = session.getHistory();
        await expect(session.send('current task')).rejects.toThrow('Model context is not enough');
        expect(chat).not.toHaveBeenCalled();
        expect(session.getHistory()).toEqual(before);
    });

    it('blocks a streaming request on first consumption when budget is exceeded', async () => {
        const { session, stream } = setup(19);
        const before = session.getHistory();
        const iterator = session.streamSend('current task');
        expect(stream).not.toHaveBeenCalled();
        await expect(iterator.next()).rejects.toThrow('Model context is not enough');
        expect(stream).not.toHaveBeenCalled();
        expect(session.getHistory()).toEqual(before);
    });

    it('delegates tool context preparation without duplicate trimming', async () => {
        const { session, context, chat, complete } = setup(40);
        chat.mockResolvedValueOnce('old answer');
        await session.send('old question');
        const prepare = vi.spyOn(context, 'prepare');
        complete.mockResolvedValueOnce(FINAL);
        expect(await session.sendWithTools('current task')).toBe('done');
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(complete).toHaveBeenCalledWith(expect.objectContaining({ messages: [S, U2] }));
        expect(session.getHistory()).toEqual([S, U1, A1, U2, FINAL]);
    });

    it('preserves committed session history if a tool loop exceeds budget', async () => {
        const { session, chat, complete, execute } = setup(40);
        chat.mockResolvedValueOnce('old answer');
        await session.send('old question');
        const before = session.getHistory();
        complete.mockResolvedValueOnce(AC);
        execute.mockResolvedValueOnce('12:00');
        await expect(session.sendWithTools('current task')).rejects.toThrow('Model context is not enough');
        expect(complete).toHaveBeenCalledTimes(1);
        expect(execute).toHaveBeenCalledTimes(1);
        expect(session.getHistory()).toEqual(before);
    });

    it('keeps ordinary and streaming calls compatible without a manager', async () => {
        const { llm, registry, chat, stream } = setup(30);
        const session = new ChatSession(llm, 'system', new GraphAgentRuntime(llm, registry));
        chat.mockResolvedValueOnce('old answer');
        await session.send('old question');
        stream.mockImplementationOnce(async function* () { yield 'done'; });
        expect(await collect(session.streamSend('current task'))).toEqual(['done']);
        expect(stream).toHaveBeenCalledWith([S, U1, A1, U2]);
        expect(session.getHistory()).toEqual([S, U1, A1, U2, { role: 'assistant', content: 'done' }]);
    });
});
