/**
 * 匹配需要转义的终端不安全字符：
 * - C0 控制字符（U+0000–U+001F），排除 \t (U+0009) 和 \n (U+000A)
 * - DEL (U+007F) 与 C1 控制字符（U+0080–U+009F）
 * - Unicode 双向文本控制字符（Bidi_Control）：
 *   U+061C (ALM), U+200E (LRM), U+200F (RLM),
 *   U+202A–U+202E (LRE/RLE/PDF/LRO/RLO),
 *   U+2066–U+2069 (LRI/RLI/FSI/PDI)
 */

import type { ApprovalRequest, ApprovalResponse, PendingApproval } from "../core/approval";
import { createFileParamsSchema } from "../tools/create-file";
import type { Interface } from 'node:readline/promises';
import type { ApprovalDecision } from '../core/approval';
import { stdout } from "node:process";
const UNSAFE_TERMINAL_CHAR_RE =
    // eslint-disable-next-line no-control-regex -- 审批预览需要识别并转义终端控制字符。
    /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

export function escapeTerminalText(text: string): string {
    return text.replace(UNSAFE_TERMINAL_CHAR_RE, (char) => {
        const code = char.charCodeAt(0);
        if (code <= 0xff) {
            return `\\x${code.toString(16).padStart(2, '0')}`;
        }
        return `\\u${code.toString(16).padStart(4, '0')}`;
    });
}

const MAX_PREVIEW_LINES = 20;
const MAX_PREVIEW_LINE_LENGTH = 200;

export function formatApproval(
    approval: PendingApproval,
    mode: 'preview' | 'full' = 'preview',
): string {
    // 1. 使用 JSON.parse 解析 canonicalArgs
    const { canonicalArgs } = approval;
    const args: unknown = JSON.parse(canonicalArgs);
    // 2. 使用 createFileParamsSchema 校验参数
    const { content } = createFileParamsSchema.parse(args);
    // 3. 计算原始内容的 UTF-8 字节数
    const size = Buffer.byteLength(content, 'utf-8');
    // 4. 按换行符拆分内容
    let lines = content.split('\n');
    const totalLines = lines.length;
    let truncated = false;
    // 5. preview 模式下限制行数
    // 6. preview 模式下限制每行码点数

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

    // 7. 对工具名称、绝对路径和展示内容进行安全转义
    lines = lines.map(line => escapeTerminalText(line));

    // 8. 拼接格式化字符串并返回
    return [
        `Tool: ${escapeTerminalField(approval.toolName)}`,
        `Path: ${escapeTerminalField(approval.snapshot.absolutePath)}`,
        `Size: ${size} bytes`,
        `Lines: ${totalLines}`,
        '',
        '──────── Content ────────',
        lines.join('\n'),
        '─────────────────────────',
        truncated ? '[Content truncated. Use v to view full content.]' : '',
    ].join('\n');
}

export function escapeTerminalField(text: string): string {
    return escapeTerminalText(text)
        .replaceAll('\n', '\\n')
        .replaceAll('\t', '\\t');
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
    // 2. 展示 preview
    stdout.write(formatApproval(approval, 'preview') + '\n');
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
            stdout.write(formatApproval(approval, 'full') + '\n');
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