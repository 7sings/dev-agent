import { z } from 'zod';
import { createFileParamsSchema } from '../tools/create-file';
import type { ApprovalSnapshotMap } from './approval';
import type { Workspace } from './workspace';
import { createFileApprovalAdapter } from './approval-adapters/create-file';
import type { editFileParamsSchema } from '../tools/edit-file';
import { createEditFileApprovalAdapter } from './approval-adapters/edit-file';

export type ApprovalArgsMap = {
    create_file: z.infer<typeof createFileParamsSchema>;
    edit_file: z.infer<typeof editFileParamsSchema>;
};

export interface ApprovalAdapter<
    K extends keyof ApprovalArgsMap
> {
    readonly toolName: K;
    readonly parameters: z.ZodType<ApprovalArgsMap[K]>;
    prepare(
        args: ApprovalArgsMap[K],
    ): Promise<ApprovalSnapshotMap[K]>;

    validate(
        args: ApprovalArgsMap[K],
        snapshot: ApprovalSnapshotMap[K],
    ): Promise<void>;
}

export type ApprovalAdapterRegistry = {
    readonly [K in keyof ApprovalArgsMap]: ApprovalAdapter<K>;
};

export function createApprovalAdapterRegistry(
    workspace: Workspace,
): ApprovalAdapterRegistry {

    return Object.freeze({
        create_file: createFileApprovalAdapter(workspace),
        edit_file: createEditFileApprovalAdapter(workspace),
    });
}

export function hasApprovalAdapter(
    registry: ApprovalAdapterRegistry,
    toolName: string,
): toolName is keyof ApprovalArgsMap {
    return Object.hasOwn(registry, toolName);
}