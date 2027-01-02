/**
 * 模型效果对比测评脚本
 *
 * 与 scripts/evaluate-agent.ts 的差异：
 * - 评测维度从「Runtime（legacy / graph）」换为「模型」，其余保持一致。
 * - 每个模型独立装配 MCP / Plugin 运行态与 ContextManager，避免外部服务或上下文状态跨模型影响。
 * - 同一份 Dataset、同一 System Prompt、同一 EVALUATION_OPTIONS，
 *   同一 experimentId 保存多份报告，便于横向对比。
 *
 * 用法：
 *   npx tsx scripts/evaluate-models.ts
 *   npx tsx scripts/evaluate-models.ts deepseek-flash deepseek-v4-pro
 *   npx tsx scripts/evaluate-models.ts --cases source-query,skill-use deepseek-flash
 *
 * 依赖 .env 中的 LLM_API_KEY 与 LLM_BASE_URL（模型名由参数或默认常量指定，不读取 LLM_MODEL）。
 * 注意：每个 Case 都会产生真实计费请求；报告含完整消息与源码片段，不要上传。
 */

import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import { LLMClient } from '../src/core/llm.js';
import { GraphAgentRuntime } from '../src/core/graph-agent.js';
import { buildSystemPrompt } from '../src/core/system-prompt.js';
import type { AgentRunner } from '../src/core/agent.js';
import { formatCost } from '../src/core/usage.js';

import { createEvaluationCases } from '../src/evaluation/dataset.js';
import { runEvaluationSuite } from '../src/evaluation/runner.js';
import { createEvaluationReport } from '../src/evaluation/report.js';
import { saveEvaluationReport } from '../src/evaluation/persistence.js';
import type {
    EvaluationCase,
    EvaluationMetadata,
    EvaluationReport,
    EvaluationRun,
} from '../src/evaluation/types.js';

import {
    BASE_PROMPT,
    EVALUATION_OPTIONS,
    RULE_VERSION,
    createContextManager,
    createEvaluationAgentOptions,
    createEvaluationTools,
    getCodeVersion,
} from './evaluation-shared.js';

/** 默认对比的模型；也可用命令行参数覆盖 */
const DEFAULT_MODELS = ['deepseek-flash', 'deepseek-v4-pro'] as const;

interface CliArgs {
    models: string[];
    caseIds: string[] | null;
}

interface ModelOutcome {
    model: string;
    report: EvaluationReport;
    reportPath: string;
}

interface ModelFailure {
    model: string;
    error: string;
}

function dedupe(items: readonly string[]): string[] {
    const result: string[] = [];
    for (const item of items) {
        if (!result.includes(item)) {
            result.push(item);
        }
    }
    return result;
}

function parseCliArgs(argv: readonly string[]): CliArgs {
    const rawModels: string[] = [];
    const rawCaseIds: string[] = [];

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]?.trim();
        if (!arg) continue;

        if (arg === '--cases') {
            const next = argv[++i]?.trim();
            if (!next || next.startsWith('--')) {
                throw new Error('Option --cases requires a comma-separated list of case IDs');
            }
            rawCaseIds.push(...next.split(',').map(s => s.trim()).filter(Boolean));
            continue;
        }

        if (arg.startsWith('--cases=')) {
            const value = arg.slice('--cases='.length).trim();
            if (!value) {
                throw new Error('Option --cases requires a comma-separated list of case IDs');
            }
            rawCaseIds.push(...value.split(',').map(s => s.trim()).filter(Boolean));
            continue;
        }

        if (arg.startsWith('--')) {
            throw new Error(`Unknown option: ${arg}`);
        }

        rawModels.push(arg);
    }

    const models = dedupe(rawModels.length > 0 ? rawModels : DEFAULT_MODELS);
    const caseIds = rawCaseIds.length > 0 ? dedupe(rawCaseIds) : null;

    return { models, caseIds };
}

function selectCases(
    allCases: readonly EvaluationCase[],
    caseIds: readonly string[] | null,
): EvaluationCase[] {
    if (!caseIds) return [...allCases];

    const byId = new Map(allCases.map(item => [item.id, item]));
    const unknown = caseIds.filter(id => !byId.has(id));
    if (unknown.length > 0) {
        const available = allCases.map(item => item.id).join(', ');
        throw new Error(
            `Unknown case ID(s): ${unknown.join(', ')}. Available: ${available}`,
        );
    }

    return caseIds.map(id => byId.get(id)!);
}

/** 模型名转成文件名片段，避免斜杠等字符影响报告路径 */
function toFileSegment(value: string): string {
    const cleaned = value.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
    return cleaned || 'model';
}

function printModelRuns(model: string, runs: readonly EvaluationRun[]): void {
    console.log(`\n===== ${model} =====\n`);

    console.table(
        runs.map(({ result, durationMs }) => ({
            case: result.caseId,
            status: result.status,
            passed:
                result.status === 'completed'
                    ? result.passed
                    : false,
            score:
                result.status === 'completed'
                    ? result.score
                    : null,
            iterations:
                result.status === 'completed'
                    ? result.output.iterations ?? null
                    : null,
            toolCalls:
                result.status === 'completed'
                    ? result.output.toolCalls ?? null
                    : null,
            promptTokens:
                result.status === 'completed'
                    ? result.output.usage?.promptTokens ?? null
                    : null,
            completionTokens:
                result.status === 'completed'
                    ? result.output.usage?.completionTokens ?? null
                    : null,
            totalTokens:
                result.status === 'completed'
                    ? result.output.usage?.totalTokens ?? null
                    : null,
            estInputTokens:
                result.status === 'completed'
                    ? result.output.usage?.estimatedInputTokens ?? null
                    : null,
            durationMs: Math.round(durationMs),
        })),
    );

    // 输出失败原因，便于诊断
    for (const { result } of runs) {
        if (result.status === 'execution_error') {
            console.error(
                `[Execution Error] ${model} / ${result.caseId}: ${result.error}`,
            );

            continue;
        }

        result.checkResults.forEach((check, index) => {
            if (!check.passed) {
                console.error(
                    `[Check Failed] ${model} / ${result.caseId} #${index + 1}: ` +
                    `${check.name} - ${check.reason}`,
                );
            }
        });
    }
}

async function evaluateModel(
    model: string,
    modelIndex: number,
    apiKey: string,
    baseURL: string,
    experimentId: string,
    createdAt: string,
    codeVersion: string,
    caseIds: readonly string[] | null,
    signal: AbortSignal,
): Promise<ModelOutcome> {
    signal.throwIfAborted();

    const llm = new LLMClient({ apiKey, baseURL, model });
    const { registry, skills, close } = await createEvaluationTools();

    try {
        signal.throwIfAborted();

        // 同一份 Dataset：System Prompt 来自同一套 BASE_PROMPT + 项目 Skills
        const systemPrompt = buildSystemPrompt(
            BASE_PROMPT,
            skills.list(),
        );
        const cases = selectCases(createEvaluationCases(systemPrompt), caseIds);
        const options = createEvaluationAgentOptions(signal);

        const agent: AgentRunner = new GraphAgentRuntime(
            llm,
            registry,
            createContextManager(),
        );

        const runs = await runEvaluationSuite(
            agent,
            cases,
            options,
        );

        const metadata: EvaluationMetadata = {
            schemaVersion: 1,
            createdAt,
            modelId: model,
            runtime: 'graph',
            evaluationOptions: EVALUATION_OPTIONS,
            ruleVersion: RULE_VERSION,
            codeVersion,
        };

        const report = createEvaluationReport(metadata, runs);

        const ordinal = String(modelIndex + 1).padStart(2, '0');
        const reportPath = resolve(
            'evaluation-results',
            `${experimentId}-${ordinal}-${toFileSegment(model)}.json`,
        );

        await saveEvaluationReport(reportPath, report);

        console.log(`[Evaluation] Report saved: ${reportPath}`);

        printModelRuns(model, runs);

        return { model, report, reportPath };
    } finally {
        await close();
    }
}

function formatRate(rate: number | null): string | null {
    return rate === null
        ? null
        : `${(rate * 100).toFixed(1)}%`;
}

function formatScore(score: number | null): number | null {
    return score === null
        ? null
        : Number(score.toFixed(3));
}

function formatDuration(durationMs: number | null): number | null {
    return durationMs === null
        ? null
        : Math.round(durationMs);
}

function collectCaseIds(
    outcomes: readonly ModelOutcome[],
): string[] {
    const ids: string[] = [];
    for (const { report } of outcomes) {
        for (const { result } of report.runs) {
            if (!ids.includes(result.caseId)) {
                ids.push(result.caseId);
            }
        }
    }
    return ids;
}

function describeRun(
    model: string,
    caseId: string,
    runs: readonly EvaluationRun[],
) {
    const run = runs.find(item => item.result.caseId === caseId);

    if (!run) {
        return {
            case: caseId,
            model,
            status: 'missing',
            passed: null,
            score: null,
            iterations: null,
            toolCalls: null,
            durationMs: null,
        };
    }

    const { result, durationMs } = run;

    if (result.status === 'execution_error') {
        return {
            case: caseId,
            model,
            status: result.status,
            passed: false,
            score: null,
            iterations: null,
            toolCalls: null,
            durationMs: formatDuration(durationMs),
        };
    }

    return {
        case: caseId,
        model,
        status: result.status,
        passed: result.passed,
        score: formatScore(result.score),
        iterations: result.output.iterations ?? null,
        toolCalls: result.output.toolCalls ?? null,
        durationMs: formatDuration(durationMs),
    };
}

function printComparison(
    outcomes: readonly ModelOutcome[],
): void {
    console.log(`\n===== Model Summary (${outcomes.length} models) =====\n`);

    console.table(
        outcomes.map(({ model, report, reportPath }) => {
            const { summary } = report;
            return {
                model,
                total: summary.total,
                completed: summary.completed,
                passed: summary.passed,
                checkFailed: summary.checkFailed,
                executionErrors: summary.executionErrors,
                passRate: formatRate(summary.passRate),
                averageScore: formatScore(summary.averageScore),
                averageDurationMs: formatDuration(summary.averageDurationMs),
                totalDurationMs: formatDuration(summary.totalDurationMs),
                promptTokens: report.usage?.promptTokens ?? null,
                completionTokens: report.usage?.completionTokens ?? null,
                totalTokens: report.usage?.totalTokens ?? null,
                estInputTokens: report.usage?.estimatedInputTokens ?? null,
                cost: formatCost(report.cost),
                report: reportPath,
            };
        }),
    );

    console.log(`\n===== Per-Case Comparison =====\n`);

    const caseIds = collectCaseIds(outcomes);

    console.table(
        caseIds.flatMap(caseId =>
            outcomes.map(({ model, report }) =>
                describeRun(model, caseId, report.runs),
            ),
        ),
    );

    if (outcomes.length === 2) {
        const [first, second] = outcomes;
        if (first && second) {
            console.log(
                `\n===== Delta (${second.model} - ${first.model}) =====\n`,
            );

            const rows = caseIds.map(caseId => {
                const a = describeRun(first.model, caseId, first.report.runs);
                const b = describeRun(second.model, caseId, second.report.runs);

                const scoreDelta =
                    a.score !== null && b.score !== null
                        ? Number((b.score - a.score).toFixed(3))
                        : null;

                const durationDeltaMs =
                    a.durationMs !== null && b.durationMs !== null
                        ? b.durationMs - a.durationMs
                        : null;

                const iterationsDelta =
                    a.iterations !== null && b.iterations !== null
                        ? b.iterations - a.iterations
                        : null;

                const toolCallsDelta =
                    a.toolCalls !== null && b.toolCalls !== null
                        ? b.toolCalls - a.toolCalls
                        : null;

                return {
                    case: caseId,
                    scoreDelta,
                    passedDelta:
                        a.passed !== null && b.passed !== null
                            ? Number(b.passed) - Number(a.passed)
                            : null,
                    iterationsDelta,
                    toolCallsDelta,
                    durationDeltaMs,
                };
            });

            console.table(rows);
        }
    }
}

async function main(): Promise<void> {
    const { LLM_API_KEY, LLM_BASE_URL } = process.env;

    if (!LLM_API_KEY || !LLM_BASE_URL) {
        throw new Error(
            'Missing LLM configuration: LLM_API_KEY / LLM_BASE_URL',
        );
    }

    const { models, caseIds } = parseCliArgs(process.argv.slice(2));

    const codeVersion = getCodeVersion();
    const createdAt = new Date().toISOString();
    const experimentId =
        `${createdAt.replace(/:/g, '-')}-${randomUUID()}`;

    console.log(`[Evaluation] Experiment: ${experimentId}`);
    console.log(`[Evaluation] Models: ${models.join(', ')}`);
    if (caseIds) {
        console.log(`[Evaluation] Cases filter: ${caseIds.join(', ')}`);
    }

    const controller = new AbortController();
    const onSignal = (sig: NodeJS.Signals) => {
        if (controller.signal.aborted) {
            console.error(`\n[Evaluation] Received ${sig} again, forcing exit.`);
            process.exit(130);
        }
        console.warn(
            `\n[Evaluation] Received ${sig}, aborting gracefully (cleaning up MCP/Plugin)...`,
        );
        controller.abort(new Error(`Interrupted by ${sig}`));
    };

    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    const outcomes: ModelOutcome[] = [];
    const failures: ModelFailure[] = [];

    try {
        for (const [index, model] of models.entries()) {
            if (controller.signal.aborted) break;

            const startedAt = performance.now();

            try {
                const outcome = await evaluateModel(
                    model,
                    index,
                    LLM_API_KEY,
                    LLM_BASE_URL,
                    experimentId,
                    createdAt,
                    codeVersion,
                    caseIds,
                    controller.signal,
                );

                outcomes.push(outcome);

                console.log(
                    `[Evaluation] ${model} finished in ` +
                    `${Math.round(performance.now() - startedAt)} ms`,
                );
            } catch (error: unknown) {
                const message = error instanceof Error
                    ? error.message
                    : String(error);

                failures.push({ model, error: message });
                console.error(`[Evaluation] ${model} aborted: ${message}`);

                if (controller.signal.aborted) break;
            }
        }
    } finally {
        process.off('SIGINT', onSignal);
        process.off('SIGTERM', onSignal);
    }

    if (failures.length > 0) {
        console.error('\n===== Aborted Models =====\n');
        console.table(failures);
        process.exitCode = controller.signal.aborted ? 130 : 1;
    }

    if (controller.signal.aborted) {
        process.exitCode = 130;
    }

    if (outcomes.length === 0) {
        console.error('\n[Evaluation] No model finished the suite.');
        return;
    }

    const hasExecutionErrors = outcomes.some(
        ({ report }) => report.summary.executionErrors > 0,
    );
    if (hasExecutionErrors && !process.exitCode) {
        process.exitCode = 1;
    }

    printComparison(outcomes);
}

await main().catch((error: unknown) => {
    console.error(
        '[Evaluation] Fatal:',
        error instanceof Error ? error.message : String(error),
    );
    process.exitCode = 1;
});
