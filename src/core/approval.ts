import { createHash } from "node:crypto";
import canonicalize from 'canonicalize';
import { createFileParamsSchema, MAX_CREATE_FILE_SIZE } from "../tools/create-file";
import { resolveSafeCreatePath } from "../utils/safe-create-path";
import { z } from 'zod';

const approvalDecisionSchema = z.discriminatedUnion('decision', [
    z.strictObject({
        toolCallId: z.string().regex(/\S/),
        decision: z.literal('approved'),
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        decidedAt: z.number().int().nonnegative().optional(),
    }),

    z.strictObject({
        toolCallId: z.string().regex(/\S/),
        decision: z.literal('rejected'),
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        reason: z.string().trim().min(1).max(500).optional(),
        decidedAt: z.number().int().nonnegative().optional(),
    }),
]);

export const approvalResponseSchema = z.strictObject({
    requestId: z.string().regex(/\S/),
    taskId: z.string().regex(/\S/),
    decisions: z.array(approvalDecisionSchema).min(1),
});

export const pendingApprovalSchema = z.strictObject({
    toolCallId: z.string().regex(/\S/),
    toolName: z.string().regex(/\S/),
    canonicalArgs: z.string().min(1),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    absolutePath: z.string().min(1),
});

export const approvalRequestSchema = z.strictObject({
    requestId: z.string().regex(/\S/),
    taskId: z.string().regex(/\S/),
    pendingApprovalList: z.array(pendingApprovalSchema).min(1),
});


export type PendingApproval = z.infer<typeof pendingApprovalSchema>
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>


export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>;
export type ApprovalResponse = z.infer<typeof approvalResponseSchema>;

export function calculateFingerprint(
    approval: Omit<PendingApproval, 'fingerprint'>
): string {
    const { toolCallId, toolName, canonicalArgs, absolutePath } = approval;
    const str = canonicalize({ toolCallId, toolName, canonicalArgs, absolutePath });
    if (!str) {
        throw new Error(`Serialize the approval failed!`);
    }
    const fingerprint = createHash('sha256')
        .update(str)
        .digest('hex');

    return fingerprint;
}

export async function createPendingApproval(
    toolCallId: string,
    args: unknown,
    artifactRoot: string,
): Promise<PendingApproval> {

    if (typeof toolCallId !== 'string' || !/\S/.test(toolCallId)) {
        throw new Error('Invalid tool_call_id');
    }
    const { content, fileName } = createFileParamsSchema.parse(args);
    if (Buffer.byteLength(content, 'utf8') > MAX_CREATE_FILE_SIZE) {
        throw new RangeError('Content must not exceed 64 KiB in UTF-8.');
    }
    const filePath = await resolveSafeCreatePath(artifactRoot, fileName);

    const canonicalArgs = canonicalize({ content, fileName });
    if (!canonicalArgs) {
        throw new Error(`Serialize the args failed!`)
    }

    const approval: Omit<PendingApproval, 'fingerprint'> = {
        toolCallId,
        toolName: 'create_file',
        canonicalArgs,
        absolutePath: filePath,
    };

    return {
        ...approval,
        fingerprint: calculateFingerprint(approval),
    };

}

/**
 * 1. 使用 Zod 校验 response 的结构。
2. 校验 requestId 和 taskId。
3. 将 pendingApprovalList 转换成 Map。
4. 遍历 decisions，检查未知 ID、重复 ID、指纹一致性。
5. 检查是否存在遗漏的审批。
6. 返回 Record<string, ApprovalDecision>。
 * @param request 
 * @param response 
 */

export function validateApprovalResponse(
    request: ApprovalRequest,
    response: unknown,
): Record<string, ApprovalDecision> {
    const { decisions, requestId, taskId } = approvalResponseSchema.parse(response);
    if (request.requestId !== requestId) {
        throw new Error(`The request id mismatch!`);
    }
    if (request.taskId !== taskId) {
        throw new Error(`The task id mismatch!`);
    }
    const { pendingApprovalList } = request;
    const pendingApprovalMap = new Map<string, PendingApproval>();
    for (const approval of pendingApprovalList) {
        if (pendingApprovalMap.has(approval.toolCallId)) {
            throw new Error(
                `Duplicate pending tool call ID: ${approval.toolCallId}`
            );
        }
        pendingApprovalMap.set(approval.toolCallId, approval);
    }
    const result = new Map<string, ApprovalDecision>();

    for (const decision of decisions) {
        if (result.has(decision.toolCallId)) {
            throw new Error(
                `Duplicate approval decision: ${decision.toolCallId}`
            );
        }
        const pendingApproval = pendingApprovalMap.get(decision.toolCallId);
        if (!pendingApproval) {
            throw new Error(`Invalid pending approval tool_call id: ${decision.toolCallId}`);
        }
        const { fingerprint, toolCallId } = pendingApproval;
        if (fingerprint !== decision.fingerprint) {
            throw new Error(`The fingerprint has changed!`);
        }
        result.set(toolCallId, decision);
        pendingApprovalMap.delete(toolCallId);
    }
    if (pendingApprovalMap.size > 0) {
        throw new Error('There are some approval not handled!');
    }

    return Object.fromEntries(result);
}