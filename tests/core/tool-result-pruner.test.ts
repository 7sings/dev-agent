import { describe, it, expect } from 'vitest';
import { pruneToolResults } from '../../src/core/tool-result-pruner.js';
import type { Message } from '../../src/types.js';

describe('pruneToolResults', () => {
    const longContent = 'abcdefghij'.repeat(100);

    it('空消息列表返回空结果', () => {
        expect(pruneToolResults([], 100)).toEqual({
            messages: [],
            prunedCount: 0,
        });
    });

    it('空消息列表仍然校验预算', () => {
        expect(() => pruneToolResults([], -1)).toThrow();
    });

    it('只裁剪超限的字符串 Tool Message', () => {
        const messages: Message[] = [
            { role: 'system', content: longContent },
            { role: 'user', content: longContent },
            { role: 'assistant', content: longContent },
            {
                role: 'tool',
                tool_call_id: 'call_1',
                content: longContent,
            },
            {
                role: 'tool',
                tool_call_id: 'call_2',
                content: 'short result',
            },
        ];

        const result = pruneToolResults(messages, 100);

        expect(result.prunedCount).toBe(1);
        expect(result.messages).toHaveLength(5);

        expect(result.messages[0]).toBe(messages[0]);
        expect(result.messages[1]).toBe(messages[1]);
        expect(result.messages[2]).toBe(messages[2]);
        expect(result.messages[4]).toBe(messages[4]);

        expect(result.messages[3]).toMatchObject({
            role: 'tool',
            tool_call_id: 'call_1',
        });

        const pruned = result.messages[3];

        expect(typeof pruned?.content).toBe('string');

        if (typeof pruned?.content !== 'string') {
            throw new Error('Expected string content');
        }

        expect(pruned.content.length).toBeLessThanOrEqual(100);
        expect(pruned.content).toContain('[... content omitted ...]');
    });

    it('不修改原始消息，并仅复制被裁剪的对象', () => {
        const messages: Message[] = [
            { role: 'user', content: 'hello' },
            {
                role: 'tool',
                tool_call_id: 'call_1',
                content: longContent,
            },
        ];

        const before = structuredClone(messages);
        const result = pruneToolResults(messages, 100);

        expect(messages).toEqual(before);
        expect(result.messages).not.toBe(messages);
        expect(result.messages[0]).toBe(messages[0]);
        expect(result.messages[1]).not.toBe(messages[1]);
    });

    it('正确统计多个被裁剪的结果', () => {
        const messages: Message[] = [
            {
                role: 'tool',
                tool_call_id: 'call_1',
                content: longContent,
            },
            {
                role: 'tool',
                tool_call_id: 'call_2',
                content: longContent,
            },
        ];

        expect(pruneToolResults(messages, 100).prunedCount)
            .toBe(2);
    });

    it('不裁剪非字符串工具内容', () => {
        const messages: Message[] = [
            {
                role: 'tool',
                tool_call_id: 'call_1',
                content: [
                    { type: 'text', text: longContent },
                ],
            },
        ];

        const result = pruneToolResults(messages, 100);

        expect(result.prunedCount).toBe(0);
        expect(result.messages[0]).toBe(messages[0]);
    });
});