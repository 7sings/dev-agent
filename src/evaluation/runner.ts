import type {
    AgentRunner,
    AgentOptions,
    AgentResult,
} from '../core/agent.js';

import type {
    EvaluationCase,
    EvaluationRun,
    FailedEvaluation,
} from './types.js';

import { evaluateResult } from './evaluator.js';

export async function runEvaluationCase(
    agent: AgentRunner,
    evaluationCase: EvaluationCase,
    options: AgentOptions = {},
): Promise<EvaluationRun> {
    options.signal?.throwIfAborted();
    const { messages, checks, id } = evaluationCase;
    if (!checks.length) {
        throw new Error(`Invalid evaluation case!`);
    }
    let output: AgentResult;
    const input = structuredClone([...messages]);

    const startedAt = performance.now();
    try {
        output = await agent.run(input, options);
        options.signal?.throwIfAborted();
    } catch (error: unknown) {
        // 检查外部取消
        // 记录 Agent 执行异常并返回
        options.signal?.throwIfAborted();
        const result: FailedEvaluation = {
            error: error instanceof Error
                ? error.message
                : String(error),
            status: 'execution_error',
            caseId: id,
            passed: false

        }
        return {
            result,
            durationMs: performance.now() - startedAt
        }
    }

    const durationMs = performance.now() - startedAt;

    // 在 try/catch 外进行评测
    const result = evaluateResult(evaluationCase, output);

    return {
        durationMs,
        result
    }
}

export async function runEvaluationSuite(
    agent: AgentRunner,
    cases: readonly EvaluationCase[],
    options: AgentOptions = {},
): Promise<EvaluationRun[]> {
    const { signal } = options;
    signal?.throwIfAborted();
    // TODO
    const res: EvaluationRun[] = [];
    for (const evaluationCase of cases) {
        signal?.throwIfAborted();

        const result = await runEvaluationCase(agent, evaluationCase, options);
        signal?.throwIfAborted();

        res.push(result);
    }

    return res;
}