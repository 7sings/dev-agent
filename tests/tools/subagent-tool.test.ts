
import { describe, it, expect, vi } from 'vitest';

import {
    createSubagentTool,
} from '../../src/tools/subagent-tool.js';

import type {
    AgentResult,
    AgentRunner,
    AgentOptions,
} from '../../src/core/agent.js';

import type { Message } from '../../src/types.js';

const SYSTEM_PROMPT = 'You are a code review agent.';

function createFixture(
    agentOptions?: Omit<AgentOptions, 'signal'>
) {
    const result: AgentResult = {
        content: 'Review completed.',
        iterations: 3,
        toolCalls: 2,
        messages: [
            {
                role: 'system',
                content: 'Internal system prompt',
            },
            {
                role: 'user',
                content: 'Internal task',
            },
        ],
    };

    const run = vi.fn(
        async (
            _messages: Message[],
            _options?: AgentOptions
        ): Promise<AgentResult> => result
    );

    const runner: AgentRunner = { run };

    const tool = createSubagentTool({
        name: 'delegate_review',
        description: 'Delegate a code review task',
        systemPrompt: SYSTEM_PROMPT,
        runner,
        agentOptions,
    });

    return { tool, run, result };
}

describe('createSubagentTool', () => {
    it('01. creates the correct tool metadata', () => {
        const { tool } = createFixture();

        expect(tool.name).toBe('delegate_review');
        expect(tool.schema.type).toBe('function');

        if (tool.schema.type !== 'function') {
            throw new Error('Expected function tool');
        }

        expect(tool.schema.function.name)
            .toBe('delegate_review');

        expect(tool.schema.function.description)
            .toBe('Delegate a code review task');
    });

    it('02. invokes the child runner', async () => {
        const { tool, run } = createFixture();

        await tool.execute({
            task: 'Review source code',
        });

        expect(run).toHaveBeenCalledTimes(1);
    });

    it('03. builds independent system and user messages', async () => {
        const { tool, run } = createFixture();

        await tool.execute({
            task: 'Review source code',
        });

        expect(run).toHaveBeenCalledWith(
            [
                {
                    role: 'system',
                    content: SYSTEM_PROMPT,
                },
                {
                    role: 'user',
                    content: 'Review source code',
                },
            ],
            { signal: undefined }
        );
    });

    it('04. returns only selected result fields', async () => {
        const { tool } = createFixture();

        const output = await tool.execute({
            task: 'Review code',
        });

        expect(output).toEqual({
            content: 'Review completed.',
            iterations: 3,
            toolCalls: 2,
        });

        expect(output).not.toHaveProperty('messages');
    });

    it('05. returns a new output object', async () => {
        const { tool, result } = createFixture();

        const output = await tool.execute({
            task: 'Review code',
        });

        expect(output).not.toBe(result);
    });

    it('06. rejects empty tasks', async () => {
        const { tool, run } = createFixture();

        await expect(
            tool.execute({ task: '' })
        ).rejects.toThrow();

        expect(run).not.toHaveBeenCalled();
    });

    it('07. rejects whitespace-only tasks', async () => {
        const { tool, run } = createFixture();

        await expect(
            tool.execute({ task: ' \n\t ' })
        ).rejects.toThrow();

        expect(run).not.toHaveBeenCalled();
    });

    it('08. rejects invalid task types', async () => {
        const { tool, run } = createFixture();

        await expect(
            tool.execute({ task: 123 })
        ).rejects.toThrow();

        expect(run).not.toHaveBeenCalled();
    });

    it('09. rejects missing task', async () => {
        const { tool, run } = createFixture();

        await expect(
            tool.execute({})
        ).rejects.toThrow();

        expect(run).not.toHaveBeenCalled();
    });

    it('10. rejects untrusted configuration fields', async () => {
        const { tool, run } = createFixture();

        for (const extra of [
            { maxIterations: 1000 },
            { systemPrompt: 'Override prompt' },
            { allowedTools: ['write_file'] },
            { messages: [] },
        ]) {
            await expect(
                tool.execute({
                    task: 'Review code',
                    ...extra,
                })
            ).rejects.toThrow();
        }

        expect(run).not.toHaveBeenCalled();
    });

    it('11. trims task whitespace', async () => {
        const { tool, run } = createFixture();

        await tool.execute({
            task: '  Review code  \n',
        });

        expect(run.mock.calls[0]?.[0][1])
            .toEqual({
                role: 'user',
                content: 'Review code',
            });
    });

    it('12. accepts the maximum task length', async () => {
        const { tool, run } = createFixture();

        await tool.execute({
            task: 'a'.repeat(8000),
        });

        expect(run).toHaveBeenCalledTimes(1);
    });

    it('13. rejects excessive task length', async () => {
        const { tool, run } = createFixture();

        await expect(
            tool.execute({
                task: 'a'.repeat(8001),
            })
        ).rejects.toThrow();

        expect(run).not.toHaveBeenCalled();
    });

    it('14. forwards trusted agent options', async () => {
        const options = {
            maxIterations: 3,
            llmTimeoutMs: 2000,
            llmMaxRetries: 1,
            toolTimeoutMs: 500,
        };

        const { tool, run } = createFixture(options);

        await tool.execute({ task: 'Review code' });

        expect(run.mock.calls[0]?.[1]).toEqual({
            ...options,
            signal: undefined,
        });
    });

    it('15. forwards the original AbortSignal', async () => {
        const { tool, run } = createFixture();
        const controller = new AbortController();

        await tool.execute(
            { task: 'Review code' },
            { signal: controller.signal }
        );

        expect(
            run.mock.calls[0]?.[1]?.signal
        ).toBe(controller.signal);
    });

    it('16. runtime signal overrides configuration signal', async () => {
        const stale = new AbortController();
        const current = new AbortController();

        stale.abort();

        // Simulate a runtime object containing extra fields.
        const options = {
            maxIterations: 3,
            signal: stale.signal,
        };

        const { tool, run } = createFixture(options);

        await tool.execute(
            { task: 'Review code' },
            { signal: current.signal }
        );

        expect(
            run.mock.calls[0]?.[1]?.signal
        ).toBe(current.signal);
    });

    it('17. rejects pre-aborted execution', async () => {
        const { tool, run } = createFixture();

        const controller = new AbortController();
        const reason = new Error('Cancelled before start');

        controller.abort(reason);

        await expect(
            tool.execute(
                { task: 'Review code' },
                { signal: controller.signal }
            )
        ).rejects.toBe(reason);

        expect(run).not.toHaveBeenCalled();
    });

    it('18. rejects late success after cancellation', async () => {
        const { tool, run, result } = createFixture();

        const controller = new AbortController();
        const reason = new Error('Parent cancelled');

        run.mockImplementationOnce(async () => {
            // Simulate a runner ignoring cancellation.
            controller.abort(reason);
            return result;
        });

        await expect(
            tool.execute(
                { task: 'Review code' },
                { signal: controller.signal }
            )
        ).rejects.toBe(reason);

        expect(run).toHaveBeenCalledTimes(1);
    });

    it('19. propagates the original runner error', async () => {
        const { tool, run } = createFixture();

        const reason = new Error('Child iteration limit');

        run.mockRejectedValueOnce(reason);

        await expect(
            tool.execute({ task: 'Review code' })
        ).rejects.toBe(reason);
    });

    it('20. rejects empty child content', async () => {
        const { tool, run, result } = createFixture();

        run.mockResolvedValueOnce({
            ...result,
            content: '',
        });

        await expect(
            tool.execute({ task: 'Review code' })
        ).rejects.toThrow(
            'Subagent returned empty content'
        );
    });

    it('21. rejects whitespace-only child content', async () => {
        const { tool, run, result } = createFixture();

        run.mockResolvedValueOnce({
            ...result,
            content: ' \n\t ',
        });

        await expect(
            tool.execute({ task: 'Review code' })
        ).rejects.toThrow(
            'Subagent returned empty content'
        );
    });

    it('22. preserves valid content formatting', async () => {
        const { tool, run, result } = createFixture();

        const content = '  Review completed.\n';

        run.mockResolvedValueOnce({
            ...result,
            content,
        });

        const output = await tool.execute({
            task: 'Review code',
        });

        expect(output).toHaveProperty('content', content);
    });

    it('23. isolates sequential message arrays', async () => {
        const { tool, run } = createFixture();

        await tool.execute({ task: 'Task A' });
        await tool.execute({ task: 'Task B' });

        const first = run.mock.calls[0]?.[0];
        const second = run.mock.calls[1]?.[0];

        expect(first).toBeDefined();
        expect(second).toBeDefined();

        expect(first).not.toBe(second);
        expect(first?.[0]).not.toBe(second?.[0]);

        expect(first?.[1]?.content).toBe('Task A');
        expect(second?.[1]?.content).toBe('Task B');
    });

    it('24. isolates concurrent task messages', async () => {
        const { tool, run } = createFixture();

        await Promise.all([
            tool.execute({ task: 'Task A' }),
            tool.execute({ task: 'Task B' }),
            tool.execute({ task: 'Task C' }),
        ]);

        expect(run).toHaveBeenCalledTimes(3);

        const histories = run.mock.calls.map(
            ([messages]) => messages
        );

        expect(new Set(histories).size).toBe(3);

        expect(
            histories.map(messages => messages[1]?.content)
        ).toEqual(['Task A', 'Task B', 'Task C']);

        for (const messages of histories) {
            expect(messages).toHaveLength(2);
        }
    });

    it('25. supports runners without execution statistics', async () => {
        const { tool, run } = createFixture();

        run.mockResolvedValueOnce({
            content: 'Completed without statistics.',
            messages: [],
        });

        const output = await tool.execute({
            task: 'Review code',
        });

        expect(output).toEqual({
            content: 'Completed without statistics.',
            iterations: undefined,
            toolCalls: undefined,
        });
    });

    it('26. remains usable after a failed execution', async () => {
        const { tool, run } = createFixture();

        run.mockRejectedValueOnce(
            new Error('Temporary child failure')
        );

        await expect(
            tool.execute({ task: 'Task A' })
        ).rejects.toThrow('Temporary child failure');

        const output = await tool.execute({
            task: 'Task B',
        });

        expect(output).toEqual({
            content: 'Review completed.',
            iterations: 3,
            toolCalls: 2,
        });

        expect(run).toHaveBeenCalledTimes(2);
    });
});
