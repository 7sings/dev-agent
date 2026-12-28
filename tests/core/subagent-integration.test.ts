import type { ToolExecutionContext } from '../../src/tools/types.js';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type {
    ChatCompletionMessage,
} from 'openai/resources/chat/completions';

import { LLMClient } from '../../src/core/llm.js';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';

import { ToolRegistry } from '../../src/tools/registry.js';
import { defineTool } from '../../src/tools/define-tool.js';

import {
    createScopedRegistry,
} from '../../src/tools/scoped-registry.js';

import {
    createSubagentTool,
} from '../../src/tools/subagent-tool.js';

import type {
    AgentOptions,
    AgentResult,
} from '../../src/core/agent.js';

import type { Message } from '../../src/types.js';

// ========================================
// Mock helpers
// ========================================

function answer(content: string): ChatCompletionMessage {
    return {
        role: 'assistant',
        content,
        refusal: null,
    };
}

function call(
    id: string,
    name: string,
    args: unknown,
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: [{
            type: 'function',
            id,
            function: {
                name,
                arguments: JSON.stringify(args),
            },
        }],
    };
}

function createMockLLM() {
    const llm = new LLMClient({
        apiKey: 'test-key',
        baseURL: 'https://example.invalid',
        model: 'mock',
    });

    const complete = vi.spyOn(llm, 'complete')
        .mockRejectedValue(
            new Error('Unexpected model call')
        );

    return { llm, complete };
}

function createInput(): Message[] {
    return [
        {
            role: 'system',
            content: 'PARENT_SYSTEM_PROMPT',
        },
        {
            role: 'user',
            content: 'Review this project.',
        },
    ];
}

function createDelegation() {
    return call(
        'parent_call_1',
        'delegate_review',
        { task: 'Find TODO comments' }
    );
}

function createSearchCall() {
    return call(
        'child_call_1',
        'search_code',
        { query: 'TODO' }
    );
}

function getObservation(
    messages: Message[],
    id: string,
): unknown {
    const message = messages.find(
        message =>
            message.role === 'tool' &&
            message.tool_call_id === id
    );

    if (
        !message ||
        message.role !== 'tool' ||
        typeof message.content !== 'string'
    ) {
        throw new Error(`Missing tool observation: ${id}`);
    }

    return JSON.parse(message.content);
}

function getParentObservation(result: AgentResult) {
    return getObservation(
        result.messages,
        'parent_call_1'
    );
}

/**
 * A cooperative operation that completes only
 * when cancelled.
 */
function waitForAbort(
    signal: AbortSignal | undefined,
    onAbort: (reason: unknown) => void,
): Promise<never> {
    return new Promise((_, reject) => {
        if (!signal) {
            reject(new Error('Missing signal'));
            return;
        }

        const abort = () => {
            onAbort(signal.reason);
            reject(signal.reason);
        };

        if (signal.aborted) {
            abort();
            return;
        }

        signal.addEventListener(
            'abort',
            abort,
            { once: true }
        );
    });
}

// ========================================
// Shared fixture
// ========================================

function setup(
    childOptions: Omit<AgentOptions, 'signal'> = {}
) {
    const parent = createMockLLM();
    const child = createMockLLM();

    const parentRegistry = new ToolRegistry();

    const search = vi.fn(
        async (
            _args: { query: string },
            _context?: ToolExecutionContext,
        ): Promise<unknown> => ({
            count: 2,
            payload: 'CHILD_ONLY_PAYLOAD',
        })
    );

    parentRegistry.register(
        defineTool({
            name: 'search_code',
            permission: 'allow',
            description: 'Search source code',
            parameters: z.strictObject({
                query: z.string().min(1),
            }),
            execute: search,
        })
    );

    const childRegistry = createScopedRegistry(
        parentRegistry,
        ['search_code']
    );

    const childRuntime = new GraphAgentRuntime(
        child.llm,
        childRegistry
    );

    const delegationTool = createSubagentTool({
        name: 'delegate_review',
        description: 'Delegate a review task',
        systemPrompt: 'CHILD_SYSTEM_PROMPT',
        runner: childRuntime,
        agentOptions: {
            maxIterations: 3,
            llmTimeoutMs: 1000,
            llmMaxRetries: 0,
            toolTimeoutMs: 1000,
            ...childOptions,
        },
    });

    parentRegistry.register({ ...delegationTool, permission: 'allow' });

    const parentRuntime = new GraphAgentRuntime(
        parent.llm,
        parentRegistry
    );

    const run = (options: AgentOptions = {}) =>
        parentRuntime.run(createInput(), {
            maxIterations: 3,
            llmTimeoutMs: 1000,
            llmMaxRetries: 0,
            toolTimeoutMs: 5000,
            ...options,
        });

    return {
        parent,
        child,
        search,
        childRegistry,
        parentRegistry,
        run,
    };
}

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

// ========================================
// Integration tests
// ========================================

describe('Parent-child agent integration', () => {
    it('01. completes nested delegation with isolated context', async () => {
        const {
            parent,
            child,
            search,
            childRegistry,
            run,
        } = setup();

        parent.complete
            .mockResolvedValueOnce(createDelegation())
            .mockResolvedValueOnce(answer('Final answer'));

        child.complete
            .mockResolvedValueOnce(createSearchCall())
            .mockResolvedValueOnce(answer('Found 2 TODOs'));

        const result = await run();

        expect(result.content).toBe('Final answer');
        expect(result.iterations).toBe(2);
        expect(result.toolCalls).toBe(1);

        expect(parent.complete).toHaveBeenCalledTimes(2);
        expect(child.complete).toHaveBeenCalledTimes(2);
        expect(search).toHaveBeenCalledTimes(1);

        expect(childRegistry.get('delegate_review'))
            .toBeUndefined();

        expect(getParentObservation(result)).toEqual({
            success: true,
            data: {
                content: 'Found 2 TODOs',
                iterations: 2,
                toolCalls: 1,
            },
        });

        const parentHistory = JSON.stringify(result.messages);

        expect(parentHistory)
            .not.toContain('CHILD_ONLY_PAYLOAD');

        expect(parentHistory)
            .not.toContain('CHILD_SYSTEM_PROMPT');

        expect(parentHistory)
            .not.toContain('child_call_1');

        const childRequest =
            child.complete.mock.calls[1]?.[0];

        expect(JSON.stringify(childRequest?.messages))
            .toContain('CHILD_ONLY_PAYLOAD');

        expect(JSON.stringify(childRequest?.messages))
            .not.toContain('PARENT_SYSTEM_PROMPT');
    });

    it('02. converts a child model failure into a parent observation', async () => {
        const { parent, child, search, run } = setup();

        parent.complete
            .mockResolvedValueOnce(createDelegation())
            .mockResolvedValueOnce(answer('Fallback answer'));

        child.complete.mockRejectedValueOnce(
            new Error('Child model failed')
        );

        const result = await run();

        expect(result.content).toBe('Fallback answer');

        expect(getParentObservation(result)).toEqual({
            success: false,
            error: 'Child model failed',
        });

        expect(parent.complete).toHaveBeenCalledTimes(2);
        expect(child.complete).toHaveBeenCalledTimes(1);
        expect(search).not.toHaveBeenCalled();
    });

    it('03. enforces child iteration budget independently', async () => {
        const { parent, child, search, run } = setup({
            maxIterations: 1,
        });

        parent.complete
            .mockResolvedValueOnce(createDelegation())
            .mockResolvedValueOnce(answer('Budget exhausted'));

        child.complete
            .mockResolvedValueOnce(createSearchCall());

        const result = await run();

        expect(getParentObservation(result)).toEqual({
            success: false,
            error: 'Max iterations reached: 1',
        });

        expect(child.complete).toHaveBeenCalledTimes(1);

        // Existing runtime executes tools in the final
        // allowed iteration before rejecting.
        expect(search).toHaveBeenCalledTimes(1);

        expect(result.iterations).toBe(2);
        expect(result.content).toBe('Budget exhausted');
    });

    it('04. rejects unauthorized recursive delegation', async () => {
        const { parent, child, search, run } = setup();

        parent.complete
            .mockResolvedValueOnce(createDelegation())
            .mockResolvedValueOnce(answer('Final answer'));

        child.complete
            .mockResolvedValueOnce(
                call(
                    'recursive_call',
                    'delegate_review',
                    { task: 'Create another child' }
                )
            )
            .mockResolvedValueOnce(
                answer('Recursive delegation denied')
            );

        const result = await run();

        const secondChildRequest =
            child.complete.mock.calls[1]?.[0];

        expect(secondChildRequest).toBeDefined();

        const observation = getObservation(
            secondChildRequest?.messages ?? [],
            'recursive_call'
        );

        expect(observation).toMatchObject({
            success: false,
            error: 'Tool is not active: delegate_review',
        });

        expect(child.complete).toHaveBeenCalledTimes(2);
        expect(search).not.toHaveBeenCalled();

        expect(getParentObservation(result)).toEqual({
            success: true,
            data: {
                content: 'Recursive delegation denied',
                iterations: 2,
                toolCalls: 1,
            },
        });
    });

    it('05. rejects invalid delegation arguments before starting child', async () => {
        const { parent, child, search, run } = setup();

        parent.complete
            .mockResolvedValueOnce(
                call(
                    'parent_call_1',
                    'delegate_review',
                    {
                        task: 'Review code',
                        maxIterations: 9999,
                    }
                )
            )
            .mockResolvedValueOnce(answer('Invalid request'));

        const result = await run();

        expect(getParentObservation(result))
            .toMatchObject({ success: false });

        expect(child.complete).not.toHaveBeenCalled();
        expect(search).not.toHaveBeenCalled();
    });

    it('06. propagates parent cancellation to the child model', async () => {
        vi.useFakeTimers();

        const { parent, child, run } = setup();

        const controller = new AbortController();
        const reason = new Error('Parent cancelled');

        const observedAbort = vi.fn();

        parent.complete
            .mockResolvedValueOnce(createDelegation());

        child.complete.mockImplementationOnce(
            ({ signal }) =>
                waitForAbort(signal, observedAbort)
        );

        const pending = run({
            signal: controller.signal,
        });

        const checked = expect(pending)
            .rejects.toBe(reason);

        await vi.advanceTimersByTimeAsync(0);

        expect(child.complete).toHaveBeenCalledTimes(1);

        controller.abort(reason);

        await checked;

        expect(observedAbort).toHaveBeenCalledWith(reason);
        expect(parent.complete).toHaveBeenCalledTimes(1);
    });

    it('07. propagates parent cancellation to a child tool', async () => {
        vi.useFakeTimers();

        const { parent, child, search, run } = setup();

        const controller = new AbortController();
        const reason = new Error('Cancel nested tool');

        const observedAbort = vi.fn();

        parent.complete
            .mockResolvedValueOnce(createDelegation());

        child.complete
            .mockResolvedValueOnce(createSearchCall());

        search.mockImplementationOnce(
            (_args, { signal } = {}) =>
                waitForAbort(signal, observedAbort)
        );

        const pending = run({
            signal: controller.signal,
        });

        const checked = expect(pending)
            .rejects.toBe(reason);

        await vi.advanceTimersByTimeAsync(0);

        expect(search).toHaveBeenCalledTimes(1);

        controller.abort(reason);

        await checked;

        expect(observedAbort).toHaveBeenCalledWith(reason);
        expect(parent.complete).toHaveBeenCalledTimes(1);
        expect(child.complete).toHaveBeenCalledTimes(1);
    });

    it('08. converts parent tool timeout into a failure observation', async () => {
        vi.useFakeTimers();

        const { parent, child, run } = setup();

        const controller = new AbortController();
        const observedAbort = vi.fn();

        parent.complete
            .mockResolvedValueOnce(createDelegation())
            .mockResolvedValueOnce(answer('Recovered'));

        child.complete.mockImplementationOnce(
            ({ signal }) => {
                console.log(
                    '[DEBUG] Child LLM started:',
                    signal?.aborted
                );

                return waitForAbort(signal, reason => {
                    console.log(
                        '[DEBUG] Child LLM aborted:',
                        reason
                    );

                    observedAbort(reason);
                });
            }
        );

        const pending = run({
            toolTimeoutMs: 30,
            signal: controller.signal,
        });

        const checked = expect(pending)
            .resolves.toMatchObject({
                content: 'Recovered',
                iterations: 2,
                toolCalls: 1,
            });

        // 先让异步调用链充分执行，不推进虚拟时间
        await vi.advanceTimersByTimeAsync(0);

        // 确认子模型已经进入执行阶段
        expect(child.complete).toHaveBeenCalledTimes(1);
        expect(observedAbort).not.toHaveBeenCalled();

        // 再触发父工具超时
        await vi.advanceTimersByTimeAsync(30);

        await checked;

        const result = await pending;

        expect(getParentObservation(result))
            .toMatchObject({
                success: false,
                error: expect.stringMatching(
                    /timeout|timed out/i
                ),
            });

        expect(observedAbort).toHaveBeenCalledTimes(1);
        expect(controller.signal.aborted).toBe(false);
        expect(child.complete).toHaveBeenCalledTimes(1);
        expect(parent.complete).toHaveBeenCalledTimes(2);
    });

    it('09. isolates child tool timeout from the parent task', async () => {
        vi.useFakeTimers();

        const { parent, child, search, run } = setup({
            toolTimeoutMs: 20,
        });

        const controller = new AbortController();
        const observedAbort = vi.fn();

        parent.complete
            .mockResolvedValueOnce(createDelegation())
            .mockResolvedValueOnce(answer('Final answer'));

        child.complete
            .mockResolvedValueOnce(createSearchCall())
            .mockResolvedValueOnce(
                answer('Search timed out')
            );

        search.mockImplementationOnce(
            (_args, { signal } = {}) =>
                waitForAbort(signal, observedAbort)
        );

        const pending = run({
            toolTimeoutMs: 5000,
            signal: controller.signal,
        });

        const checked = expect(pending)
            .resolves.toMatchObject({
                content: 'Final answer',
            });

        await vi.advanceTimersByTimeAsync(20);
        await checked;

        const result = await pending;

        const childRequest =
            child.complete.mock.calls[1]?.[0];

        expect(getObservation(
            childRequest?.messages ?? [],
            'child_call_1'
        )).toMatchObject({
            success: false,
            error: expect.stringMatching(
                /timeout|timed out/i
            ),
        });

        expect(getParentObservation(result)).toEqual({
            success: true,
            data: {
                content: 'Search timed out',
                iterations: 2,
                toolCalls: 1,
            },
        });

        expect(observedAbort).toHaveBeenCalledTimes(1);
        expect(controller.signal.aborted).toBe(false);
    });
});
