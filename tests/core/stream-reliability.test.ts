import {
    describe, it, expect, vi, beforeEach, afterEach,
} from 'vitest';

import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import { LLMClient } from '../../src/core/llm.js';
import { completeWithReliability } from '../../src/core/agent-support.js';
import { TimeoutError } from '../../src/utils/reliability.js';

const message: ChatCompletionMessage = {
    role: 'assistant',
    content: 'hello',
    refusal: null,
};

describe('stream reliability', () => {
    let llm: LLMClient;

    beforeEach(() => {
        vi.useFakeTimers();

        llm = new LLMClient({
            apiKey: 'test-key',
            baseURL: 'https://example.invalid/v1',
            model: 'mock-model',
        });

        vi.spyOn(llm, 'complete')
            .mockRejectedValue(new Error('Unexpected complete'));

        vi.spyOn(llm, 'streamComplete')
            .mockRejectedValue(new Error('Unexpected streamComplete'));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('未传入回调时保持非流式调用', async () => {
        vi.mocked(llm.complete).mockResolvedValueOnce(message);

        const result = await completeWithReliability(
            llm,
            { messages: [] },
            { timeoutMs: 1000, maxRetries: 2 },
        );

        expect(result).toEqual(message);
        expect(llm.complete).toHaveBeenCalledTimes(1);
        expect(llm.streamComplete).not.toHaveBeenCalled();
    });

    it('尚未输出正文时允许重试', async () => {
        const onTextDelta = vi.fn();

        vi.mocked(llm.streamComplete)
            .mockRejectedValueOnce(new TimeoutError(1000))
            .mockImplementationOnce(async options => {
                options.onTextDelta?.('hello');
                return message;
            });

        const promise = completeWithReliability(
            llm,
            { messages: [] },
            {
                timeoutMs: 1000,
                maxRetries: 2,
                onTextDelta,
            },
        );

        await vi.advanceTimersByTimeAsync(500);

        expect(await promise).toEqual(message);
        expect(llm.streamComplete).toHaveBeenCalledTimes(2);
        expect(onTextDelta.mock.calls).toEqual([['hello']]);
    });

    it('空增量不阻止重试', async () => {
        const onTextDelta = vi.fn();

        vi.mocked(llm.streamComplete)
            .mockImplementationOnce(async options => {
                options.onTextDelta?.('');
                throw new TimeoutError(1000);
            })
            .mockResolvedValueOnce(message);

        const promise = completeWithReliability(
            llm,
            { messages: [] },
            {
                timeoutMs: 1000,
                maxRetries: 2,
                onTextDelta,
            },
        );

        await vi.advanceTimersByTimeAsync(500);

        expect(await promise).toEqual(message);
        expect(llm.streamComplete).toHaveBeenCalledTimes(2);
        expect(onTextDelta).not.toHaveBeenCalled();
    });

    it('已经输出正文时禁止重试', async () => {
        const error = new TimeoutError(1000);
        const onTextDelta = vi.fn();

        vi.mocked(llm.streamComplete)
            .mockImplementationOnce(async options => {
                options.onTextDelta?.('partial');
                throw error;
            });

        await expect(completeWithReliability(
            llm,
            { messages: [] },
            {
                timeoutMs: 1000,
                maxRetries: 2,
                onTextDelta,
            },
        )).rejects.toBe(error);

        expect(llm.streamComplete).toHaveBeenCalledTimes(1);
        expect(onTextDelta).toHaveBeenCalledWith('partial');
    });

    it('回调抛出可重试异常时也不重放模型请求', async () => {
        const error = new TimeoutError(1000);

        vi.mocked(llm.streamComplete)
            .mockImplementationOnce(async options => {
                options.onTextDelta?.('partial');
                return message;
            });

        await expect(completeWithReliability(
            llm,
            { messages: [] },
            {
                timeoutMs: 1000,
                maxRetries: 2,
                onTextDelta: () => {
                    throw error;
                },
            },
        )).rejects.toBe(error);

        expect(llm.streamComplete).toHaveBeenCalledTimes(1);
    });

    it('超时请求不能继续发送迟到的正文', async () => {
        const onTextDelta = vi.fn();
        let lateCallback: ((delta: string) => void) | undefined;

        vi.mocked(llm.streamComplete)
            .mockImplementationOnce(options => {
                lateCallback = options.onTextDelta;

                return new Promise<ChatCompletionMessage>(() => { });
            })
            .mockResolvedValueOnce(message);

        const promise = completeWithReliability(
            llm,
            { messages: [] },
            {
                timeoutMs: 100,
                maxRetries: 1,
                onTextDelta,
            },
        );

        await vi.advanceTimersByTimeAsync(100);

        expect(lateCallback).toBeDefined();
        expect(() => lateCallback?.('late text'))
            .toThrow(TimeoutError);

        await vi.advanceTimersByTimeAsync(500);

        expect(await promise).toEqual(message);
        expect(llm.streamComplete).toHaveBeenCalledTimes(2);
        expect(onTextDelta).not.toHaveBeenCalled();
    });

    it('仅订阅工具增量时也走流式请求，同一 index 在重试后使用新轮次', async () => {
        const onToolCallDelta = vi.fn();
        const onRetry = vi.fn();
        vi.mocked(llm.streamComplete)
            .mockImplementationOnce(async options => {
                options.onToolCallDelta?.({ index: 0, argumentsDelta: 'old' });
                throw new TimeoutError(1000);
            })
            .mockImplementationOnce(async options => {
                options.onToolCallDelta?.({ index: 0, argumentsDelta: 'new' });
                return message;
            });
        const pending = completeWithReliability(llm, { messages: [] }, {
            timeoutMs: 1000, maxRetries: 1, onToolCallDelta, onRetry,
        });
        await vi.advanceTimersByTimeAsync(500);
        expect(await pending).toEqual(message);
        expect(onRetry.mock.calls).toEqual([[2]]);
        expect(onToolCallDelta.mock.calls).toEqual([
            [{ index: 0, argumentsDelta: 'old' }, 1],
            [{ index: 0, argumentsDelta: 'new' }, 2],
        ]);
    });
});
