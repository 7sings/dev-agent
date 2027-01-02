import type { ApprovalRequest, ApprovalResponse, PendingApproval } from "../core/approval";
import { createFileParamsSchema } from "../tools/create-file";
import type { Interface } from 'node:readline/promises';
import type { ApprovalDecision } from '../core/approval';
import { stdout } from "node:process";
import { escapeTerminalField, escapeTerminalText, terminalDisplay, type Terminal } from './terminal-text.js';
export { escapeTerminalField, escapeTerminalText } from './terminal-text.js';

const MAX_PREVIEW_LINES = 20;
const MAX_PREVIEW_LINE_LENGTH = 200;

/**
 * create_file 的正文已在模型生成时流式预览过，审批阶段只展示摘要，避免重复输出全文。
 */
export function formatCreateFileSummary(approval: PendingApproval): string {
    const { content } = createFileParamsSchema.parse(JSON.parse(approval.canonicalArgs));
    const lines = content ? content.split('\n').length - Number(content.endsWith('\n')) : 0;
    const notes = [
        ...(content ? [] : ['空文件']),
        ...(content && !content.endsWith('\n') ? ['文件末尾无换行'] : []),
    ];
    return [
        `Tool: ${escapeTerminalField(approval.toolName)}`,
        `Path: ${escapeTerminalField(approval.snapshot.absolutePath)}`,
        `Size: ${Buffer.byteLength(content, 'utf-8')} bytes`,
        `Lines: ${lines}`,
        ...(notes.length ? [`Note: ${notes.join('，')}`] : []),
        '',
    ].join('\n');
}

export function formatApproval(
    approval: PendingApproval,
    mode: 'preview' | 'full' = 'preview',
): string {
    if (approval.toolName === 'create_file') return formatCreateFileSummary(approval);
    const content = approval.snapshot.diff;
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
        `Mode: 0o${approval.snapshot.mode.toString(8).padStart(3, '0')}`,
        `Diff size: ${size} bytes`,
        `Lines: ${totalLines}`,
        '',
        '──────── Diff ────────',
        lines.join('\n'),
        '─────────────────────────',
        truncated ? '[Diff truncated. Use v to view full diff.]' : '',
    ].join('\n');
}

export async function formatTerminalApproval(
    approval: PendingApproval,
    mode: 'preview' | 'full',
    terminal: Terminal = stdout,
): Promise<string> {
    if (approval.toolName === 'create_file') return formatCreateFileSummary(approval);
    try {
        const display = terminalDisplay(terminal);
        if (!display || display.columns < 24) return formatApproval(approval, mode);
        const { renderDiff } = await import('./diff-renderer.js');
        const { absolutePath } = approval.snapshot;
        const header = [`Tool: ${escapeTerminalField(approval.toolName)}`, `Path: ${escapeTerminalField(absolutePath)}`];
        const { diff, mode: permissions } = approval.snapshot;
        const output = await renderDiff(diff, absolutePath, mode, display);
        if (output) {
            return [...header, `Mode: 0o${permissions.toString(8).padStart(3, '0')}`, '', output, ''].join('\n');
        }
    } catch {
        // Always retain the escaped plain preview if rich rendering fails.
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
    // create_file 正文已流式预览，只保留摘要，不再提供查看全文。
    const viewable = approval.toolName === 'edit_file';
    const prompt = viewable ? '[y] 批准  [n] 拒绝  [v] 查看全文 > ' : '[y] 批准  [n] 拒绝 > ';
    // 3. 循环等待用户输入

    while (true) {
        // 3.1 检查取消信号
        signal?.throwIfAborted();
        // 3.2 调用 rl.question
        let answer = await rl.question(prompt, { signal });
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
        } else if (answer === 'v' && viewable) {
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