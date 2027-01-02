import { relative } from 'node:path';
import type { EditHistory } from '../core/edit-history.js';
import { z } from 'zod';
import type { Workspace } from '../core/workspace';
import { resolveSafeEditPath } from '../utils/safe-edit-path';
import { constants, open } from 'fs/promises';
import { isUtf8 } from 'buffer';
import { createHash } from 'crypto';
import type { SnapshotStore } from '../core/snapshot-store';
import { defineTool } from './define-tool';
import type { ExecutionSnapshotMap, Tool } from './types';
import { applyExactEdit } from '../utils/apply-exact-edit';
import { atomicReplaceFile } from '../utils/atomic-replace-file';

export const MAX_EDIT_FILE_SIZE = 1024 * 1024;
export const MAX_EDIT_TEXT_SIZE = 64 * 1024;
const editTextSchema = z.string().refine(
    value => Buffer.byteLength(value, 'utf8') <= MAX_EDIT_TEXT_SIZE,
    { message: 'Text must not exceed 64 KiB in UTF-8.' },
).refine(
    value => !value.includes('\0'),
    { message: 'Text must not contain NUL characters.' },
);
export const editFileParamsSchema = z.strictObject({
    fileName: z.string()
        .regex(/\S+/)
        .refine(name => !name.includes('\0'))
        .describe(
            'The workspace-relative path of an existing UTF-8 text file to edit, e.g. src/utils/add.ts. Absolute paths and symbolic links are not allowed.'
        ),
    oldString: editTextSchema.min(1).describe(
        'The exact text to replace. Must occur exactly once. Preserve whitespace and indentation.'
    ),

    newString: editTextSchema.describe(
        'The replacement text. Use an empty string to delete the matched text.'
    ),
});

export interface EditableFile {
    readonly absolutePath: string;
    readonly content: string;
    readonly rawContent: Buffer;
    readonly contentHash: string;
    readonly mode: number;
}

export async function readEditableFile(
    workspace: Workspace,
    fileName: string,
): Promise<EditableFile> {
    // 1. 解析安全路径，拒绝通过软链接编辑
    const filePath = await resolveSafeEditPath(workspace, fileName);
    // 2. 使用 O_RDONLY | O_NOFOLLOW 打开文件
    const handle = await open(filePath, constants.O_RDONLY
        | constants.O_NOFOLLOW
        | constants.O_NONBLOCK);
    try {
        // 3. handle.stat() 检查普通文件
        const info = await handle.stat();
        if (!info.isFile()) {
            throw new Error('Expected a regular file.');
        }
        // 4. 检查文件大小
        if (info.size > MAX_EDIT_FILE_SIZE) {
            throw new Error('The file is over max editable size!');
        }
        // 5. 读取原始 Buffer
        const content = await handle.readFile();

        // 6. 检查实际字节数
        if (content.byteLength > MAX_EDIT_FILE_SIZE) {
            throw new Error(`The file is over ${MAX_EDIT_FILE_SIZE} bytes!`)
        }
        // 7. 检查 UTF-8 编码和 NUL 字节
        if (content.includes(0x00) || !isUtf8(content)) {
            throw new Error('Expected a UTF-8 text file without NUL bytes.');
        }
        // 8. 计算 contentHash
        const contentHash = createHash('sha256').update(content).digest('hex');
        // 9. 返回 EditableFile
        return {
            absolutePath: filePath,
            content: content.toString('utf8'),
            rawContent: content,
            contentHash,
            mode: info.mode & 0o777
        }
    } finally {
        // 10. 关闭文件描述符
        await handle.close();
    }
}

export function assertEditableFileUnchanged(
    file: EditableFile,
    snapshot: ExecutionSnapshotMap['edit_file'],
): void {
    if (file.absolutePath !== snapshot.absolutePath) {
        throw new Error('The target file path has changed.');
    }
    if (file.contentHash !== snapshot.contentHash) {
        throw new Error('The target file content has changed.');
    }
    if (file.mode !== snapshot.mode) {
        throw new Error('The target file permissions have changed.');
    }
}

export function editFileTool(
    workspace: Workspace,
    snapshotStore: SnapshotStore,
    history?: EditHistory,
): Tool {
    return defineTool({
        name: 'edit_file',
        description:
            'Replace an exact, unique text match in an existing UTF-8 file within the workspace. Requires user approval.',
        parameters: editFileParamsSchema,
        permission: 'ask',

        async execute(args, { signal, approval, taskId } = {}) {
            signal?.throwIfAborted();
            if (approval?.toolName !== 'edit_file') {
                throw new Error('Missing edit_file approval.');
            }
            const { snapshot } = approval;
            const { fileName, oldString, newString } = args;
            const file = await readEditableFile(workspace, fileName);
            signal?.throwIfAborted();
            assertEditableFileUnchanged(file, snapshot);

            const newContent = applyExactEdit(file.content, oldString, newString);
            const bytesWritten = Buffer.byteLength(newContent);
            if (bytesWritten > MAX_EDIT_FILE_SIZE) {
                throw new Error(`The edited file is over max edit size: ${MAX_EDIT_FILE_SIZE}`);
            }
            signal?.throwIfAborted();

            const snapshotId = await snapshotStore.save(file.rawContent);
            signal?.throwIfAborted();

            const replace = () => atomicReplaceFile(file.absolutePath, newContent, {
                mode: file.mode,
                signal,
                beforeCommit: async () => {
                    const latest = await readEditableFile(workspace, fileName);
                    signal?.throwIfAborted();
                    assertEditableFileUnchanged(latest, snapshot);
                },
            });
            if (history) {
                if (!taskId) throw new Error('Missing edit task ID');
                const recorded = await history.apply({
                    taskId,
                    filePath: relative(workspace.root, file.absolutePath),
                    snapshotId,
                    beforeHash: file.contentHash,
                    afterHash: createHash('sha256').update(newContent).digest('hex'),
                    beforeMode: file.mode,
                    afterMode: file.mode,
                }, replace);
                if (!recorded) {
                    console.warn('[edit_file] 文件已写入，但修改历史提交失败。请核对文件，不要重复执行。');
                    return { snapshotId, fileName, bytesWritten, historyRecorded: false };
                }
            } else {
                await replace();
            }
            return {
                snapshotId,
                fileName,
                bytesWritten
            }
        },
    });
}
