import type { Tool } from "../tools/types";

export type ToolPolicyDecision =
    | { kind: 'allow' }
    | { kind: 'ask'; reason: string }
    | { kind: 'deny'; reason: string };


export interface ToolPolicyContext {
    /** 宿主明确禁止的工具 */
    readonly deniedTools: ReadonlySet<string>;

    /** 宿主要求强制审批的工具 */
    readonly approvalRequiredTools: ReadonlySet<string>;

    /** 当前支持生成审批快照的工具 */
    readonly approvableTools: ReadonlySet<string>;
}




export function evaluateToolPolicy(
    tool: Tool,
    context: ToolPolicyContext,
): ToolPolicyDecision {
    const { deniedTools, approvableTools, approvalRequiredTools } = context;
    const { name } = tool;

    function requireApproval(reason: string): ToolPolicyDecision {
        if (!approvableTools.has(name)) {
            return {
                kind: 'deny',
                reason: `Tool "${name}" requires approval, but approval is not supported.`,
            };
        }

        return {
            kind: 'ask',
            reason,
        };
    }
    if (deniedTools.has(name)) {
        return {
            kind: 'deny',
            reason: `Tool "${name}" is denied by the host policy`
        }
    }
    if (tool.permission === 'deny') {
        return {
            kind: 'deny',
            reason: `Tool "${name}" is explicitly disabled by its definition.`
        }
    }

    if (approvalRequiredTools.has(name)) {
        return requireApproval(
            `Tool "${name}" requires approval by the host policy.`
        );
    }

    if (tool.permission === 'ask') {
        return requireApproval(`Tool "${name}" requires user approval.`);
    }
    if (tool.permission === 'allow') {
        return {
            kind: 'allow'
        }
    }
    return requireApproval(`Tool "${name}" has no declared permission and requires approval by default.`);
}