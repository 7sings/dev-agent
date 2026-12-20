import { describe, it, expect } from 'vitest';
import { ContextManager, groupMessages } from '../../src/core/context-manager.js';
import type { ContextOptions } from '../../src/core/context-manager.js';
import type { TokenEstimator } from '../../src/core/token-estimator.js';
import type { Message } from '../../src/types.js';
import { getCurrentTimeTool } from '../../src/tools/get-current-time.js';

const S: Message = { role: 'system', content: 'system' };
const U1: Message = { role: 'user', content: 'old question' };
const A1: Message = { role: 'assistant', content: 'old answer' };
const U2: Message = { role: 'user', content: 'recent question' };
const A2: Message = { role: 'assistant', content: 'recent answer' };
const U3: Message = { role: 'user', content: 'current task' };
const AC: Message = {
    role: 'assistant', content: null, tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'get_current_time', arguments: '{}' } },
        { id: 'c2', type: 'function', function: { name: 'get_current_time', arguments: '{}' } },
    ]
};
const T1: Message = { role: 'tool', tool_call_id: 'c1', content: 'first result' };
const T2: Message = { role: 'tool', tool_call_id: 'c2', content: 'second result' };
const history = [S, U1, A1, U2, A2, U3, AC, T1, T2];
const costs = new Map<Message, number>([
    [S, 100], [U1, 20], [A1, 30], [U2, 200], [A2, 300],
    [U3, 100], [AC, 100], [T1, 200], [T2, 200],
]);

function estimator(toolTokens = 0): TokenEstimator {
    const estimateMessage = (message: Message) => {
        const cost = costs.get(message);
        if (cost === undefined) throw new Error('Unexpected test message');
        return cost;
    };
    return {
        estimateText: () => 0,
        estimateMessage,
        estimateMessages: messages => messages.reduce((sum, msg) => sum + estimateMessage(msg), 0),
        estimateTools: tools => tools.length ? toolTokens : 0,
    };
}

function manager(contextWindow: number) {
    return new ContextManager(estimator(), { contextWindow, reservedOutputTokens: 0 });
}

describe('groupMessages', () => {
    const cases: { name: string; input: Message[]; systems: Message[]; turns: Message[][] }[] = [
        { name: 'empty', input: [], systems: [], turns: [] },
        { name: 'system only', input: [S], systems: [S], turns: [] },
        { name: 'multiple system messages', input: [S, S, U1, A1], systems: [S, S], turns: [[U1, A1]] },
        { name: 'without system', input: [U1, A1], systems: [], turns: [[U1, A1]] },
        { name: 'multiple turns', input: [S, U1, A1, U2, A2], systems: [S], turns: [[U1, A1], [U2, A2]] },
        { name: 'tool chain', input: [S, U3, AC, T1, T2, A2], systems: [S], turns: [[U3, AC, T1, T2, A2]] },
        { name: 'unfinished turn', input: history, systems: [S], turns: [[U1, A1], [U2, A2], [U3, AC, T1, T2]] },
        { name: 'consecutive users', input: [U1, U2], systems: [], turns: [[U1], [U2]] },
    ];
    it.each(cases)('groups $name', ({ input, systems, turns }) => {
        const before = structuredClone(input);
        const result = groupMessages(input);
        expect(result.systemMessages).toEqual(systems);
        expect(result.turns.map(turn => turn.messages)).toEqual(turns);
        expect(new Set(result.turns).size).toBe(turns.length);
        expect(new Set(result.turns.map(turn => turn.messages)).size).toBe(turns.length);
        expect(input).toEqual(before);
    });

    const invalid: { input: Message[]; error: string }[] = [
        { input: [S, A1], error: 'Invalid message sequence' },
        { input: [T1], error: 'Invalid message sequence' },
        { input: [S, U1, S], error: 'Invalid system message' },
        { input: [{ role: 'developer', content: 'test' }], error: 'Invalid message role' },
    ];
    it.each(invalid)('rejects invalid order or role ($error)', ({ input, error }) => {
        expect(() => groupMessages(input)).toThrow(error);
    });
});

describe('ContextManager budget', () => {
    const tools = [getCurrentTimeTool.schema];

    it('subtracts output reserve, margin and tool cost', () => {
        const context = new ContextManager(estimator(500), {
            contextWindow: 10000, reservedOutputTokens: 2000, safetyMargin: 1000,
        });
        expect(context.calculateBudget(tools)).toEqual({
            inputBudget: 7000, toolTokens: 500, messageBudget: 6500,
        });
    });

    it('defaults margin and tools to zero', () => {
        expect(new ContextManager(estimator(500), {
            contextWindow: 10000, reservedOutputTokens: 2000,
        }).calculateBudget()).toEqual({ inputBudget: 8000, toolTokens: 0, messageBudget: 8000 });
    });

    it('accepts zero output reserve and margin', () => {
        expect(manager(100).calculateBudget()).toEqual({ inputBudget: 100, toolTokens: 0, messageBudget: 100 });
    });

    it('copies configuration instead of retaining the caller object', () => {
        const options = { contextWindow: 100, reservedOutputTokens: 10 };
        const context = new ContextManager(estimator(), options);
        options.contextWindow = 1;
        expect(context.calculateBudget().messageBudget).toBe(90);
    });

    const invalid: ContextOptions[] = [
        ...[0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1].map(contextWindow => ({ contextWindow, reservedOutputTokens: 0 })),
        ...[-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1].map(reservedOutputTokens => ({ contextWindow: 100, reservedOutputTokens })),
        ...[-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1].map(safetyMargin => ({ contextWindow: 100, reservedOutputTokens: 0, safetyMargin })),
        { contextWindow: 100, reservedOutputTokens: 100 },
        { contextWindow: 100, reservedOutputTokens: 80, safetyMargin: 30 },
    ];
    it.each(invalid)('rejects invalid configuration %#', options => {
        expect(() => new ContextManager(estimator(), options)).toThrow(/Invalid/);
    });

    it.each([30, 31, 100])('rejects exhausted message budget with %i tool tokens', cost => {
        const context = new ContextManager(estimator(cost), {
            contextWindow: 100, reservedOutputTokens: 50, safetyMargin: 20,
        });
        expect(() => context.calculateBudget(tools)).toThrow('The message budget is not enough');
    });

    it('accepts one remaining message token', () => {
        const context = new ContextManager(estimator(29), {
            contextWindow: 100, reservedOutputTokens: 50, safetyMargin: 20,
        });
        expect(context.calculateBudget(tools).messageBudget).toBe(1);
    });
});

describe('ContextManager.prepare', () => {
    // System 100, historical turns 50 and 500, current tool chain 600.
    it.each([
        { budget: 1300, tokens: 1250, removed: 0 },
        { budget: 1250, tokens: 1250, removed: 0 },
        { budget: 1200, tokens: 1200, removed: 1 },
        { budget: 1199, tokens: 700, removed: 2 },
        { budget: 750, tokens: 700, removed: 2 },
        { budget: 700, tokens: 700, removed: 2 },
    ])('retains the longest continuous suffix at budget $budget', ({ budget, tokens, removed }) => {
        const before = structuredClone(history);
        const result = manager(budget).prepare(history);
        expect(result).toEqual({
            messages: [S, ...history.slice(1 + removed * 2)],
            messageTokens: tokens, toolTokens: 0,
            estimatedInputTokens: tokens, removedTurns: removed,
            prunedToolResults: 0
        });
        expect(estimator().estimateMessages(result.messages)).toBe(tokens);
        expect(tokens).toBeLessThanOrEqual(budget);
        expect(history).toEqual(before);
        expect(result.messages).not.toBe(history);
    });

    const edges: { input: Message[]; budget: number; tokens: number }[] = [
        { input: [], budget: 100, tokens: 0 },
        { input: [S], budget: 100, tokens: 100 },
        { input: [U3], budget: 100, tokens: 100 },
        { input: [S, U3, AC, T1, T2], budget: 700, tokens: 700 },
    ];
    it.each(edges)('handles edge case %#', ({ input, budget, tokens }) => {
        expect(manager(budget).prepare(input)).toEqual({
            messages: input, messageTokens: tokens, toolTokens: 0,
            estimatedInputTokens: tokens, removedTurns: 0,
            prunedToolResults: 0
        });
    });

    it.each([
        { input: [S], budget: 99 },
        { input: [U3, AC, T1, T2], budget: 599 },
        { input: history, budget: 699 },
    ])('rejects protected context overflow %#', ({ input, budget }) => {
        const before = structuredClone(input);
        expect(() => manager(budget).prepare(input)).toThrow('Model context is not enough');
        expect(input).toEqual(before);
    });

    it('accounts for real tool schema arguments when selecting context', () => {
        const context = new ContextManager(estimator(400), {
            contextWindow: 2000, reservedOutputTokens: 300, safetyMargin: 100,
        });
        expect(context.prepare(history, [getCurrentTimeTool.schema])).toEqual({
            messages: [S, U2, A2, U3, AC, T1, T2],
            messageTokens: 1200, toolTokens: 400,
            estimatedInputTokens: 1600, removedTurns: 1,
            prunedToolResults: 0
        });
    });

    it('rejects invalid message sequence through prepare', () => {
        expect(() => manager(1000).prepare([S, T1])).toThrow('Invalid message sequence');
    });
});
