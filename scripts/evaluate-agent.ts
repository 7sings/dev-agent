import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import { LLMClient } from '../src/core/llm.js';
import { GraphAgentRuntime } from '../src/core/graph-agent.js';
import type { AgentRunner } from '../src/core/agent.js';
import { buildSystemPrompt } from '../src/core/system-prompt.js';

import { createEvaluationCases } from '../src/evaluation/dataset.js';
import { runEvaluationSuite } from '../src/evaluation/runner.js';
import { createEvaluationReport } from '../src/evaluation/report.js';
import { saveEvaluationReport } from '../src/evaluation/persistence.js';
import type {
    EvaluationMetadata,
    EvaluationSummary,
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

async function main(): Promise<void> {
    const {
        LLM_API_KEY,
        LLM_BASE_URL,
        LLM_MODEL,
    } = process.env;

    if (!LLM_API_KEY || !LLM_BASE_URL || !LLM_MODEL) {
        throw new Error('Missing LLM configuration');
    }

    const llm = new LLMClient({
        apiKey: LLM_API_KEY,
        baseURL: LLM_BASE_URL,
        model: LLM_MODEL,
    });

    const { registry, skills, close } = await createEvaluationTools();

    try {
        const systemPrompt = buildSystemPrompt(
            BASE_PROMPT,
            skills.list(),
        );

        const cases = createEvaluationCases(systemPrompt);
        const options = createEvaluationAgentOptions();

        // 创建独立的评测 Runtime
        const agents: Array<{
            name: 'graph';
            agent: AgentRunner;
        }> = [
                {
                    name: 'graph',
                    agent: new GraphAgentRuntime(
                        llm,
                        registry,
                        createContextManager(),
                    ),
                },
            ];

        const summaries: Array<
            EvaluationSummary & { runtime: string }
        > = [];

        console.log(`[Evaluation] Model: ${LLM_MODEL}`);
        console.log(`[Evaluation] Cases: ${cases.length}`);
        const codeVersion = getCodeVersion();

        const createdAt = new Date().toISOString();

        const experimentId =
            `${createdAt.replace(/:/g, '-')}-${randomUUID()}`;
        for (const { name, agent } of agents) {
            console.log(`\n===== ${name} =====\n`);

            const runs = await runEvaluationSuite(
                agent,
                cases,
                options,
            );

            const runtime = name;

            const metadata: EvaluationMetadata = {
                schemaVersion: 1,
                createdAt,
                modelId: LLM_MODEL,
                runtime,
                evaluationOptions: EVALUATION_OPTIONS,
                ruleVersion: RULE_VERSION,
                codeVersion,
            };

            const report = createEvaluationReport(
                metadata,
                runs,
            );

            const reportPath = resolve(
                'evaluation-results',
                `${experimentId}-${runtime}.json`,
            );

            await saveEvaluationReport(reportPath, report);

            console.log(`[Evaluation] Report saved: ${reportPath}`);

            // 每个 Case 的运行情况
            console.table(
                runs.map(({ result, durationMs }) => ({
                    case: result.caseId,
                    status: result.status,
                    passed: result.passed,
                    score:
                        result.status === 'completed'
                            ? result.score
                            : null,
                    iterations:
                        result.status === 'completed'
                            ? result.output.iterations
                            : null,
                    toolCalls:
                        result.status === 'completed'
                            ? result.output.toolCalls
                            : null,
                    durationMs: Math.round(durationMs),
                })),
            );

            // 输出失败原因，便于诊断
            for (const { result } of runs) {
                if (result.status === 'execution_error') {
                    console.error(
                        `[Execution Error] ${result.caseId}: ${result.error}`,
                    );

                    continue;
                }

                for (const check of result.checkResults) {
                    if (!check.passed) {
                        console.error(
                            `[Check Failed] ${result.caseId}: ${check.name} - ${check.reason}`,
                        );
                    }
                }
            }

            summaries.push({
                runtime: name,
                ...report.summary,
            });
        }

        console.log('\n===== Evaluation Summary =====\n');

        console.table(summaries);
    } finally {
        await close();
    }
}

await main();
