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

import type {
    ChatCompletionMessage,
} from 'openai/resources/chat/completions';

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

        session = new ChatSession(
            llm,
            'You are an assistant',
            registry,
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
            { timezone: 'Asia/Shanghai' }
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
            content: JSON.stringify('17:00:00'),
        });
    });

    it('should preserve history when tool execution fails', async () => {
        vi.spyOn(llm, 'complete')
            .mockResolvedValueOnce(toolCallMessage);

        vi.spyOn(registry, 'execute')
            .mockRejectedValueOnce(
                new Error('Tool execution failed')
            );

        const before = session.getHistory();

        await expect(
            session.sendWithTools('深圳现在几点？')
        ).rejects.toThrow('Tool execution failed');

        expect(session.getHistory()).toEqual(before);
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