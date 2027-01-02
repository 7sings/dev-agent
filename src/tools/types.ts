import type {
    ChatCompletionFunctionTool,
} from 'openai/resources/chat/completions';
import type { ApprovalSnapshotMap } from '../core/approval.js';

export type ToolPermission =
    | 'allow'
    | 'ask'
    | 'deny';
export interface Tool {
    readonly name: string;

    readonly schema: ChatCompletionFunctionTool;

    readonly permission?: ToolPermission;

    /** 纯只读、无副作用的工具可标记为 true，供 Runtime 在单轮内安全并发执行 */
    readonly readOnly?: boolean;

    execute(args: unknown, context?: ToolExecutionContext): Promise<unknown>;
}

export interface ExecutionSnapshotMap {
    readonly create_file: Pick<
        ApprovalSnapshotMap['create_file'],
        'absolutePath'
    >;

    readonly edit_file: Pick<
        ApprovalSnapshotMap['edit_file'],
        'absolutePath' | 'contentHash' | 'mode'
    >;
}

export type ToolExecutionApproval = {
    [K in keyof ExecutionSnapshotMap]: {
        readonly toolName: K;
        readonly snapshot: Readonly<ExecutionSnapshotMap[K]>;
    }
}[keyof ExecutionSnapshotMap];

export interface ToolExecutionContext {
    readonly taskId?: string;
    readonly signal?: AbortSignal;
    readonly approval?: ToolExecutionApproval;
}
