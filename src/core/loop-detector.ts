import canonicalize from 'canonicalize';

export type ToolCallCounts = Record<string, number>;

export type ToolCallCountsUpdate =
    | { type: 'increment'; counts: ToolCallCounts }
    | { type: 'reset' };

export interface DuplicateCheckResult {
    readonly blocked: boolean;
    readonly count: number;
    readonly reason?: string;
}

/**
 * 为工具调用生成规范化签名，屏蔽 JSON 键顺序与空白差异。
 */
export function buildToolCallSignature(
    toolName: string,
    rawArgs: string,
): string {
    let normalized = rawArgs.trim();
    try {
        const parsed: unknown = JSON.parse(rawArgs);
        const canonical = canonicalize(parsed);
        if (canonical !== undefined) {
            normalized = canonical;
        }
    } catch {
        // 非法 JSON 参数回退到去首尾空白的原文，交由后续工具校验处理
    }
    return `${toolName}:${normalized}`;
}

/**
 * 检测同一规范化工具调用是否超过允许的重复次数。
 */
export function checkDuplicateToolCall(
    counts: Readonly<ToolCallCounts>,
    toolName: string,
    signature: string,
    maxRepeated: number,
): DuplicateCheckResult {
    const prev = Object.hasOwn(counts, signature) ? (counts[signature] ?? 0) : 0;
    const next = prev + 1;
    if (next > maxRepeated) {
        return {
            blocked: true,
            count: next,
            reason:
                `Duplicate tool call detected: "${toolName}" was already called ` +
                `${prev} time(s) with identical arguments. ` +
                'Do not repeat the same call; use the previous tool output or adjust your parameters.',
        };
    }
    return {
        blocked: false,
        count: next,
    };
}

export function reduceToolCallCounts(
    current: ToolCallCounts,
    update: ToolCallCountsUpdate,
): ToolCallCounts {
    if (update.type === 'reset') {
        return {};
    }
    const next: ToolCallCounts = { ...current };
    for (const [key, delta] of Object.entries(update.counts)) {
        next[key] = (Object.hasOwn(next, key) ? (next[key] ?? 0) : 0) + delta;
    }
    return next;
}

/**
 * 以固定并发上限执行独立异步任务，按输入顺序返回结果。
 */
export async function runWithConcurrency<T, R>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<R>,
    signal?: AbortSignal,
): Promise<R[]> {
    signal?.throwIfAborted();
    if (items.length === 0) return [];

    const limit = Math.max(1, Math.min(concurrency, items.length));
    const results = new Array<R>(items.length);
    let cursor = 0;

    async function nextWorker(): Promise<void> {
        while (true) {
            signal?.throwIfAborted();
            const index = cursor++;
            if (index >= items.length) return;
            const item = items[index]!;
            results[index] = await worker(item, index);
        }
    }

    await Promise.all(Array.from({ length: limit }, () => nextWorker()));
    signal?.throwIfAborted();
    return results;
}
