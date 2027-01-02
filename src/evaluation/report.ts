import {
    aggregateRunUsages,
    calculateCost,
    type RunUsageSummary,
} from "../core/usage.js";
import type {
    EvaluationMetadata,
    EvaluationReport,
    EvaluationReportOptions,
    EvaluationRun,
    EvaluationSummary,
} from "./types.js";

export function summarizeEvaluationRuns(
    runs: readonly EvaluationRun[],
): EvaluationSummary {
    let completed = 0, totalPassed = 0, checkFailed = 0, executionErrors = 0, totalDurationMs = 0, totalScore = 0;
    for (const run of runs) {
        const { result, durationMs } = run;
        totalDurationMs += durationMs;
        if (result.status === 'completed') {
            completed++;
            if (result.passed) {
                totalPassed++;
            } else {
                checkFailed++;
            }

            totalScore += result.score;
        } else {
            executionErrors++;
        }

    }

    return {
        total: runs.length,
        completed,
        passed: totalPassed,
        checkFailed,
        executionErrors,
        passRate: runs.length > 0
            ? totalPassed / runs.length
            : null,

        averageScore: runs.length > 0
            ? totalScore / runs.length
            : null,

        averageDurationMs: runs.length > 0
            ? totalDurationMs / runs.length
            : null,
        totalDurationMs: totalDurationMs,
    }
}

export function summarizeEvaluationUsage(
    runs: readonly EvaluationRun[],
): RunUsageSummary {
    const completedUsages = runs
        .filter(run => run.result.status === 'completed')
        .map(run => run.result.status === 'completed' ? run.result.output.usage : undefined);

    return aggregateRunUsages(completedUsages);
}

export function createEvaluationReport(
    metadata: EvaluationMetadata,
    runs: readonly EvaluationRun[],
    options: EvaluationReportOptions = {},
): EvaluationReport {

    const data = structuredClone(metadata);
    const runsData = structuredClone([...runs]);
    const result = summarizeEvaluationRuns(runsData);
    const usage = summarizeEvaluationUsage(runsData);
    const cost = calculateCost(usage, options.pricing);

    return {
        metadata: data,
        runs: runsData,
        summary: result,
        usage,
        cost,
    }
}

