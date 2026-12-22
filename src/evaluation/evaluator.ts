import type { AgentResult } from '../core/agent.js';

import type {
    CompletedEvaluation,
    EvaluationCase,
    EvaluationCheckResult,
    EvaluationResult,
} from './types.js';

/**
 * 
1. 如果 checks 为空，抛出异常。
2. 按顺序执行所有 Check。
3. 保存每条 Check 的名称及完整判定结果。
4. 某一条 Check 不通过时，仍然继续执行剩余 Check。
5. 计算 score 和 passed。
6. 返回完整的 completed 结果。
7. 不修改原始输入。
8. 如果评测函数本身抛出异常，暂时向上传播，不将其伪装为 Agent 的答案错误。
 */
export function evaluateResult(
    evaluationCase: EvaluationCase,
    output: AgentResult,
): CompletedEvaluation {
    // TODO
    const { checks, id } = evaluationCase;
    if (!checks.length) {
        throw new Error(`Invalid evaluation case, checks not found!`);
    }
    const checkResults: EvaluationCheckResult[] = [];
    let passedCount = 0;
    for (const check of checks) {
        const { name, evaluate } = check;
        const result = evaluate(output);
        checkResults.push({
            name,
            ...result
        })
        if (result.passed) {
            passedCount++;
        }
    }
    const score = passedCount / checks.length;
    const passed = passedCount === checks.length;

    return {
        caseId: id,
        status: 'completed',
        passed,
        score,
        output,
        checkResults
    }


}