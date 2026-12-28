import {
    describe,
    it,
    expect,
    vi,
    beforeEach,
} from 'vitest';

import { ChatSession } from '../../src/core/session.js';
import { LLMClient } from '../../src/core/llm.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { getCurrentTimeTool } from '../../src/tools/get-current-time.js';

import type {
    ChatCompletionMessage,
} from 'openai/resources/chat/completions';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';

const toolCallMessage: ChatCompletionMessage = {
    role: 'assistant',
    content: null,
    refusal: null,
    tool_calls: [
        {
            id: 'call_001',
            type: 'function',
            function: {
                name: 'get_current_time',
                arguments: JSON.stringify({
                    timezone: 'Asia/Shanghai',
                }),
            },
        },
    ],
};

const textMessage: ChatCompletionMessage = {
    role: 'assistant',
    content: '你好，有什么可以帮助你？',
    refusal: null,
};

const finalMessage: ChatCompletionMessage = {
    role: 'assistant',
    content: '深圳现在是下午五点。',
    refusal: null,
};

describe('ChatSession.sendWithTools', () => {
    let llm: LLMClient;
    let registry: ToolRegistry;
    let session: ChatSession;

    beforeEach(() => {
        llm = new LLMClient({
            apiKey: 'test-key',
            baseURL: 'https://example.com',
            model: 'test-model',
        });

        registry = new ToolRegistry();
        registry.register(getCurrentTimeTool);
        const agent = new GraphAgentRuntime(llm, registry);

        session = new ChatSession(
            llm,
            'You are an assistant',
            agent,
        );
    });

    it('should handle normal text response', async () => {
        const complete = vi
            .spyOn(llm, 'complete')
            .mockResolvedValueOnce(textMessage);

        const result = await session.sendWithTools('你好');

        expect(result).toBe(textMessage.content);
        expect(complete).toHaveBeenCalledTimes(1);
        expect(session.getHistory()).toHaveLength(3);
    });

    it('should execute tool and return final response', async () => {
        const complete = vi
            .spyOn(llm, 'complete')
            .mockResolvedValueOnce(toolCallMessage)
            .mockResolvedValueOnce(finalMessage);

        const execute = vi
            .spyOn(registry, 'execute')
            .mockResolvedValueOnce('17:00:00');
        const result = await session.sendWithTools(
            '深圳现在几点？'
        );

        expect(result).toBe(finalMessage.content);

        expect(complete).toHaveBeenCalledTimes(2);

        expect(execute).toHaveBeenCalledWith(
            'get_current_time',
            { timezone: 'Asia/Shanghai' },
            expect.objectContaining({ signal: expect.any(AbortSignal) })
        );

        const history = session.getHistory();

        expect(history.map(msg => msg.role)).toEqual([
            'system',
            'user',
            'assistant',
            'tool',
            'assistant',
        ]);

        expect(history[3]).toMatchObject({
            role: 'tool',
            tool_call_id: 'call_001',
            content: JSON.stringify({
                success: true,
                data: '17:00:00',
            }),
        });
    });

    it('should commit history after handling a tool error', async () => {
        const toolCallMessage: ChatCompletionMessage = {
            role: 'assistant',
            content: null,
            refusal: null,
            tool_calls: [
                {
                    id: 'call_001',
                    type: 'function',
                    function: {
                        name: 'get_current_time',
                        arguments: JSON.stringify({
                            timezone: 'Asia/Shanghai',
                        }),
                    },
                },
            ],
        };

        const finalMessage: ChatCompletionMessage = {
            role: 'assistant',
            content: '暂时无法查询时间',
            refusal: null,
        };

        const complete = vi.spyOn(llm, 'complete')
            .mockRejectedValue(new Error('Unexpected LLM call'))
            .mockResolvedValueOnce(toolCallMessage)
            .mockResolvedValueOnce(finalMessage);

        const execute = vi.spyOn(registry, 'execute')
            .mockRejectedValueOnce(
                new Error('Tool execution failed')
            );

        const before = session.getHistory();

        const result = await session.sendWithTools(
            '深圳现在几点？'
        );

        expect(result).toBe('暂时无法查询时间');

        expect(complete).toHaveBeenCalledTimes(2);
        expect(execute).toHaveBeenCalledTimes(1);

        expect(session.getHistory()).toEqual([
            ...before,
            {
                role: 'user',
                content: '深圳现在几点？',
            },
            toolCallMessage,
            {
                role: 'tool',
                tool_call_id: 'call_001',
                content: JSON.stringify({
                    success: false,
                    error: 'Tool execution failed',
                }),
            },
            finalMessage,
        ]);
    });

    it('should preserve history when second LLM request fails', async () => {
        vi.spyOn(llm, 'complete')
            .mockResolvedValueOnce(toolCallMessage)
            .mockRejectedValueOnce(
                new Error('Network error')
            );

        vi.spyOn(registry, 'execute')
            .mockResolvedValueOnce('17:00:00');

        const before = session.getHistory();

        await expect(
            session.sendWithTools('深圳现在几点？')
        ).rejects.toThrow('Network error');

        expect(session.getHistory()).toEqual(before);
    });
});


describe('ChatSession.setSystemPrompt', () => {
    let llm: LLMClient;
    let agent: GraphAgentRuntime;
    let session: ChatSession;

    const originalPrompt = 'Original system prompt';
    const updatedPrompt = 'Updated system prompt';

    beforeEach(() => {
        llm = new LLMClient({
            apiKey: 'test-key',
            baseURL: 'https://example.com',
            model: 'test-model',
        });

        agent = new GraphAgentRuntime(llm, new ToolRegistry());

        session = new ChatSession(
            llm,
            originalPrompt,
            agent
        );
    });

    it('01 - replaces the system prompt', () => {
        session.setSystemPrompt(updatedPrompt);

        expect(session.getHistory()).toEqual([
            {
                role: 'system',
                content: updatedPrompt,
            },
        ]);
    });

    it('02 - preserves existing conversation history', async () => {
        vi.spyOn(llm, 'chat')
            .mockResolvedValue('Assistant response');

        await session.send('First question');
        await session.send('Second question');

        const before = session.getHistory();

        session.setSystemPrompt(updatedPrompt);

        const after = session.getHistory();

        expect(after).toHaveLength(before.length);
        expect(after.slice(1)).toEqual(before.slice(1));

        expect(after[0]).toEqual({
            role: 'system',
            content: updatedPrompt,
        });
    });

    it('03 - does not accumulate system messages', () => {
        session.setSystemPrompt('Version 1');
        session.setSystemPrompt('Version 2');
        session.setSystemPrompt('Version 3');

        const history = session.getHistory();

        expect(history.filter(m => m.role === 'system'))
            .toHaveLength(1);

        expect(history).toEqual([
            {
                role: 'system',
                content: 'Version 3',
            },
        ]);
    });

    it('04 - uses the latest prompt in send', async () => {
        const chat = vi.spyOn(llm, 'chat')
            .mockResolvedValue('Assistant response');

        session.setSystemPrompt(updatedPrompt);

        const result = await session.send('Question');

        expect(result).toBe('Assistant response');

        expect(chat).toHaveBeenCalledExactlyOnceWith([
            {
                role: 'system',
                content: updatedPrompt,
            },
            {
                role: 'user',
                content: 'Question',
            },
        ]);

        expect(session.getHistory()[0]?.content)
            .toBe(updatedPrompt);
    });

    it('05 - uses the latest prompt in sendWithTools', async () => {
        vi.spyOn(llm, 'complete')
            .mockResolvedValue(textMessage);

        const run = vi.spyOn(agent, 'run');

        session.setSystemPrompt(updatedPrompt);

        await session.sendWithTools('Question');

        expect(run).toHaveBeenCalledExactlyOnceWith(
            [
                {
                    role: 'system',
                    content: updatedPrompt,
                },
                {
                    role: 'user',
                    content: 'Question',
                },
            ],
            {}
        );

        expect(session.getHistory()[0]?.content)
            .toBe(updatedPrompt);
    });

    it('06 - uses the latest prompt in streamSend', async () => {
        const stream = vi.spyOn(llm, 'streamChat')
            .mockImplementation(async function* () {
                yield 'Hello';
                yield ' world';
            });

        session.setSystemPrompt(updatedPrompt);

        let result = '';

        for await (const chunk of session.streamSend('Question')) {
            result += chunk;
        }

        expect(result).toBe('Hello world');

        expect(stream).toHaveBeenCalledExactlyOnceWith([
            {
                role: 'system',
                content: updatedPrompt,
            },
            {
                role: 'user',
                content: 'Question',
            },
        ]);

        expect(session.getHistory()).toEqual([
            {
                role: 'system',
                content: updatedPrompt,
            },
            {
                role: 'user',
                content: 'Question',
            },
            {
                role: 'assistant',
                content: 'Hello world',
            },
        ]);
    });

    it('07 - preserves the latest system prompt after clear', async () => {
        vi.spyOn(llm, 'chat')
            .mockResolvedValue('Assistant response');

        await session.send('Question');

        session.setSystemPrompt(updatedPrompt);
        session.clear();

        expect(session.getHistory()).toEqual([
            {
                role: 'system',
                content: updatedPrompt,
            },
        ]);
    });
});
