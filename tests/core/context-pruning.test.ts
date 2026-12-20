import { describe, it, expect } from 'vitest';
import { ContextManager } from '../../src/core/context-manager.js';
import { HeuristicTokenEstimator } from '../../src/core/token-estimator.js';
import type { Message } from '../../src/types.js';

const estimator = new HeuristicTokenEstimator();

const S: Message = {
    role: 'system',
    content: 'You are an assistant.',
};

const U: Message = {
    role: 'user',
    content: 'Analyze the source code.',
};

const AC: Message = {
    role: 'assistant',
    content: null,
    tool_calls: [{
        id: 'call_1',
        type: 'function',
        function: {
            name: 'read_file',
            arguments: '{"path":"agent.ts"}',
        },
    }],
};

const T: Message = {
    role: 'tool',
    tool_call_id: 'call_1',
    content: 'abcdefghij'.repeat(1000),
};

const current: Message[] = [S, U, AC, T];

function manager(budget: number, maxToolContentLength = 100) {
    return new ContextManager(estimator, {
        contextWindow: budget,
        reservedOutputTokens: 0,
        maxToolContentLength,
    });
}

describe('ContextManager current turn pruning', () => {
    it('预算充足时不裁剪工具结果', () => {
        const budget = estimator.estimateMessages(current);
        const result = manager(budget).prepare(current);

        expect(result.messages).toEqual(current);
        expect(result.prunedToolResults).toBe(0);
    });

    it('删除历史即可满足预算时不裁剪当前轮', () => {
        const history: Message[] = [
            S,
            { role: 'user', content: 'old question' },
            { role: 'assistant', content: 'old answer' },
            U, AC, T,
        ];

        const budget = estimator.estimateMessages(current);
        const result = manager(budget).prepare(history);

        expect(result.messages).toEqual(current);
        expect(result.removedTurns).toBe(1);
        expect(result.prunedToolResults).toBe(0);
    });

    it('当前轮超限时裁剪工具结果并重新计算成本', () => {
        const budget = 500;
        const before = structuredClone(current);

        expect(estimator.estimateMessages(current))
            .toBeGreaterThan(budget);

        const result = manager(budget).prepare(current);

        expect(result.prunedToolResults).toBe(1);
        expect(result.messages).toHaveLength(current.length);

        const tool = result.messages[3];

        expect(tool).toMatchObject({
            role: 'tool',
            tool_call_id: 'call_1',
        });

        if (typeof tool?.content !== 'string') {
            throw new Error('Expected string content');
        }

        expect(tool.content.length).toBeLessThanOrEqual(100);
        expect(tool.content).toContain('[... content omitted ...]');

        expect(result.estimatedInputTokens)
            .toBeLessThanOrEqual(budget);

        expect(result.messageTokens)
            .toBe(estimator.estimateMessages(result.messages));

        expect(current).toEqual(before);
    });

    it('裁剪后仍然超限时抛出异常', () => {
        expect(() => manager(10, 0).prepare(current))
            .toThrow('Model context is not enough');
    });

    it('只有 System Message 超限时正常抛出异常', () => {
        expect(() => manager(1).prepare([S]))
            .toThrow('Model context is not enough');
    });

    it('拒绝非法工具结果预算', () => {
        expect(() => manager(500, -1)).toThrow();
    });
});

describe('ContextManager tool output budget', () => {
    function createManager(budget: number) {
        return new ContextManager(estimator, {
            contextWindow: budget,
            reservedOutputTokens: 0,
            maxToolOutputLength: 2000,
            maxToolContentLength: 100,
        });
    }

    function expectToolLength(
        messages: Message[],
        length: number,
    ) {
        const tool = messages.find(msg => msg.role === 'tool');

        if (typeof tool?.content !== 'string') {
            throw new Error('Expected string tool content');
        }

        expect(tool.content.length).toBe(length);
    }

    it('预算充足时仍执行一级裁剪', () => {
        const result = createManager(10000).prepare(current);

        expectToolLength(result.messages, 2000);
        expect(result.prunedToolResults).toBe(1);
        expect(result.messageTokens)
            .toBe(estimator.estimateMessages(result.messages));
    });

    it('一级裁剪满足预算时不进行二级裁剪', () => {
        const result = createManager(1000).prepare(current);

        expectToolLength(result.messages, 2000);
        expect(result.prunedToolResults).toBe(1);
        expect(result.estimatedInputTokens)
            .toBeLessThanOrEqual(1000);
    });

    it('二级裁剪基于原文且不重复计数', () => {
        const before = structuredClone(current);
        const result = createManager(400).prepare(current);

        expectToolLength(result.messages, 100);
        expect(result.prunedToolResults).toBe(1);

        const tool = result.messages.find(
            msg => msg.role === 'tool',
        );

        expect(tool?.content).toBe(
            'abcdefghij'.repeat(3) + 'abcdefg' +
            '\n[... content omitted ...]\n' +
            'efghij' + 'abcdefghij'.repeat(3),
        );

        expect(result.messageTokens)
            .toBe(estimator.estimateMessages(result.messages));
        expect(current).toEqual(before);
    });

    it('保留的历史轮次同样受到一级预算限制', () => {
        const history: Message[] = [
            ...current,
            { role: 'assistant', content: 'done' },
            { role: 'user', content: 'next question' },
        ];

        const before = structuredClone(history);
        const result = createManager(1000).prepare(history);

        expect(result.removedTurns).toBe(0);
        expect(result.prunedToolResults).toBe(1);
        expectToolLength(result.messages, 2000);

        expect(result.messageTokens)
            .toBe(estimator.estimateMessages(result.messages));

        expect(history).toEqual(before);
    });

    it('被淘汰的历史轮次不计入裁剪数量', () => {
        const history: Message[] = [
            ...current,
            { role: 'assistant', content: 'done' },
            { role: 'user', content: 'next question' },
        ];

        const result = createManager(100).prepare(history);

        expect(result.removedTurns).toBe(1);
        expect(result.prunedToolResults).toBe(0);
        expect(result.messages.some(msg => msg.role === 'tool'))
            .toBe(false);
    });

    it('拒绝非法一级预算配置', () => {
        expect(() => new ContextManager(estimator, {
            contextWindow: 1000,
            reservedOutputTokens: 0,
            maxToolOutputLength: -1,
        })).toThrow();
    });
});