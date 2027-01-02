import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { MAX_EDIT_FILE_SIZE, readEditableFile } from '../tools/edit-file.js';
import { atomicReplaceFile } from '../utils/atomic-replace-file.js';
import { createEditDiff } from '../utils/create-edit-diff.js';
import type { EditHistory } from './edit-history.js';
import type { SnapshotStore } from './snapshot-store.js';
import type { Workspace } from './workspace.js';

export interface RollbackPreview {
    readonly id: number;
    readonly filePath: string;
    readonly diff: string;
    readonly currentMode: number;
    readonly restoredMode: number;
}

/** 只接受本地历史序号，审批回调不接触快照字节或可改写的执行参数。 */
export async function rollbackEdit(
    workspace: Workspace,
    history: EditHistory,
    snapshots: SnapshotStore,
    id: number | undefined,
    confirm: (preview: RollbackPreview) => Promise<boolean>,
    signal?: AbortSignal,
) {
    signal?.throwIfAborted();
    const row = await history.rollbackTarget(id);
    const { filePath, beforeMode, afterMode, snapshotId, beforeHash, afterHash } = row;
    async function checkCurrent() {
        signal?.throwIfAborted();
        const file = await readEditableFile(workspace, filePath);
        if (relative(workspace.root, file.absolutePath) !== filePath ||
            file.contentHash !== afterHash || file.mode !== afterMode) {
            throw new Error('回滚冲突：文件内容或权限已变化，未覆盖当前文件。');
        }
        return file;
    }

    const current = await checkCurrent();
    const original = await snapshots.load(snapshotId);
    if (original.length > MAX_EDIT_FILE_SIZE || !isUtf8(original) || original.includes(0) ||
        createHash('sha256').update(original).digest('hex') !== beforeHash) {
        throw new Error('快照与编辑前的文件不一致，已停止回滚。');
    }
    const diff = createEditDiff(filePath, current.content, original.toString('utf8'));
    signal?.throwIfAborted();
    const approved = await confirm({
        id: row.id, filePath, diff, currentMode: afterMode, restoredMode: beforeMode,
    });
    signal?.throwIfAborted();
    if (approved !== true) return { id: row.id, status: 'rejected' } as const;

    // 保留被撤销版本的原始字节，不删除共享快照。
    await checkCurrent();
    await snapshots.save(current.rawContent);
    signal?.throwIfAborted();
    const recorded = await history.rollback(row, id, () =>
        atomicReplaceFile(current.absolutePath, original, {
            mode: beforeMode,
            signal,
            beforeCommit: async () => { await checkCurrent(); },
        }));
    return { id: row.id, status: recorded ? 'restored' : 'unrecorded' } as const;
}
