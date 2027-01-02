import type { ChatCompletionMessage } from 'openai/resources/chat/completions';

const messageUsageMap = new WeakMap<ChatCompletionMessage, TokenUsage>();

export function attachMessageUsage(
    message: ChatCompletionMessage,
    usage: TokenUsage,
): void {
    messageUsageMap.set(message, usage);
}

export function getMessageUsage(
    message: ChatCompletionMessage,
): TokenUsage | null {
    return messageUsageMap.get(message) ?? null;
}

export interface TokenUsage {
    /** 供应商返回的实际输入 token；缺失时为 null（未知） */
    readonly promptTokens: number | null;
    /** 供应商返回的实际输出 token；缺失时为 null（未知） */
    readonly completionTokens: number | null;
    /** 供应商返回的实际总 token；缺失时为 null（未知） */
    readonly totalTokens: number | null;
    /** 缓存命中输入 token（如 cached_tokens / prompt_cache_hit_tokens），无则为 null */
    readonly cachedPromptTokens: number | null;
}

export interface UsageRecord {
    readonly usage: TokenUsage | null;
    /** ContextManager 启发式估算输入 token（与实际用量严格分列） */
    readonly estimatedInputTokens: number | null;
}

export interface RunUsageSummary {
    /** 模型调用总次数 */
    readonly calls: number;
    /** 返回了实际用量的调用次数 */
    readonly reportedCalls: number;
    /** 缺失实际用量的调用次数 */
    readonly missingCalls: number;
    /** 仅当所有调用均返回对应字段时给出精确汇总，否则保留为 null（未知） */
    readonly promptTokens: number | null;
    readonly completionTokens: number | null;
    readonly totalTokens: number | null;
    readonly cachedPromptTokens: number | null;
    /** 启发式估算的累计输入 token（与实际 promptTokens 分列） */
    readonly estimatedInputTokens: number | null;
}

export interface ModelPricing {
    /** 币种，例如 'USD' 或 'CNY' */
    readonly currency: string;
    /** 单价计量单位，例如 1_000_000（每百万 token） */
    readonly unitTokens: number;
    /** 每 unitTokens 输入价格 */
    readonly inputPerUnit: number;
    /** 每 unitTokens 缓存命中输入价格（可选；未设置时按 inputPerUnit 计） */
    readonly cachedInputPerUnit?: number;
    /** 每 unitTokens 输出价格 */
    readonly outputPerUnit: number;
}

export interface CostSummary {
    readonly currency: string;
    readonly unitTokens: number;
    readonly inputCost: number;
    readonly outputCost: number;
    readonly totalCost: number;
}

function asNonNegativeNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value
        : null;
}

/**
 * 将 OpenAI / DeepSeek 兼容响应中的 usage 规范化为 TokenUsage。
 * 缺失字段保留为 null，不以 0 冒充；全部核心字段均缺失时返回 null。
 */
export function normalizeUsage(raw: unknown): TokenUsage | null {
    if (typeof raw !== 'object' || raw === null) {
        return null;
    }

    const record = raw as Record<string, unknown>;
    const promptTokens = asNonNegativeNumber(record['prompt_tokens']);
    const completionTokens = asNonNegativeNumber(record['completion_tokens']);
    const rawTotal = asNonNegativeNumber(record['total_tokens']);
    const totalTokens = rawTotal !== null
        ? rawTotal
        : promptTokens !== null && completionTokens !== null
            ? promptTokens + completionTokens
            : null;

    if (promptTokens === null && completionTokens === null && totalTokens === null) {
        return null;
    }

    const details = record['prompt_tokens_details'];
    const detailsCached = typeof details === 'object' && details !== null
        ? asNonNegativeNumber((details as Record<string, unknown>)['cached_tokens'])
        : null;
    const deepseekCached = asNonNegativeNumber(record['prompt_cache_hit_tokens']);
    const cachedPromptTokens = detailsCached ?? deepseekCached;

    return {
        promptTokens,
        completionTokens,
        totalTokens,
        cachedPromptTokens,
    };
}

function sumNullableStrict(values: readonly (number | null)[]): number | null {
    if (values.length === 0) return null;
    let sum = 0;
    for (const value of values) {
        if (value === null) return null;
        sum += value;
    }
    return sum;
}

function sumOptionalAvailable(values: readonly (number | null)[]): number | null {
    let sum = 0;
    let count = 0;
    for (const value of values) {
        if (value !== null) {
            sum += value;
            count++;
        }
    }
    return count > 0 ? sum : null;
}

/**
 * 汇总单次运行的多轮模型调用用量。
 * 任一轮缺失实际字段时，对应汇总保留为 null，避免把部分统计误当全量。
 */
export function summarizeUsageRecords(
    records: readonly UsageRecord[],
): RunUsageSummary {
    const calls = records.length;
    let reportedCalls = 0;
    for (const record of records) {
        if (record.usage !== null) reportedCalls++;
    }
    const missingCalls = calls - reportedCalls;

    const allReported = calls > 0 && missingCalls === 0;
    const promptTokens = allReported
        ? sumNullableStrict(records.map(r => r.usage?.promptTokens ?? null))
        : null;
    const completionTokens = allReported
        ? sumNullableStrict(records.map(r => r.usage?.completionTokens ?? null))
        : null;
    const totalTokens = allReported
        ? sumNullableStrict(records.map(r => r.usage?.totalTokens ?? null))
        : null;
    const cachedPromptTokens = allReported
        ? sumOptionalAvailable(records.map(r => r.usage?.cachedPromptTokens ?? null))
        : null;
    const estimatedInputTokens = sumOptionalAvailable(
        records.map(r => r.estimatedInputTokens),
    );

    return {
        calls,
        reportedCalls,
        missingCalls,
        promptTokens,
        completionTokens,
        totalTokens,
        cachedPromptTokens,
        estimatedInputTokens,
    };
}

/**
 * 跨多个 Run 汇总实际用量与估算输入。
 * 任一 Run 缺失实际用量时，实际汇总字段保留为 null（未知）。
 */
export function aggregateRunUsages(
    usages: readonly (RunUsageSummary | undefined)[],
): RunUsageSummary {
    let calls = 0;
    let reportedCalls = 0;
    let missingCalls = 0;
    let hasUndefinedRun = false;

    const promptList: (number | null)[] = [];
    const completionList: (number | null)[] = [];
    const totalList: (number | null)[] = [];
    const cachedList: (number | null)[] = [];
    const estimatedList: (number | null)[] = [];

    for (const usage of usages) {
        if (!usage) {
            hasUndefinedRun = true;
            continue;
        }
        calls += usage.calls;
        reportedCalls += usage.reportedCalls;
        missingCalls += usage.missingCalls;
        promptList.push(usage.promptTokens);
        completionList.push(usage.completionTokens);
        totalList.push(usage.totalTokens);
        cachedList.push(usage.cachedPromptTokens);
        estimatedList.push(usage.estimatedInputTokens);
    }

    const complete = !hasUndefinedRun && calls > 0 && missingCalls === 0;

    return {
        calls,
        reportedCalls,
        missingCalls,
        promptTokens: complete ? sumNullableStrict(promptList) : null,
        completionTokens: complete ? sumNullableStrict(completionList) : null,
        totalTokens: complete ? sumNullableStrict(totalList) : null,
        cachedPromptTokens: complete ? sumOptionalAvailable(cachedList) : null,
        estimatedInputTokens: sumOptionalAvailable(estimatedList),
    };
}

function isValidPricing(pricing: ModelPricing): boolean {
    if (!pricing.currency.trim()) return false;
    if (!Number.isFinite(pricing.unitTokens) || pricing.unitTokens <= 0) return false;
    if (!Number.isFinite(pricing.inputPerUnit) || pricing.inputPerUnit < 0) return false;
    if (!Number.isFinite(pricing.outputPerUnit) || pricing.outputPerUnit < 0) return false;
    if (
        pricing.cachedInputPerUnit !== undefined &&
        (!Number.isFinite(pricing.cachedInputPerUnit) || pricing.cachedInputPerUnit < 0)
    ) {
        return false;
    }
    return true;
}

/**
 * 仅在已知合法单价且实际 prompt/completion token 均可用时折算成本；否则返回 null。
 */
export function calculateCost(
    usage: Pick<RunUsageSummary, 'promptTokens' | 'completionTokens' | 'cachedPromptTokens'>,
    pricing?: ModelPricing,
): CostSummary | null {
    if (!pricing || !isValidPricing(pricing)) return null;
    if (usage.promptTokens === null || usage.completionTokens === null) return null;

    const cached = usage.cachedPromptTokens !== null &&
        pricing.cachedInputPerUnit !== undefined
        ? Math.min(usage.cachedPromptTokens, usage.promptTokens)
        : 0;
    const uncachedPrompt = usage.promptTokens - cached;
    const cachedRate = pricing.cachedInputPerUnit ?? pricing.inputPerUnit;

    const inputCost =
        (uncachedPrompt * pricing.inputPerUnit + cached * cachedRate) /
        pricing.unitTokens;
    const outputCost =
        (usage.completionTokens * pricing.outputPerUnit) /
        pricing.unitTokens;

    return {
        currency: pricing.currency,
        unitTokens: pricing.unitTokens,
        inputCost,
        outputCost,
        totalCost: inputCost + outputCost,
    };
}

export function resolveModelPricing(
    modelId: string,
    pricingTable?: Readonly<Record<string, ModelPricing>>,
): ModelPricing | undefined {
    if (!pricingTable || !Object.hasOwn(pricingTable, modelId)) {
        return undefined;
    }
    return pricingTable[modelId];
}

export function formatCost(cost: CostSummary | null | undefined): string {
    if (!cost) return '-';
    return `${cost.currency} ${cost.totalCost.toFixed(6)}`;
}
