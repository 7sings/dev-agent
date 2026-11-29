import { describe, it, expect } from 'vitest';
import { HeuristicTokenEstimator } from '../../src/core/token-estimator.js';
import type { Message } from '../../src/types.js';
import { getCurrentTimeTool } from '../../src/tools/get-current-time.js';

describe('HeuristicTokenEstimator', () => {
    const estimator = new HeuristicTokenEstimator();

    it.each([
        ['', 0], ['a', 1], ['abcd', 1], ['abcde', 2],
        ['abcdefgh', 2], ['你好', 2], ['abcd你好', 3],
        ['🚀', 1], ['Hello，你好！', 6],
    ] as const)('estimates %s as %i tokens', (text, expected) => {
        expect(estimator.estimateText(text)).toBe(expected);
    });

    const messages: Message[] = [
        { role: 'system', content: 'You are an assistant' },
        { role: 'user', content: '你好' },
        { role: 'assistant', content: null, tool_calls: [{
            id: 'call_1', type: 'function',
            function: { name: 'get_current_time', arguments: '{"timezone":"Asia/Shanghai"}' },
        }] },
        { role: 'tool', tool_call_id: 'call_1', content: '{"success":true,"data":"12:00"}' },
    ];

    it.each(messages)('serializes the entire $role message and adds overhead', message => {
        const serialized = JSON.stringify(message);
        expect(estimator.estimateMessage(message)).toBe(estimator.estimateText(serialized) + 4);
    });

    it('counts tool call arguments and tool results', () => {
        const short: Message = { role: 'tool', tool_call_id: 'call_1', content: 'a' };
        const long: Message = { ...short, content: 'a'.repeat(401) };
        expect(estimator.estimateMessage(long) - estimator.estimateMessage(short)).toBe(100);
    });

    it('adds individual message costs', () => {
        expect(estimator.estimateMessages(messages)).toBe(
            messages.reduce((sum, message) => sum + estimator.estimateMessage(message), 0)
        );
    });

    it('returns zero for empty messages and tools', () => {
        expect(estimator.estimateMessages([])).toBe(0);
        expect(estimator.estimateTools([])).toBe(0);
    });

    it('estimates the full tool schema array', () => {
        const tools = [getCurrentTimeTool.schema];
        expect(estimator.estimateTools(tools)).toBe(estimator.estimateText(JSON.stringify(tools)));
        expect(estimator.estimateTools(tools)).toBeGreaterThan(0);
    });
});
