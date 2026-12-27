import { createFileParamsSchema, MAX_CREATE_FILE_SIZE } from "../../tools/create-file";
import { resolveSafeCreatePath } from "../../utils/safe-create-path";
import type { ApprovalSnapshotMap } from "../approval";
import type { ApprovalAdapter, ApprovalArgsMap } from "../approval-adapter";
import type { Workspace } from "../workspace";

export function createFileApprovalAdapter(
    workspace: Workspace,
): ApprovalAdapter<'create_file'> {
    async function prepare(
        args: ApprovalArgsMap['create_file'],
    ): Promise<ApprovalSnapshotMap['create_file']> {
        const { fileName, content } = args;
        if (Buffer.byteLength(content, 'utf8') > MAX_CREATE_FILE_SIZE) {
            throw new RangeError('Content must not exceed 64 KiB in UTF-8.');
        }
        const absolutePath = await resolveSafeCreatePath(workspace.root, fileName)
        return { absolutePath };
    }

    return Object.freeze({
        toolName: 'create_file',
        prepare,
        parameters: createFileParamsSchema,
        async validate(args, snapshot) {
            const { absolutePath } = await prepare(args);

            if (absolutePath !== snapshot.absolutePath) {
                throw new Error(
                    'The resolved file path no longer matches the approved snapshot.'
                );
            }
        },
    } satisfies ApprovalAdapter<'create_file'>);
}