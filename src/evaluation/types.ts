import type { AgentResult } from '../core/agent.js';
import type { CostSummary, ModelPricing, RunUsageSummary } from '../core/usage.js';
import type { Message } from '../types.js';

export type CheckVerdict =
    | {
        passed: true;
    }
    | {
        passed: false;
        reason: string;
    };

export interface EvaluationCheck {
    name: string;
    evaluate: (result: AgentResult) => CheckVerdict;
}

export interface EvaluationCase {
    id: string;
    name: string;
    messages: readonly Message[];
    checks: readonly EvaluationCheck[];
}

export type EvaluationCheckResult = CheckVerdict & {
    name: string;
};

export interface CompletedEvaluation {
    caseId: string;
    status: 'completed';
    passed: boolean;
    score: number;
    output: AgentResult;
    checkResults: EvaluationCheckResult[];
}

export interface FailedEvaluation {
    caseId: string;
    status: 'execution_error';
    passed: false;
    error: string;
}

export type EvaluationResult =
    | CompletedEvaluation
    | FailedEvaluation;


export interface EvaluationRun {
    durationMs: number;
    result: EvaluationResult;
}

export interface EvaluationSummary {
    total: number;
    completed: number;
    passed: number;
    checkFailed: number;
    executionErrors: number;

    passRate: number | null;
    averageScore: number | null;
    averageDurationMs: number | null;
    totalDurationMs: number;
}

export interface EvaluationOptions {
    maxIterations: number;
    llmTimeoutMs: number;
    llmMaxRetries: number;
    toolTimeoutMs: number;

    initialActiveTools: readonly string[];

    reserveFinalIteration: boolean;
    streamingEnabled: boolean;

    context: {
        contextWindow: number;
        reservedOutputTokens: number;
        safetyMargin: number;
        maxToolOutputLength: number;
        maxToolContentLength: number;
    };
}

export interface EvaluationMetadata {
    schemaVersion: 1;
    createdAt: string;

    modelId: string;
    runtime: 'legacy' | 'graph';

    evaluationOptions: EvaluationOptions;

    ruleVersion: string;
    codeVersion: string;
}

export interface EvaluationReportOptions {
    pricing?: ModelPricing;
}

export interface EvaluationReport {
    metadata: EvaluationMetadata;
    runs: EvaluationRun[];
    summary: EvaluationSummary;
    /** 供应商实际用量与启发式估算分列；缺失值保留为 null */
    usage?: RunUsageSummary;
    /** 仅在提供已知模型单价且实际用量完整时折算，否则为 null */
    cost?: CostSummary | null;
}