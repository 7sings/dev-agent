import { relative } from 'node:path';
import type { AgentEvent } from '../core/agent-events.js';
import type { ApprovalRequest } from '../core/approval.js';
import type { LLMClient } from '../core/llm.js';
import { reviewFiles, type ReviewTarget } from '../core/reviewer.js';
import { escapeTerminalField } from './terminal-text.js';
import type { Workspace } from '../core/workspace.js';

/** 一次主任务对应一个收集器。审批通过后仍需等到实际写入成功。 */
export class ReviewBatch {
    private pending = new Map<string, ReviewTarget>();
    private written = new Map<string, ReviewTarget>();

    constructor(private workspace: Workspace) {}

    track(request: ApprovalRequest) {
        this.pending.clear();
        for (const item of request.pendingApprovalList) {
            this.pending.set(item.toolCallId, {
                path: relative(this.workspace.root, item.snapshot.absolutePath),
                diff: item.toolName === 'edit_file' ? item.snapshot.diff : undefined,
            });
        }
    }

    record(event: AgentEvent) {
        if (event.type !== 'tool_end' || event.source !== 'approved') return;
        const target = this.pending.get(event.toolCallId);
        this.pending.delete(event.toolCallId);
        if (event.success && target) this.written.set(target.path, target);
    }

    targets() { return [...this.written.values()]; }
}

export async function displayReview(
    llm: LLMClient, workspace: Workspace, targets: readonly ReviewTarget[], signal: AbortSignal,
) {
    if (!targets.length) {
        console.log('本次会话暂无已写入文件。可用 /review src/example.ts 指定文件。');
        return;
    }
    if (targets.length > 8) {
        console.log('[Review] 本批超过 8 个文件，请用 /review 路径 单独审查。');
        return;
    }
    console.log('[Review] ' + targets.map(t => escapeTerminalField(t.path)).join(', '));
    try {
        const report = await reviewFiles(llm, workspace, targets, signal);
        for (const finding of report.findings) {
            console.log(escapeTerminalField(finding.path) + ':' + finding.line + '  ' +
                escapeTerminalField(finding.issue) + '\n  │ ' + escapeTerminalField(finding.evidence));
        }
        if (!report.findings.length) console.log('已读取的代码中未发现明确问题。');
        if (report.partial) console.log('[Review] 仅读取了部分行，未覆盖全部代码。');
    } catch {
        console.error(signal.aborted ? '[Review] 已取消。'
            : '[Review] 审查未完成，无法确认结论。请检查文件范围、模型响应或引用，使用 /review 路径 重试。');
    }
}
