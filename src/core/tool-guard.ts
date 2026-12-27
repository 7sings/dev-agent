import canonicalize from 'canonicalize';
import { hasApprovalAdapter, type ApprovalAdapterRegistry } from './approval-adapter.js';
import { hasCreateFileRoot } from '../tools/create-file.js';
import type { Tool } from "../tools/types";
import { type PendingApproval, type ApprovalDecision, calculateFingerprint } from "./approval";
import { evaluateToolPolicy, type ToolPolicyContext } from "./tool-policy";

export type ToolGuardResult =
    | { kind: 'pass' }
    | { kind: 'deny'; reason: string };


export interface ApprovedToolGuardInput {
    /** 当前 Registry 中实际准备执行的工具 */
    readonly tool: Tool;
    /** 当前宿主权限配置 */
    readonly policyContext: ToolPolicyContext;
    /** 暂停前保存的审批快照 */
    readonly pendingApproval: PendingApproval;
    /** 通过上一阶段校验的用户审批结果 */
    readonly decision: ApprovalDecision;
    /** 当前宿主实际授权的写入目录 */
    readonly artifactRoot: string;
    readonly approvalAdapters: ApprovalAdapterRegistry;
}

export async function guardApprovedTool(
    input: ApprovedToolGuardInput,
): Promise<ToolGuardResult> {
    const { pendingApproval, tool, policyContext, decision, artifactRoot, approvalAdapters } = input;


    if (!hasApprovalAdapter(approvalAdapters, pendingApproval.toolName)) {
        return {
            kind: 'deny',
            reason: `Tool: ${tool.name} is not allowed`
        }
    }
    if (tool.name !== pendingApproval.toolName) {
        return {
            kind: 'deny',
            reason: `The tool name and approval tool name mismatch!`
        }
    }
    if (tool.name === 'create_file' && !hasCreateFileRoot(tool, artifactRoot)) {
        return { kind: 'deny', reason: 'The registered write root does not match the approval context.' };
    }
    const policyResult = evaluateToolPolicy(tool, policyContext);
    if (policyResult.kind === 'deny') {
        return policyResult;
    }
    if (decision.decision !== 'approved') {
        return {
            kind: 'deny',
            reason: 'The user did not approve this tool call.'
        }
    }
    if (decision.toolCallId !== pendingApproval.toolCallId) {
        return {
            kind: 'deny',
            reason: 'The decision tool_call id and the approval mismatch!'
        }
    }

    if (decision.fingerprint !== pendingApproval.fingerprint) {
        return {
            kind: 'deny',
            reason: 'The decision fingerprint and the approval mismatch!'
        }
    }



    try {
        const actualFingerprint = calculateFingerprint(pendingApproval);
        if (actualFingerprint !== pendingApproval.fingerprint) {
            return {
                kind: 'deny',
                reason: 'The approval fingerprint has changed!'
            }
        }
        const adapter = approvalAdapters[pendingApproval.toolName];
        const args = adapter.parameters.parse(JSON.parse(pendingApproval.canonicalArgs));
        if (canonicalize(args) !== pendingApproval.canonicalArgs) {
            return { kind: 'deny', reason: 'The approved arguments have changed.' };
        }
        await adapter.validate(args, pendingApproval.snapshot);
    } catch {
        return {
            kind: 'deny',
            reason: 'Failed to validate the approved operation.',
        }
    }
    return {
        kind: 'pass'
    }
}