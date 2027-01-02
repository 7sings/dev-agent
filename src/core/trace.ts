import { randomUUID } from 'node:crypto';
import type { AgentEvent } from './agent-events.js';
import {
    summarizeUsageRecords,
    type RunUsageSummary,
    type UsageRecord,
} from './usage.js';

export interface ModelAttemptTrace {
    readonly attempt: number;
    readonly startedAtMs: number;
    readonly endedAtMs?: number;
    readonly durationMs?: number;
    readonly firstTextDeltaMs?: number;
    readonly firstReasoningDeltaMs?: number;
    readonly firstToolDeltaMs?: number;
    readonly firstVisibleLineMs?: number;
    readonly toolDeltaCount: number;
    readonly toolDeltaBytes: number;
    readonly textDeltaCount: number;
    readonly textDeltaBytes: number;
    readonly reasoningDeltaCount: number;
    readonly reasoningDeltaBytes: number;
}

export interface ModelSpanTrace {
    readonly iteration: number;
    readonly startedAtMs: number;
    readonly endedAtMs?: number;
    readonly durationMs?: number;
    readonly hasToolCalls?: boolean;
    readonly retryCount: number;
    readonly firstTextDeltaMs?: number;
    readonly firstToolDeltaMs?: number;
    readonly firstVisibleLineMs?: number;
    readonly attempts: readonly ModelAttemptTrace[];
}

export interface ToolSpanTrace {
    readonly iteration: number;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly source: 'direct' | 'approved';
    readonly startedAtMs: number;
    readonly endedAtMs?: number;
    readonly durationMs?: number;
    readonly success?: boolean;
}

export interface ApprovalSpanTrace {
    readonly taskId: string;
    readonly requestId: string;
    readonly count: number;
    readonly startedAtMs: number;
    readonly endedAtMs?: number;
    readonly durationMs?: number;
    readonly approvedCount?: number;
    readonly rejectedCount?: number;
    readonly status: 'pending' | 'completed' | 'aborted';
}

export interface TraceSummary {
    readonly traceId: string;
    readonly totalDurationMs: number;
    readonly modelDurationMs: number;
    readonly toolDurationMs: number;
    readonly approvalWaitMs: number;
    /** 扣除人工审批等待后的系统执行耗时 */
    readonly activeDurationMs: number;
    readonly modelCalls: number;
    readonly retryCount: number;
    readonly toolCalls: number;
    readonly approvalRounds: number;
    readonly firstToolDeltaMs: number | null;
    readonly firstVisibleLineMs: number | null;
    readonly usage?: RunUsageSummary;
}

export interface AgentTraceSnapshot {
    readonly traceId: string;
    readonly startedAt: string;
    readonly summary: TraceSummary;
    readonly models: readonly ModelSpanTrace[];
    readonly tools: readonly ToolSpanTrace[];
    readonly approvals: readonly ApprovalSpanTrace[];
}

export interface RunTraceOptions {
    traceId?: string;
    now?: () => number;
    startedAt?: string;
}

interface MutableModelAttempt {
    attempt: number;
    startedAtMs: number;
    endedAtMs?: number;
    durationMs?: number;
    firstTextDeltaMs?: number;
    firstReasoningDeltaMs?: number;
    firstToolDeltaMs?: number;
    firstVisibleLineMs?: number;
    toolDeltaCount: number;
    toolDeltaBytes: number;
    textDeltaCount: number;
    textDeltaBytes: number;
    reasoningDeltaCount: number;
    reasoningDeltaBytes: number;
}

interface MutableModelSpan {
    iteration: number;
    startedAtMs: number;
    endedAtMs?: number;
    durationMs?: number;
    hasToolCalls?: boolean;
    retryCount: number;
    firstTextDeltaMs?: number;
    firstToolDeltaMs?: number;
    firstVisibleLineMs?: number;
    attempts: MutableModelAttempt[];
}

interface MutableToolSpan {
    iteration: number;
    toolCallId: string;
    toolName: string;
    source: 'direct' | 'approved';
    startedAtMs: number;
    endedAtMs?: number;
    durationMs?: number;
    success?: boolean;
}

interface MutableApprovalSpan {
    taskId: string;
    requestId: string;
    count: number;
    startedAtMs: number;
    endedAtMs?: number;
    durationMs?: number;
    approvedCount?: number;
    rejectedCount?: number;
    status: 'pending' | 'completed' | 'aborted';
}

function clampDuration(ms: number): number {
    return ms > 0 ? ms : 0;
}

/**
 * 关联单次 Agent 请求中的模型、重试、工具与审批耗时。
 * 仅记录序号、字节数与时间戳，不保存任何原始参数或正文内容。
 */
export class RunTrace {
    readonly traceId: string;
    readonly startedAt: string;
    private readonly now: () => number;
    private readonly originMs: number;
    private finishedAtMs?: number;

    private readonly models: MutableModelSpan[] = [];
    private currentModel?: MutableModelSpan;
    private readonly usageRecords: UsageRecord[] = [];
    private readonly tools: MutableToolSpan[] = [];
    private readonly pendingTools = new Map<string, MutableToolSpan>();
    private readonly approvals: MutableApprovalSpan[] = [];
    private readonly pendingApprovals = new Map<string, MutableApprovalSpan>();

    constructor(options: RunTraceOptions = {}) {
        this.traceId = options.traceId ?? randomUUID();
        this.now = options.now ?? (() => performance.now());
        this.startedAt = options.startedAt ?? new Date().toISOString();
        this.originMs = this.now();
    }

    private elapsed(): number {
        return clampDuration(this.now() - this.originMs);
    }

    private currentAttempt(): MutableModelAttempt | undefined {
        const attempts = this.currentModel?.attempts;
        return attempts ? attempts[attempts.length - 1] : undefined;
    }

    recordEvent(event: AgentEvent): void {
        const ts = this.elapsed();

        switch (event.type) {
            case 'model_start': {
                const attempt: MutableModelAttempt = {
                    attempt: 1,
                    startedAtMs: ts,
                    toolDeltaCount: 0,
                    toolDeltaBytes: 0,
                    textDeltaCount: 0,
                    textDeltaBytes: 0,
                    reasoningDeltaCount: 0,
                    reasoningDeltaBytes: 0,
                };
                const span: MutableModelSpan = {
                    iteration: event.iteration,
                    startedAtMs: ts,
                    retryCount: 0,
                    attempts: [attempt],
                };
                this.models.push(span);
                this.currentModel = span;
                break;
            }

            case 'model_retry': {
                const model = this.currentModel;
                if (!model) break;
                const prev = this.currentAttempt();
                if (prev && prev.endedAtMs === undefined) {
                    prev.endedAtMs = ts;
                    prev.durationMs = clampDuration(ts - prev.startedAtMs);
                }
                model.retryCount++;
                model.attempts.push({
                    attempt: event.attempt,
                    startedAtMs: ts,
                    toolDeltaCount: 0,
                    toolDeltaBytes: 0,
                    textDeltaCount: 0,
                    textDeltaBytes: 0,
                    reasoningDeltaCount: 0,
                    reasoningDeltaBytes: 0,
                });
                break;
            }

            case 'text_delta': {
                const attempt = this.currentAttempt();
                if (!attempt) break;
                if (attempt.firstTextDeltaMs === undefined) {
                    attempt.firstTextDeltaMs = clampDuration(ts - attempt.startedAtMs);
                }
                attempt.textDeltaCount++;
                attempt.textDeltaBytes += Buffer.byteLength(event.delta, 'utf8');
                break;
            }

            case 'reasoning_delta': {
                const attempt = this.currentAttempt();
                if (!attempt) break;
                if (attempt.firstReasoningDeltaMs === undefined) {
                    attempt.firstReasoningDeltaMs = clampDuration(ts - attempt.startedAtMs);
                }
                attempt.reasoningDeltaCount++;
                attempt.reasoningDeltaBytes += Buffer.byteLength(event.delta, 'utf8');
                break;
            }

            case 'tool_call_delta': {
                const attempt = this.currentAttempt();
                if (!attempt) break;
                if (attempt.firstToolDeltaMs === undefined) {
                    attempt.firstToolDeltaMs = clampDuration(ts - attempt.startedAtMs);
                }
                attempt.toolDeltaCount++;
                attempt.toolDeltaBytes += Buffer.byteLength(
                    event.delta.argumentsDelta,
                    'utf8',
                );
                break;
            }

            case 'model_end': {
                const model = this.currentModel;
                if (!model) break;
                const attempt = this.currentAttempt();
                if (attempt && attempt.endedAtMs === undefined) {
                    attempt.endedAtMs = ts;
                    attempt.durationMs = clampDuration(ts - attempt.startedAtMs);
                }
                model.endedAtMs = ts;
                model.durationMs = clampDuration(ts - model.startedAtMs);
                model.hasToolCalls = event.hasToolCalls;
                if (attempt) {
                    model.firstTextDeltaMs = attempt.firstTextDeltaMs;
                    model.firstToolDeltaMs = attempt.firstToolDeltaMs;
                    model.firstVisibleLineMs = attempt.firstVisibleLineMs;
                }
                this.usageRecords.push({
                    usage: event.usage ?? null,
                    estimatedInputTokens: event.estimatedInputTokens ?? null,
                });
                this.currentModel = undefined;
                break;
            }

            case 'tool_start': {
                const span: MutableToolSpan = {
                    iteration: event.iteration,
                    toolCallId: event.toolCallId,
                    toolName: event.toolName,
                    source: event.source,
                    startedAtMs: ts,
                };
                this.tools.push(span);
                this.pendingTools.set(event.toolCallId, span);
                break;
            }

            case 'tool_end': {
                const span = this.pendingTools.get(event.toolCallId);
                if (span) {
                    span.endedAtMs = ts;
                    span.durationMs = clampDuration(event.durationMs);
                    span.success = event.success;
                    this.pendingTools.delete(event.toolCallId);
                } else {
                    const durationMs = clampDuration(event.durationMs);
                    this.tools.push({
                        iteration: event.iteration,
                        toolCallId: event.toolCallId,
                        toolName: event.toolName,
                        source: event.source,
                        startedAtMs: clampDuration(ts - durationMs),
                        endedAtMs: ts,
                        durationMs,
                        success: event.success,
                    });
                }
                break;
            }

            case 'approval_start': {
                const span: MutableApprovalSpan = {
                    taskId: event.taskId,
                    requestId: event.requestId,
                    count: event.count,
                    startedAtMs: ts,
                    status: 'pending',
                };
                this.approvals.push(span);
                this.pendingApprovals.set(event.requestId, span);
                break;
            }

            case 'approval_end': {
                const span = this.pendingApprovals.get(event.requestId);
                if (span) {
                    span.endedAtMs = ts;
                    span.durationMs = clampDuration(event.durationMs);
                    span.approvedCount = event.approvedCount;
                    span.rejectedCount = event.rejectedCount;
                    span.status = event.status;
                    this.pendingApprovals.delete(event.requestId);
                } else {
                    const durationMs = clampDuration(event.durationMs);
                    this.approvals.push({
                        taskId: event.taskId,
                        requestId: event.requestId,
                        count: event.count,
                        startedAtMs: clampDuration(ts - durationMs),
                        endedAtMs: ts,
                        durationMs,
                        approvedCount: event.approvedCount,
                        rejectedCount: event.rejectedCount,
                        status: event.status,
                    });
                }
                break;
            }
        }
    }

    /** 记录当前模型尝试首次向终端输出可见代码行的时间（相对本轮 attempt 起点）。 */
    recordVisibleLine(): void {
        const attempt = this.currentAttempt();
        if (!attempt || attempt.firstVisibleLineMs !== undefined) return;
        attempt.firstVisibleLineMs = clampDuration(this.elapsed() - attempt.startedAtMs);
    }

    finish(): AgentTraceSnapshot {
        if (this.finishedAtMs === undefined) {
            this.finishedAtMs = this.elapsed();
        }
        return this.snapshot();
    }

    snapshot(): AgentTraceSnapshot {
        const totalDurationMs = this.finishedAtMs ?? this.elapsed();
        const modelDurationMs = this.models.reduce(
            (sum, item) => sum + (item.durationMs ?? 0),
            0,
        );
        const toolDurationMs = this.tools.reduce(
            (sum, item) => sum + (item.durationMs ?? 0),
            0,
        );
        const approvalWaitMs = this.approvals.reduce(
            (sum, item) => sum + (item.durationMs ?? 0),
            0,
        );
        const retryCount = this.models.reduce(
            (sum, item) => sum + item.retryCount,
            0,
        );

        let firstToolDeltaMs: number | null = null;
        let firstVisibleLineMs: number | null = null;
        for (const model of this.models) {
            const candidate = model.endedAtMs !== undefined
                ? model
                : model.attempts[model.attempts.length - 1];
            if (firstToolDeltaMs === null && candidate?.firstToolDeltaMs !== undefined) {
                firstToolDeltaMs = candidate.firstToolDeltaMs;
            }
            if (firstVisibleLineMs === null && candidate?.firstVisibleLineMs !== undefined) {
                firstVisibleLineMs = candidate.firstVisibleLineMs;
            }
        }

        const hasUsage = this.usageRecords.some(
            record => record.usage !== null || record.estimatedInputTokens !== null,
        );

        const summary: TraceSummary = {
            traceId: this.traceId,
            totalDurationMs,
            modelDurationMs,
            toolDurationMs,
            approvalWaitMs,
            activeDurationMs: clampDuration(totalDurationMs - approvalWaitMs),
            modelCalls: this.models.length,
            retryCount,
            toolCalls: this.tools.length,
            approvalRounds: this.approvals.length,
            firstToolDeltaMs,
            firstVisibleLineMs,
            ...(hasUsage ? { usage: summarizeUsageRecords(this.usageRecords) } : {}),
        };

        return structuredClone({
            traceId: this.traceId,
            startedAt: this.startedAt,
            summary,
            models: this.models,
            tools: this.tools,
            approvals: this.approvals,
        });
    }
}

export function createRunTrace(options?: RunTraceOptions): RunTrace {
    return new RunTrace(options);
}

function fmtMs(value: number | null | undefined): string {
    return value === null || value === undefined ? '-' : `${Math.round(value)}ms`;
}

export function formatTraceSummary(snapshot: AgentTraceSnapshot): string {
    const { summary } = snapshot;
    const shortId = summary.traceId.slice(0, 8);
    const usagePart = summary.usage
        ? ` | tokens(in=${summary.usage.promptTokens ?? '-'}, ` +
          `out=${summary.usage.completionTokens ?? '-'}, ` +
          `total=${summary.usage.totalTokens ?? '-'}, ` +
          `estIn=${summary.usage.estimatedInputTokens ?? '-'})`
        : '';
    return (
        `[Trace ${shortId}] ` +
        `total=${fmtMs(summary.totalDurationMs)} ` +
        `(active=${fmtMs(summary.activeDurationMs)}, ` +
        `model=${fmtMs(summary.modelDurationMs)}, ` +
        `tool=${fmtMs(summary.toolDurationMs)}, ` +
        `approval=${fmtMs(summary.approvalWaitMs)}) | ` +
        `firstArg=${fmtMs(summary.firstToolDeltaMs)}, ` +
        `firstLine=${fmtMs(summary.firstVisibleLineMs)} | ` +
        `models=${summary.modelCalls} (retries=${summary.retryCount}), ` +
        `tools=${summary.toolCalls}, approvals=${summary.approvalRounds}` +
        usagePart
    );
}
