import type {
    ChatCompletion,
    ChatCompletionChunk,
} from 'openai/resources/chat/completions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextManager } from '../../src/core/context-manager.js';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import { HeuristicTokenEstimator } from '../../src/core/token-estimator.js';
import {
    aggregateRunUsages,
    calculateCost,
    formatCost,
    normalizeUsage,
    resolveModelPricing,
    summarizeUsageRecords,
    type ModelPricing,
} from '../../src/core/usage.js';
import { createEvaluationReport } from '../../src/evaluation/report.js';
import { runEvaluationSuite } from '../../src/evaluation/runner.js';
import type { EvaluationCase, EvaluationMetadata } from '../../src/evaluation/types.js';
import { ToolRegistry } from '../../src/tools/registry.js';

afterEach(() => vi.restoreAllMocks());

function createMetadata(modelId = 'test-model'): EvaluationMetadata {
    return {
        schemaVersion: 1,
        createdAt: '2027-01-02T10:00:00.000Z',
        modelId,
        runtime: 'graph',
        ruleVersion: 'day27-e',
        codeVersion: 'test-commit',
        evaluationOptions: {
            maxIterations: 5,
            llmTimeoutMs: 10_000,
            llmMaxRetries: 0,
            toolTimeoutMs: 5_000,
            initialActiveTools: [],
            reserveFinalIteration: false,
            streamingEnabled: false,
            context: {
                contextWindow: 32_768,
                reservedOutputTokens: 4_096,
                safetyMargin: 2_048,
                maxToolOutputLength: 8_192,
                maxToolContentLength: 4_096,
            },
        },
    };
}

describe('normalizeUsage 与用量聚合', () => {
    it('规范化 OpenAI 与 DeepSeek 缓存命中字段，缺失字段保留为 null', () => {
        expect(normalizeUsage({
            prompt_tokens: 120,
            completion_tokens: 30,
            total_tokens: 150,
            prompt_tokens_details: { cached_tokens: 40 },
        })).toEqual({
            promptTokens: 120,
            completionTokens: 30,
            totalTokens: 150,
            cachedPromptTokens: 40,
        });

        expect(normalizeUsage({
            prompt_tokens: 200,
            completion_tokens: 50,
            prompt_cache_hit_tokens: 80,
        })).toEqual({
            promptTokens: 200,
            completionTokens: 50,
            totalTokens: 250,
            cachedPromptTokens: 80,
        });

        expect(normalizeUsage({ prompt_tokens: 100 })).toEqual({
            promptTokens: 100,
            completionTokens: null,
            totalTokens: null,
            cachedPromptTokens: null,
        });

        expect(normalizeUsage(undefined)).toBeNull();
        expect(normalizeUsage({})).toBeNull();
        expect(normalizeUsage({ prompt_tokens: -1 })).toBeNull();
    });

    it('多轮汇总时，只要任一轮缺失实际用量就保留为 null，并与估算输入分列', () => {
        const complete = summarizeUsageRecords([
            {
                usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120, cachedPromptTokens: 30 },
                estimatedInputTokens: 110,
            },
            {
                usage: { promptTokens: 150, completionTokens: 40, totalTokens: 190, cachedPromptTokens: null },
                estimatedInputTokens: 160,
            },
        ]);

        expect(complete).toEqual({
            calls: 2,
            reportedCalls: 2,
            missingCalls: 0,
            promptTokens: 250,
            completionTokens: 60,
            totalTokens: 310,
            cachedPromptTokens: 30,
            estimatedInputTokens: 270,
        });

        const partial = summarizeUsageRecords([
            {
                usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120, cachedPromptTokens: null },
                estimatedInputTokens: 105,
            },
            {
                usage: null,
                estimatedInputTokens: 140,
            },
        ]);

        expect(partial).toEqual({
            calls: 2,
            reportedCalls: 1,
            missingCalls: 1,
            promptTokens: null,
            completionTokens: null,
            totalTokens: null,
            cachedPromptTokens: null,
            estimatedInputTokens: 245,
        });
    });

    it('仅在已知合法单价且实际用量完整时折算成本，支持缓存命中折扣', () => {
        const pricing: ModelPricing = {
            currency: 'USD',
            unitTokens: 1_000_000,
            inputPerUnit: 2,
            cachedInputPerUnit: 0.5,
            outputPerUnit: 8,
        };

        const cost = calculateCost(
            { promptTokens: 1_000_000, completionTokens: 500_000, cachedPromptTokens: 400_000 },
            pricing,
        );
        expect(cost).not.toBeNull();
        // input: 0.6M * 2 + 0.4M * 0.5 = 1.4; output: 0.5M * 8 = 4.0
        expect(cost!.inputCost).toBeCloseTo(1.4, 8);
        expect(cost!.outputCost).toBeCloseTo(4.0, 8);
        expect(cost!.totalCost).toBeCloseTo(5.4, 8);
        expect(formatCost(cost)).toBe('USD 5.400000');

        // 未知价格或缺失用量时返回 null
        expect(calculateCost({ promptTokens: 100, completionTokens: 50, cachedPromptTokens: null })).toBeNull();
        expect(calculateCost({ promptTokens: null, completionTokens: 50, cachedPromptTokens: null }, pricing)).toBeNull();
        expect(formatCost(null)).toBe('-');

        expect(resolveModelPricing('demo-model', { 'demo-model': pricing })).toEqual(pricing);
        expect(resolveModelPricing('unknown-model', { 'demo-model': pricing })).toBeUndefined();
    });

    it('aggregateRunUsages 在存在缺失 Run 时将实际汇总保留为 null', () => {
        const a = summarizeUsageRecords([
            {
                usage: { promptTokens: 50, completionTokens: 10, totalTokens: 60, cachedPromptTokens: null },
                estimatedInputTokens: 55,
            },
        ]);
        const aggregated = aggregateRunUsages([a, undefined]);
        expect(aggregated.calls).toBe(1);
        expect(aggregated.promptTokens).toBeNull();
        expect(aggregated.estimatedInputTokens).toBe(55);
    });
});

describe('LLMClient 与评测报告 Usage 端到端', () => {
    it('complete 与 streamComplete 都能回传供应商实际 usage，流式按需传 include_usage', async () => {
        const llm = new LLMClient({ apiKey: 'k', baseURL: 'https://example.invalid', model: 'm' });
        const create = vi.fn();
        Object.assign(llm, { client: { chat: { completions: { create } } } });

        // 1. 非流式 complete
        const completion: Partial<ChatCompletion> = {
            choices: [{
                index: 0,
                finish_reason: 'stop',
                logprobs: null,
                message: { role: 'assistant', content: 'hi', refusal: null },
            }],
            usage: { prompt_tokens: 42, completion_tokens: 8, total_tokens: 50 },
        };
        create.mockResolvedValueOnce(completion);

        const onCompleteUsage = vi.fn();
        await llm.complete({ messages: [{ role: 'user', content: 'hi' }], onUsage: onCompleteUsage });
        expect(onCompleteUsage).toHaveBeenCalledWith({
            promptTokens: 42,
            completionTokens: 8,
            totalTokens: 50,
            cachedPromptTokens: null,
        });

        // 2. 流式 streamComplete（携带末尾 usage-only chunk）
        async function* stream(): AsyncGenerator<ChatCompletionChunk> {
            yield {
                id: 'c1',
                object: 'chat.completion.chunk',
                created: 0,
                model: 'm',
                choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }],
            };
            yield {
                id: 'c2',
                object: 'chat.completion.chunk',
                created: 0,
                model: 'm',
                choices: [],
                usage: { prompt_tokens: 60, completion_tokens: 15, total_tokens: 75 },
            };
        }
        create.mockResolvedValueOnce(stream());

        const onStreamUsage = vi.fn();
        const msg = await llm.streamComplete({
            messages: [{ role: 'user', content: 'hi' }],
            onUsage: onStreamUsage,
        });
        expect(msg.content).toBe('ok');
        expect(create).toHaveBeenLastCalledWith(
            expect.objectContaining({
                stream: true,
                stream_options: { include_usage: true },
            }),
            expect.any(Object),
        );
        expect(onStreamUsage).toHaveBeenCalledWith({
            promptTokens: 60,
            completionTokens: 15,
            totalTokens: 75,
            cachedPromptTokens: null,
        });
    });

    it('固定样本评测报告区分实际用量与估算，未知单价或缺失用量保留为 null', async () => {
        const cases: EvaluationCase[] = [
            {
                id: 'case-1',
                name: '样本 1',
                messages: [{ role: 'user', content: '1 + 1 = ?' }],
                checks: [{
                    name: 'exact',
                    evaluate: out => out.content === '2' ? { passed: true } : { passed: false, reason: 'mismatch' },
                }],
            },
            {
                id: 'case-2',
                name: '样本 2',
                messages: [{ role: 'user', content: '2 + 2 = ?' }],
                checks: [{
                    name: 'exact',
                    evaluate: out => out.content === '4' ? { passed: true } : { passed: false, reason: 'mismatch' },
                }],
            },
        ];

        const llm = new LLMClient({ apiKey: 'k', baseURL: 'https://example.invalid', model: 'known-model' });
        const create = vi.fn()
            .mockResolvedValueOnce({
                choices: [{ index: 0, finish_reason: 'stop', logprobs: null, message: { role: 'assistant', content: '2', refusal: null } }],
                usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
            })
            .mockResolvedValueOnce({
                choices: [{ index: 0, finish_reason: 'stop', logprobs: null, message: { role: 'assistant', content: '4', refusal: null } }],
                usage: { prompt_tokens: 200, completion_tokens: 20, total_tokens: 220 },
            });
        Object.assign(llm, { client: { chat: { completions: { create } } } });

        const contextManager = new ContextManager(new HeuristicTokenEstimator(), {
            contextWindow: 32_768,
            reservedOutputTokens: 4_096,
            safetyMargin: 2_048,
        });
        const agent = new GraphAgentRuntime(llm, new ToolRegistry(), contextManager);
        const runs = await runEvaluationSuite(agent, cases, { maxIterations: 3 });

        const pricing: ModelPricing = {
            currency: 'USD',
            unitTokens: 1_000_000,
            inputPerUnit: 1,
            outputPerUnit: 4,
        };
        const pricedReport = createEvaluationReport(createMetadata('known-model'), runs, { pricing });
        expect(pricedReport.usage).toMatchObject({
            calls: 2,
            reportedCalls: 2,
            missingCalls: 0,
            promptTokens: 300,
            completionTokens: 30,
            totalTokens: 330,
        });
        expect(pricedReport.usage?.estimatedInputTokens).toBeGreaterThan(0);
        expect(pricedReport.cost?.totalCost).toBeCloseTo(0.00042, 8);

        // 未传价格时成本保留为 null
        const unpricedReport = createEvaluationReport(createMetadata('unknown-model'), runs);
        expect(unpricedReport.cost).toBeNull();

        // 供应商未返回 usage 时，实际用量为 null，估算仍独立保留
        const createNoUsage = vi.fn()
            .mockResolvedValueOnce({
                choices: [{ index: 0, finish_reason: 'stop', logprobs: null, message: { role: 'assistant', content: '2', refusal: null } }],
            })
            .mockResolvedValueOnce({
                choices: [{ index: 0, finish_reason: 'stop', logprobs: null, message: { role: 'assistant', content: '4', refusal: null } }],
            });
        Object.assign(llm, { client: { chat: { completions: { create: createNoUsage } } } });
        const missingRuns = await runEvaluationSuite(agent, cases, { maxIterations: 3 });
        const missingReport = createEvaluationReport(createMetadata('known-model'), missingRuns, { pricing });
        expect(missingReport.usage?.promptTokens).toBeNull();
        expect(missingReport.usage?.completionTokens).toBeNull();
        expect(missingReport.usage?.totalTokens).toBeNull();
        expect(missingReport.cost).toBeNull();
    });
});
