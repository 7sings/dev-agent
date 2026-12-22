import { describe, expect, it, vi } from 'vitest';

import { runEvaluationSuite } from '../../src/evaluation/runner.js';
import { createEvaluationReport, summarizeEvaluationRuns } from '../../src/evaluation/report.js';
import { requireContent } from '../../src/evaluation/checks.js';

import type {
    EvaluationCase,
    EvaluationMetadata,
    EvaluationRun,
} from '../../src/evaluation/types.js';

import type {
    AgentRunner,
    AgentResult,
} from '../../src/core/agent.js';

function createCase(id: string): EvaluationCase {
    return {
        id,
        name: `Task ${id}`,
        messages: [
            {
                role: 'user',
                content: `Task ${id}`,
            },
        ],
        checks: [
            requireContent('ok'),
        ],
    };
}

function createOutput(content = 'ok'): AgentResult {
    return {
        content,
        messages: [],
    };
}

function createAgent() {
    const run = vi.fn<AgentRunner['run']>();
    const agent: AgentRunner = { run };

    return { agent, run };
}

describe('runEvaluationSuite', () => {
    it('按顺序执行，验收失败和执行异常不阻断后续任务', async () => {
        const { agent, run } = createAgent();

        run
            .mockResolvedValueOnce(createOutput())
            .mockResolvedValueOnce(createOutput('wrong'))
            .mockRejectedValueOnce(new Error('failed'))
            .mockResolvedValueOnce(createOutput());

        const cases = ['a', 'b', 'c', 'd'].map(createCase);

        const results = await runEvaluationSuite(
            agent,
            cases,
        );

        expect(
            results.map(({ result }) => ({
                id: result.caseId,
                status: result.status,
                passed: result.passed,
            })),
        ).toEqual([
            { id: 'a', status: 'completed', passed: true },
            { id: 'b', status: 'completed', passed: false },
            { id: 'c', status: 'execution_error', passed: false },
            { id: 'd', status: 'completed', passed: true },
        ]);

        expect(
            run.mock.calls.map(([messages]) =>
                messages[0]?.content,
            ),
        ).toEqual([
            'Task a',
            'Task b',
            'Task c',
            'Task d',
        ]);
    });

    it('空 Dataset 返回空数组', async () => {
        const { agent, run } = createAgent();

        expect(
            await runEvaluationSuite(agent, []),
        ).toEqual([]);

        expect(run).not.toHaveBeenCalled();
    });

    it('空 Dataset 也检查外部取消状态', async () => {
        const { agent, run } = createAgent();

        const controller = new AbortController();
        const reason = new Error('Cancelled');

        controller.abort(reason);

        await expect(
            runEvaluationSuite(agent, [], {
                signal: controller.signal,
            }),
        ).rejects.toBe(reason);

        expect(run).not.toHaveBeenCalled();
    });

    it('取消后不执行剩余任务', async () => {
        const { agent, run } = createAgent();

        const controller = new AbortController();
        const reason = new Error('Cancelled');

        run.mockImplementation(async () => {
            controller.abort(reason);

            return createOutput();
        });

        await expect(
            runEvaluationSuite(
                agent,
                [createCase('a'), createCase('b')],
                { signal: controller.signal },
            ),
        ).rejects.toBe(reason);

        expect(run).toHaveBeenCalledTimes(1);
    });

    it('Evaluator 异常直接传播并停止后续任务', async () => {
        const { agent, run } = createAgent();

        run.mockResolvedValue(createOutput());

        const error = new Error('Broken evaluator');

        const invalidCase: EvaluationCase = {
            ...createCase('a'),
            checks: [
                {
                    name: '异常检查',
                    evaluate: () => {
                        throw error;
                    },
                },
            ],
        };

        await expect(
            runEvaluationSuite(agent, [
                invalidCase,
                createCase('b'),
            ]),
        ).rejects.toBe(error);

        expect(run).toHaveBeenCalledTimes(1);
    });
});

describe('summarizeEvaluationRuns', () => {
    const runs: EvaluationRun[] = [
        {
            durationMs: 100,
            result: {
                caseId: 'a',
                status: 'completed',
                passed: true,
                score: 1,
                output: createOutput(),
                checkResults: [
                    { name: 'check1', passed: true },
                ],
            },
        },
        {
            durationMs: 200,
            result: {
                caseId: 'b',
                status: 'completed',
                passed: false,
                score: 0.5,
                output: createOutput(),
                checkResults: [
                    { name: 'check1', passed: true },
                    {
                        name: 'check2',
                        passed: false,
                        reason: 'missing evidence',
                    },
                ],
            },
        },
        {
            durationMs: 300,
            result: {
                caseId: 'c',
                status: 'execution_error',
                passed: false,
                error: 'timeout',
            },
        },
    ];

    it('正确汇总混合结果并保留计算精度', () => {
        expect(
            summarizeEvaluationRuns(runs),
        ).toEqual({
            total: 3,
            completed: 2,
            passed: 1,
            checkFailed: 1,
            executionErrors: 1,
            passRate: 1 / 3,
            averageScore: 0.5,
            averageDurationMs: 200,
            totalDurationMs: 600,
        });
    });

    it('全部执行异常时综合得分为 0', () => {
        const failedRuns = runs.filter(
            run => run.result.status === 'execution_error',
        );

        expect(
            summarizeEvaluationRuns(failedRuns),
        ).toEqual({
            total: 1,
            completed: 0,
            passed: 0,
            checkFailed: 0,
            executionErrors: 1,
            passRate: 0,
            averageScore: 0,
            averageDurationMs: 300,
            totalDurationMs: 300,
        });
    });

    it('空评测结果不产生 NaN', () => {
        expect(
            summarizeEvaluationRuns([]),
        ).toEqual({
            total: 0,
            completed: 0,
            passed: 0,
            checkFailed: 0,
            executionErrors: 0,
            passRate: null,
            averageScore: null,
            averageDurationMs: null,
            totalDurationMs: 0,
        });
    });
});

describe('createEvaluationReport', () => {
    function createMetadata(): EvaluationMetadata {
        return {
            schemaVersion: 1,
            createdAt: '2026-12-22T08:00:00.000Z',
            modelId: 'test-model',
            runtime: 'graph',
            ruleVersion: 'v1',
            codeVersion: 'test-commit',
            evaluationOptions: {
                maxIterations: 18,
                llmTimeoutMs: 180_000,
                llmMaxRetries: 2,
                toolTimeoutMs: 10_000,
                initialActiveTools: ['read_file'],
                reserveFinalIteration: false,
                streamingEnabled: false,
                context: {
                    contextWindow: 327680,
                    reservedOutputTokens: 40960,
                    safetyMargin: 20480,
                    maxToolOutputLength: 8192,
                    maxToolContentLength: 4096,
                },
            },
        };
    }

    function createRun() {
        return {
            durationMs: 100,
            result: {
                caseId: 'direct-answer',
                status: 'completed',
                passed: true,
                score: 1,
                output: {
                    content: '42',
                    messages: [
                        {
                            role: 'assistant',
                            content: '42',
                        },
                    ],
                    iterations: 1,
                    toolCalls: 0,
                },
                checkResults: [
                    {
                        name: '正确答案',
                        passed: true,
                    },
                ],
            },
        } satisfies EvaluationRun;
    }

    it('正常创建完整评测报告', () => {
        const metadata = createMetadata();
        const runs = [createRun()];

        const report = createEvaluationReport(
            metadata,
            runs,
        );

        expect(report.metadata).toEqual(metadata);
        expect(report.runs).toEqual(runs);
        expect(report.summary.total).toBe(1);
        expect(report.summary.passed).toBe(1);
        expect(report.summary.passRate).toBe(1);
    });

    it('支持空评测结果', () => {
        const report = createEvaluationReport(
            createMetadata(),
            [],
        );

        expect(report.runs).toEqual([]);
        expect(report.summary.total).toBe(0);
        expect(report.summary.passRate).toBeNull();
    });

    it('修改原始 metadata 不影响报告', () => {
        const metadata = createMetadata();
        const original = structuredClone(metadata);

        const report = createEvaluationReport(
            metadata,
            [],
        );

        metadata.modelId = 'another-model';
        metadata.evaluationOptions.maxIterations = 100;
        metadata.evaluationOptions.context.contextWindow = 4096;

        expect(report.metadata).toEqual(original);
    });

    it('修改原始 runs 及嵌套消息不影响报告', () => {
        const run = createRun();
        const runs = [run];
        const original = structuredClone(runs);

        const report = createEvaluationReport(
            createMetadata(),
            runs,
        );

        run.durationMs = 999;
        run.result.output.content = 'wrong answer';
        run.result.output.messages[0]!.content = 'modified';
        runs.push(createRun());

        expect(report.runs).toEqual(original);
        expect(report.summary.total).toBe(1);
        expect(report.summary.totalDurationMs).toBe(100);
    });
});