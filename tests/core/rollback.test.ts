import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runRollbackCommand } from '../../src/cli/rollback.js';
import { EditHistory } from '../../src/core/edit-history.js';
import { rollbackEdit, type RollbackPreview } from '../../src/core/rollback.js';
import { FileSnapshotStore } from '../../src/core/snapshot-store.js';

describe.skipIf(process.platform === 'win32')('Day28-B', () => {
    let root: string;
    let history: EditHistory;
    let snapshots: FileSnapshotStore;
    const filePath = 'Demo.ts';
    const path = () => join(root, filePath);
    const yes = async () => true;
    const hash = (s: string) => createHash('sha256').update(s).digest('hex');

    beforeEach(async () => {
        root = await realpath(await mkdtemp(join(tmpdir(), 'undo-')));
        history = new EditHistory(join(root, 'history.sqlite'));
        snapshots = await FileSnapshotStore.create(join(root, 'snapshots'));
        await writeFile(path(), 'A\r\n');
        await chmod(path(), 0o640);
        await change('B\r\n');
        await change('C\r\n');
    });
    afterEach(async () => {
        vi.restoreAllMocks();
        await rm(root, { recursive: true, force: true });
    });

    async function change(next: string, name = filePath) {
        const target = join(root, name);
        const old = await readFile(target);
        const snapshotId = await snapshots.save(old);
        await history.apply({
            filePath: name, taskId: 'task', snapshotId, beforeHash: snapshotId,
            afterHash: hash(next), beforeMode: 0o640, afterMode: 0o640,
        }, () => writeFile(target, next));
    }

    const undo = (confirm: (view: RollbackPreview) => Promise<boolean> = yes, id?: number, signal?: AbortSignal) =>
        rollbackEdit({ root }, history, snapshots, id, confirm, signal);

    it('显示反向 Diff，按 ID 撤销后重新打开数据库，连续撤销不会来回切换', async () => {
        await expect(undo(yes, 1)).rejects.toThrow('先撤销 #2');
        await expect(undo(yes, 99)).rejects.toThrow('找不到');
        const result = await undo(async view => {
            expect(view.diff).toContain('-C');
            expect(view.diff).toContain('+B');
            expect(await readFile(path(), 'utf8')).toBe('C\r\n');
            return true;
        }, 2);
        expect(result).toEqual({ id: 2, status: 'restored' });
        expect(await readFile(path(), 'utf8')).toBe('B\r\n');
        expect((await stat(path())).mode & 0o777).toBe(0o640);
        expect(await snapshots.load(hash('C\r\n'))).toEqual(Buffer.from('C\r\n'));
        history = new EditHistory(join(root, 'history.sqlite'));
        await expect(undo(yes, 2)).rejects.toThrow('已撤销');
        expect(await undo()).toEqual({ id: 1, status: 'restored' });
        expect(await readFile(path(), 'utf8')).toBe('A\r\n');
        expect((await history.list()).every(row => row.rolledBackAt !== null)).toBe(true);
        await expect(undo()).rejects.toThrow('暂无');
    });

    it('拒绝和取消不写入，不消费记录', async () => {
        expect((await undo(async () => false)).status).toBe('rejected');
        const controller = new AbortController();
        await expect(undo(async () => {
            controller.abort(new Error('cancel'));
            return true;
        }, undefined, controller.signal)).rejects.toThrow('cancel');
        expect(await readFile(path(), 'utf8')).toBe('C\r\n');
        expect((await history.rollbackTarget()).id).toBe(2);
    });

    it('审批前文件已改动时不询问，权限变化时也拒绝', async () => {
        const ask = vi.fn(yes);
        await chmod(path(), 0o600);
        await expect(undo(ask)).rejects.toThrow('冲突');
        await chmod(path(), 0o640);
        await writeFile(path(), 'external');
        await expect(undo(ask)).rejects.toThrow('冲突');
        expect(ask).not.toHaveBeenCalled();
    });

    it('等待审批期间手工改动不会被覆盖', async () => {
        await expect(undo(async () => {
            await writeFile(path(), 'manual');
            return true;
        })).rejects.toThrow('冲突');
        expect(await readFile(path(), 'utf8')).toBe('manual');
        expect((await history.rollbackTarget()).id).toBe(2);
    });

    it('等待审批时工作区新增另一条记录，undo 不偷换目标，指定 ID 仍可独立恢复', async () => {
        await expect(undo(async () => {
            await writeFile(join(root, 'other.ts'), 'X', { mode: 0o640 });
            await change('Y', 'other.ts');
            return true;
        })).rejects.toThrow('修改历史已变化');
        expect((await undo(yes, 2)).status).toBe('restored');
        expect((await history.rollbackTarget()).id).toBe(3);
        expect(await readFile(join(root, 'other.ts'), 'utf8')).toBe('Y');
    });

    it('保存当前快照之后、替换之前再发生修改时，事务撤销并保留人工内容', async () => {
        const save = snapshots.save.bind(snapshots);
        vi.spyOn(snapshots, 'save').mockImplementationOnce(async bytes => {
            const id = await save(bytes);
            await writeFile(path(), 'late change');
            return id;
        });
        await expect(undo()).rejects.toThrow('冲突');
        expect(await readFile(path(), 'utf8')).toBe('late change');
        expect((await history.rollbackTarget()).id).toBe(2);
    });

    it('快照不匹配时中止', async () => {
        vi.spyOn(snapshots, 'load').mockResolvedValue(Buffer.from('wrong'));
        await expect(undo()).rejects.toThrow('快照');
        expect(await readFile(path(), 'utf8')).toBe('C\r\n');
    });

    it('两个 CLI 入口均要求写入模式和明确确认，不接受错误编号', async () => {
        const rl = createInterface({ input: new PassThrough(), output: new PassThrough() });
        const ask = vi.spyOn(rl, 'question').mockResolvedValueOnce('').mockResolvedValueOnce('Y');
        const output = vi.spyOn(stdout, 'write').mockReturnValue(true);
        const options = { workspace: { root }, mode: 'write' as const, editHistory: history, snapshotStore: snapshots };
        const signal = new AbortController().signal;
        try {
            expect(await runRollbackCommand('/undo', { workspace: { root } }, rl, signal)).toContain('--allow-write');
            for (const cmd of ['/rollback', '/rollback 0', '/rollback 2.5', '/undo 2']) {
                expect(await runRollbackCommand(cmd, options, rl, signal)).toContain('用法');
            }
            expect(await runRollbackCommand('/undo', options, rl, signal)).toContain('取消');
            expect(await runRollbackCommand('/rollback 2', options, rl, signal)).toContain('已撤销 #2');
            expect(ask).toHaveBeenCalledTimes(2);
            expect(output).toHaveBeenCalledWith(expect.stringContaining('-C'));
            expect(await readFile(path(), 'utf8')).toBe('B\r\n');
        } finally {
            rl.close();
        }
    });
});
