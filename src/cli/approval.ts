import type { ApprovalRequest, ApprovalResponse, PendingApproval } from "../core/approval";
import { createFileParamsSchema } from "../tools/create-file";
import type { Interface } from 'node:readline/promises';
import type { ApprovalDecision } from '../core/approval';
import { stdout } from "node:process";
import { escapeTerminalField, escapeTerminalText } from './terminal-text.js';
export { escapeTerminalField, escapeTerminalText } from './terminal-text.js';

const MAX_PREVIEW_LINES = 20;
const MAX_PREVIEW_LINE_LENGTH = 200;

export function formatApproval(
    approval: PendingApproval,
    mode: 'preview' | 'full' = 'preview',
): string {
    const editing = approval.toolName === 'edit_file';
    const label = editing ? 'Diff' : 'Content';
    const content = editing
        ? approval.snapshot.diff
        : createFileParamsSchema.parse(JSON.parse(approval.canonicalArgs)).content;
    const size = Buffer.byteLength(content, 'utf-8');
    let lines = content.split('\n');
    const totalLines = lines.length;
    let truncated = false;

    if (mode === 'preview') {
        lines = lines.slice(0, MAX_PREVIEW_LINES);
        if (lines.length < totalLines) {
            truncated = true;
        }
        lines = lines.map(line => {
            const chars = Array.from(line);

            if (chars.length <= MAX_PREVIEW_LINE_LENGTH) {
                return line;
            }

            truncated = true;
            return chars.slice(0, MAX_PREVIEW_LINE_LENGTH).join('') + '...';
        });
    }

    lines = lines.map(line => escapeTerminalText(line));

    return [
        `Tool: ${escapeTerminalField(approval.toolName)}`,
        `Path: ${escapeTerminalField(approval.snapshot.absolutePath)}`,
        ...(editing ? [`Mode: 0o${approval.snapshot.mode.toString(8).padStart(3, '0')}`] : []),
        `${editing ? 'Diff size' : 'Size'}: ${size} bytes`,
        `Lines: ${totalLines}`,
        '',
        `──────── ${label} ────────`,
        lines.join('\n'),
        '─────────────────────────',
        truncated ? `[${label} truncated. Use v to view full ${label.toLowerCase()}.]` : '',
    ].join('\n');
}

export async function formatTerminalApproval(
    approval: PendingApproval,
    mode: 'preview' | 'full',
    terminal: Pick<NodeJS.WriteStream, 'isTTY' | 'columns' | 'getColorDepth'> = stdout,
): Promise<string> {
    if (approval.toolName === 'edit_file' && terminal.isTTY &&
        process.env.NO_COLOR === undefined && process.env.TERM !== 'dumb') {
        try {
            const { renderDiff } = await import('./diff-renderer.js');
            const { absolutePath, diff, mode: permissions } = approval.snapshot;
            const background = process.env.COLORFGBG?.split(';').at(-1);
            const output = await renderDiff(diff, absolutePath, mode, {
                columns: Math.min(terminal.columns || 80, 512),
                depth: terminal.getColorDepth(),
                light: background === '15' || background === '7',
            });
            if (output) {
                return [
                    'Tool: edit_file',
                    `Path: ${escapeTerminalField(absolutePath)}`,
                    `Mode: 0o${permissions.toString(8).padStart(3, '0')}`,
                    '', output, '',
                ].join('\n');
            }
        } catch {
            // Never block approval or hide the original diff if rich rendering fails.
        }
    }
    return formatApproval(approval, mode);
}

export async function askApproval(
    approval: PendingApproval,
    rl: Interface,
    signal?: AbortSignal,
): Promise<ApprovalDecision> {
    // 1. 检查取消信号
    signal?.throwIfAborted();
    const { toolCallId, fingerprint } = approval;

    const base = {
        toolCallId,
        fingerprint,
    };
    async function show(mode: 'preview' | 'full') {
        const output = await formatTerminalApproval(approval, mode);
        signal?.throwIfAborted();
        stdout.write(output + '\n');
    }
    await show('preview');
    // 3. 循环等待用户输入

    while (true) {
        // 3.1 检查取消信号
        signal?.throwIfAborted();
        // 3.2 调用 rl.question
        let answer = await rl.question('[y] 批准  [n] 拒绝  [v] 查看全文 > ', { signal });
        signal?.throwIfAborted();
        // 3.3 标准化输入
        answer = answer.trim().toLowerCase();
        // 3.4 根据输入执行对应逻辑
        if (answer === 'y') {
            return {
                ...base,
                decision: 'approved',
            };
        } else if (answer === 'n') {
            return {
                ...base,
                decision: 'rejected',
            };
        } else if (answer === 'v') {
            await show('full');
        } else {
            stdout.write('请重新输入！\n');
        }
    }
}

export async function askApprovals(
    request: ApprovalRequest,
    rl: Interface,
    signal?: AbortSignal,
): Promise<ApprovalResponse> {
    // 1. 检查取消信号
    signal?.throwIfAborted();

    const { pendingApprovalList, requestId, taskId } = request;
    // 2. 创建 decisions 数组
    const decisions: ApprovalDecision[] = [];
    for (const [index, approval] of pendingApprovalList.entries()) {
        // 3. 遍历 pendingApprovalList
        //    展示当前审批进度，例如 [1/3]
        //    调用 askApproval
        //    收集审批决定
        stdout.write(
            `当前审批进度：[${index + 1}/${pendingApprovalList.length}]\n`
        );
        const decision = await askApproval(approval, rl, signal);
        decisions.push(decision);

    }

    // 4. 检查取消信号
    signal?.throwIfAborted();

    // 5. 返回完整 ApprovalResponse
    return {
        requestId,
        taskId,
        decisions
    }
}