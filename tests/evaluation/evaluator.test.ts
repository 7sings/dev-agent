import { describe, expect, it, vi } from 'vitest';

import { evaluateResult } from '../../src/evaluation/evaluator.js';

import type {
    EvaluationCase,
    EvaluationCheck,
} from '../../src/evaluation/types.js';

import type {
    AgentResult,
} from '../../src/core/agent.js';

function createOutput(): AgentResult {
    return {
        content: 'demo-plugin: day17-ok',
        messages: [
            {
                role: 'assistant',
                content: 'demo-plugin: day17-ok',
            },
        ],
        iterations: 3,
        toolCalls: 2,
    };
}

function createCase(
    checks: EvaluationCheck[],
): EvaluationCase {
    return {
        id: 'demo-check',
        name: '演示插件自检',
        messages: [
            {
                role: 'user',
                content: '执行插件自检',
            },
        ],
        checks,
    };
}

describe('evaluateResult', () => {
    it('所有 Check 通过时得分为 1', () => {
        const output = createOutput();

        const evaluationCase = createCase([
            {
                name: '检查正文',
                evaluate: () => ({ passed: true }),
            },
            {
                name: '检查工具',
                evaluate: () => ({ passed: true }),
            },
        ]);

        const result = evaluateResult(
            evaluationCase,
            output,
        );

        expect(result).toEqual({
            caseId: 'demo-check',
            status: 'completed',
            passed: true,
            score: 1,
            output,
            checkResults: [
                {
                    name: '检查正文',
                    passed: true,
                },
                {
                    name: '检查工具',
                    passed: true,
                },
            ],
        });
    });

    it('部分 Check 失败时保留原因并继续检查', () => {
        const order: string[] = [];

        const result = evaluateResult(
            createCase([
                {
                    name: '检查一',
                    evaluate: () => {
                        order.push('first');

                        return {
                            passed: false,
                            reason: '缺少预期结果',
                        };
                    },
                },
                {
                    name: '检查二',
                    evaluate: () => {
                        order.push('second');

                        return { passed: true };
                    },
                },
            ]),
            createOutput(),
        );

        expect(order).toEqual(['first', 'second']);
        expect(result.passed).toBe(false);
        expect(result.score).toBe(0.5);

        expect(result.checkResults).toEqual([
            {
                name: '检查一',
                passed: false,
                reason: '缺少预期结果',
            },
            {
                name: '检查二',
                passed: true,
            },
        ]);
    });

    it('全部 Check 失败时得分为 0', () => {
        const result = evaluateResult(
            createCase([
                {
                    name: '检查正文',
                    evaluate: () => ({
                        passed: false,
                        reason: '答案错误',
                    }),
                },
            ]),
            createOutput(),
        );

        expect(result.status).toBe('completed');
        expect(result.passed).toBe(false);
        expect(result.score).toBe(0);
    });

    it('拒绝没有 Check 的评测任务', () => {
        expect(() =>
            evaluateResult(
                createCase([]),
                createOutput(),
            ),
        ).toThrow();
    });

    it('Check 自身抛出的异常向上传播', () => {
        const error = new Error('Evaluator broken');

        const next = vi.fn<EvaluationCheck['evaluate']>()
            .mockReturnValue({ passed: true });

        expect(() =>
            evaluateResult(
                createCase([
                    {
                        name: '异常检查',
                        evaluate: () => {
                            throw error;
                        },
                    },
                    {
                        name: '后续检查',
                        evaluate: next,
                    },
                ]),
                createOutput(),
            ),
        ).toThrow(error);

        expect(next).not.toHaveBeenCalled();
    });

    it('传递真实 AgentResult 且不修改输入', () => {
        const output = createOutput();
        const original = structuredClone(output);

        const evaluate = vi.fn<EvaluationCheck['evaluate']>()
            .mockReturnValue({ passed: true });

        const evaluationCase = createCase([
            {
                name: '检查输出',
                evaluate,
            },
        ]);

        const result = evaluateResult(
            evaluationCase,
            output,
        );

        expect(evaluate).toHaveBeenCalledExactlyOnceWith(
            output,
        );

        expect(result.output).toBe(output);
        expect(output).toEqual(original);
        expect(evaluationCase.checks).toHaveLength(1);
    });
});