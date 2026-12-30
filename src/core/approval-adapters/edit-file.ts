import path from "node:path";
import { editFileParamsSchema, MAX_EDIT_FILE_SIZE, readEditableFile } from "../../tools/edit-file";
import { applyExactEdit } from "../../utils/apply-exact-edit";
import { createEditDiff } from "../../utils/create-edit-diff";
import type { ApprovalSnapshotMap } from "../approval";
import type { ApprovalAdapter, ApprovalArgsMap } from "../approval-adapter";
import type { Workspace } from "../workspace";

export function createEditFileApprovalAdapter(
    workspace: Workspace,
): ApprovalAdapter<'edit_file'> {
    async function prepare(
        args: ApprovalArgsMap['edit_file'],
    ): Promise<ApprovalSnapshotMap['edit_file']> {
        const { fileName, oldString, newString } = args;
        // 1. 读取文件
        const file = await readEditableFile(workspace, fileName);

        // 2. 执行精确替换
        const newFile = applyExactEdit(file.content, oldString, newString);
        // 3. 检查修改后的文件大小
        if (Buffer.byteLength(newFile) > MAX_EDIT_FILE_SIZE) {
            throw new Error('Edited file is too large!');
        }
        // 4. 生成 Diff
        const diff = createEditDiff(path.relative(workspace.root, file.absolutePath), file.content, newFile);
        // 5. 返回快照
        return {
            absolutePath: file.absolutePath,
            contentHash: file.contentHash,
            diff
        }
    }

    return Object.freeze({
        toolName: 'edit_file',
        parameters: editFileParamsSchema,
        prepare,

        async validate(args, snapshot) {
            // 1. 重新安全读取文件
            const { fileName } = args;
            const file = await readEditableFile(workspace, fileName);
            // 2. 比较 absolutePath
            if (file.absolutePath !== snapshot.absolutePath) {
                throw new Error('The target file path has changed!');
            }
            // 3. 比较 contentHash
            if (file.contentHash !== snapshot.contentHash) {
                throw new Error('The target file content has changed!');
            }
        },
    } satisfies ApprovalAdapter<'edit_file'>);
}