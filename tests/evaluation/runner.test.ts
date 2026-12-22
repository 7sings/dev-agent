import { describe, expect, it, vi } from 'vitest';

import { runEvaluationCase } from '../../src/evaluation/runner.js';
import { requireContent } from '../../src/evaluation/checks.js';

import type {
    AgentRunner,
    AgentResult,
} from '../../src/core/agent.js';

import type {
    EvaluationCase,
} from '../../src/evaluation/types.js';

function createCase(): EvaluationCase {
    return {
        id: 'demo',
        name: '测试任务',
        messages: [
            {
                role: 'user',
                content: '执行插件自检',
            },
        ],
        checks: [
            requireContent('day17-ok'),
        ],
    };
}

function createOutput(
    content = 'day17-ok',
): AgentResult {
    return {
        content,
        messages: [],
        iterations: 2,
        toolCalls: 1,
    };
}

function createAgent() {
    const run = vi.fn<AgentRunner['run']>();

    const agent: AgentRunner = { run };

    return { agent, run };
}

describe('runEvaluationCase', () => {
    it('执行 Agent 并返回评测结果', async () => {
        const { agent, run } = createAgent();

        run.mockResolvedValue(createOutput());

        const options = {
            maxIterations: 18,
        };

        const evaluationCase = createCase();

        const execution = await runEvaluationCase(
            agent,
            evaluationCase,
            options,
        );

        expect(run).toHaveBeenCalledExactlyOnceWith(
            evaluationCase.messages,
            options,
        );

        expect(execution.result).toMatchObject({
            caseId: 'demo',
            status: 'completed',
            passed: true,
            score: 1,
        });

        expect(execution.durationMs)
            .toBeGreaterThanOrEqual(0);
    });

    it('Agent 正常返回但答案不合格时判定失败', async () => {
        const { agent, run } = createAgent();

        run.mockResolvedValue(
            createOutput('wrong answer'),
        );

        const execution = await runEvaluationCase(
            agent,
            createCase(),
        );

        expect(execution.result).toMatchObject({
            status: 'completed',
            passed: false,
            score: 0,
        });
    });

    it('Agent 执行异常时记录 execution_error', async () => {
        const { agent, run } = createAgent();

        run.mockRejectedValue(
            new Error('Max iterations reached'),
        );

        const execution = await runEvaluationCase(
            agent,
            createCase(),
        );

        expect(execution.result).toEqual({
            caseId: 'demo',
            status: 'execution_error',
            passed: false,
            error: 'Max iterations reached',
        });

        expect(execution.durationMs)
            .toBeGreaterThanOrEqual(0);
    });

    it('空 checks 在执行模型前被拒绝', async () => {
        const { agent, run } = createAgent();

        await expect(
            runEvaluationCase(agent, {
                ...createCase(),
                checks: [],
            }),
        ).rejects.toThrow();

        expect(run).not.toHaveBeenCalled();
    });

    it('Agent 修改消息不会污染评测输入', async () => {
        const { agent, run } = createAgent();

        const evaluationCase = createCase();

        const original = structuredClone(
            evaluationCase.messages,
        );

        run.mockImplementation(async messages => {
            const first = messages[0];

            if (first?.role === 'user') {
                first.content = 'modified';
            }

            messages.length = 0;

            return createOutput();
        });

        await runEvaluationCase(
            agent,
            evaluationCase,
        );

        expect(evaluationCase.messages)
            .toEqual(original);
    });

    it('Evaluator 自身异常直接向上传播', async () => {
        const { agent, run } = createAgent();

        run.mockResolvedValue(createOutput());

        const error = new Error('Broken evaluator');

        await expect(
            runEvaluationCase(agent, {
                ...createCase(),
                checks: [
                    {
                        name: '异常检查',
                        evaluate: () => {
                            throw error;
                        },
                    },
                ],
            }),
        ).rejects.toBe(error);
    });

    it('调用前已取消时不执行 Agent', async () => {
        const { agent, run } = createAgent();

        const controller = new AbortController();
        const reason = new Error('Cancelled');

        controller.abort(reason);

        await expect(
            runEvaluationCase(agent, createCase(), {
                signal: controller.signal,
            }),
        ).rejects.toBe(reason);

        expect(run).not.toHaveBeenCalled();
    });

    it.each([true, false])(
        'Agent 执行期间取消，是否正常返回：%s',
        resolves => {
            const { agent, run } = createAgent();

            const controller = new AbortController();
            const reason = new Error('Cancelled');

            run.mockImplementation(async () => {
                controller.abort(reason);

                if (resolves) {
                    return createOutput();
                }

                throw new Error('Agent failed');
            });

            return expect(
                runEvaluationCase(agent, createCase(), {
                    signal: controller.signal,
                }),
            ).rejects.toBe(reason);
        },
    );

    it('执行耗时不包含 Evaluator 耗时', async () => {
        const { agent, run } = createAgent();

        let now = 100;

        const clock = vi.spyOn(performance, 'now')
            .mockImplementation(() => now);

        try {
            run.mockImplementation(async () => {
                now += 50;

                return createOutput();
            });

            const execution = await runEvaluationCase(
                agent,
                {
                    ...createCase(),
                    checks: [
                        {
                            name: '耗时检查',
                            evaluate: () => {
                                now += 500;

                                return { passed: true };
                            },
                        },
                    ],
                },
            );

            expect(execution.durationMs).toBe(50);
        } finally {
            clock.mockRestore();
        }
    });
});