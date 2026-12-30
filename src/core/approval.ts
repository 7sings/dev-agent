import { createHash } from "node:crypto";
import canonicalize from 'canonicalize';
import { z } from 'zod';
import type { ToolExecutionApproval } from '../tools/types.js';
import { hasApprovalAdapter, type ApprovalAdapterRegistry, type ApprovalArgsMap } from "./approval-adapter";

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

const approvalBaseSchema = z.strictObject({
    toolCallId: z.string().regex(/\S/),
    canonicalArgs: z.string().min(1),
});

export const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

const unsignedCreateFileApprovalSchema =
    approvalBaseSchema.extend({
        toolName: z.literal('create_file'),
        snapshot: z.strictObject({
            absolutePath: z.string().min(1),
        }),
    });

const unsignedEditFileApprovalSchema =
    approvalBaseSchema.extend({
        toolName: z.literal('edit_file'),
        snapshot: z.strictObject({
            absolutePath: z.string().min(1),
            contentHash: sha256Schema,
            mode: z.number().int().min(0).max(0o777),
            diff: z.string().min(1),
        }),
    });


export const unsignedApprovalSchema = z.discriminatedUnion(
    'toolName',
    [
        unsignedCreateFileApprovalSchema,
        unsignedEditFileApprovalSchema,
    ],
);

export const pendingApprovalSchema = z.discriminatedUnion(
    'toolName',
    [
        unsignedCreateFileApprovalSchema.extend({
            fingerprint: sha256Schema,
        }),
        unsignedEditFileApprovalSchema.extend({
            fingerprint: sha256Schema,
        }),
    ],
);
export const approvalRequestSchema = z.strictObject({
    requestId: z.string().regex(/\S/),
    taskId: z.string().regex(/\S/),
    pendingApprovalList: z.array(pendingApprovalSchema).min(1),
});




export type UnsignedApproval = z.infer<typeof unsignedApprovalSchema>;

export type PendingApproval = z.infer<typeof pendingApprovalSchema>;

/** 仅投影执行所需的字段，审批展示数据留在宿主。 */
export function toExecutionApproval(approval: PendingApproval): ToolExecutionApproval {
    const { toolName, snapshot } = approval;
    const { absolutePath } = snapshot;
    switch (toolName) {
        case 'create_file':
            return { toolName, snapshot: { absolutePath } };
        case 'edit_file':
            return { toolName, snapshot: { absolutePath, contentHash: snapshot.contentHash, mode: snapshot.mode } };
    }
}

export type ApprovableToolName = PendingApproval['toolName'];

export type ApprovalSnapshotMap = {
    [K in ApprovableToolName]: Extract<
        PendingApproval,
        { toolName: K }
    >['snapshot'];
};

export type ApprovalRequest = z.infer<typeof approvalRequestSchema>


export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>;
export type ApprovalResponse = z.infer<typeof approvalResponseSchema>;

function calculateValidatedFingerprint(
    approval: UnsignedApproval,
): string {
    const str = canonicalize(approval);

    if (!str) {
        throw new Error('Failed to serialize approval.');
    }

    return createHash('sha256')
        .update(str)
        .digest('hex');
}
export function calculateFingerprint(
    approval: UnsignedApproval & { fingerprint?: string },
): string {
    const { fingerprint: _, ...unsigned } = approval;

    const validated = unsignedApprovalSchema.parse(unsigned);

    return calculateValidatedFingerprint(validated);
}

async function prepareFor<K extends keyof ApprovalArgsMap>(
    registry: ApprovalAdapterRegistry,
    toolName: K,
    toolCallId: string,
    rawArgs: unknown,
): Promise<PendingApproval> {
    // 1. 获取 adapter
    const adapter = registry[toolName];

    // 2. 解析参数
    const args = adapter.parameters.parse(rawArgs);

    // 3. 参数规范化及幂等性检查
    const canonicalArgs = canonicalize(args);

    const reparsed = adapter.parameters.parse(args);

    if (!canonicalArgs || canonicalize(reparsed) !== canonicalArgs) {
        throw new Error(
            'Tool parameter normalization is not idempotent.'
        );
    }
    // 4. 生成 snapshot
    const snapshot = await adapter.prepare(args);

    // 5. 使用 unsignedApprovalSchema 校验
    const validated = unsignedApprovalSchema.parse({
        toolCallId,
        toolName,
        canonicalArgs,
        snapshot,
    });
    // 6. 计算 fingerprint
    const fingerprint = calculateValidatedFingerprint(validated);
    // 7. 返回完整审批对象
    return {
        ...validated,
        fingerprint,
    };
}
export async function createPendingApproval(
    toolCallId: string,
    toolName: string,
    rawArgs: unknown,
    registry: ApprovalAdapterRegistry,
): Promise<PendingApproval> {

    if (typeof toolCallId !== 'string' || !/\S/.test(toolCallId)) {
        throw new Error('Invalid tool_call_id');
    }
    if (!hasApprovalAdapter(registry, toolName)) {
        throw new Error(`The tool: ${toolName} can not be approved!`);
    }

    return prepareFor(registry, toolName, toolCallId, rawArgs);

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