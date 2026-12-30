import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPendingApproval, toExecutionApproval, unsignedApprovalSchema } from '../../src/core/approval';
import { createApprovalAdapterRegistry } from '../../src/core/approval-adapter';
import { createWorkspace, type Workspace } from '../../src/core/workspace';
import { editFileTool } from '../../src/tools/edit-file';

const args = { fileName: 'demo.ts', oldString: 'old', newString: '新' };
const original = 'old\r\n';

describe.skipIf(process.platform === 'win32')('edit_file approval and commit', () => {
    let workspace: Workspace;
    let path: string;

    beforeEach(async () => {
        workspace = await createWorkspace(await mkdtemp(join(tmpdir(), 'edit-test-')));
        path = join(workspace.root, args.fileName);
        await writeFile(path, original);
        await chmod(path, 0o755);
    });

    afterEach(async () => {
        await rm(workspace.root, { recursive: true, force: true });
    });

    async function setup() {
        const registry = createApprovalAdapterRegistry(workspace);
        const pending = await createPendingApproval('call', 'edit_file', args, registry);
        if (pending.toolName !== 'edit_file') throw new Error('Wrong approval kind');
        const approval = toExecutionApproval(pending);
        const save = vi.fn(async (_bytes: Buffer) => pending.snapshot.contentHash);
        const tool = editFileTool(workspace, { save, load: vi.fn(), has: vi.fn() });
        return { adapter: registry.edit_file, pending, approval, save, tool };
    }

    it('saves original bytes, preserves executable permissions and counts UTF-8 bytes', async () => {
        const { pending, approval, tool, save } = await setup();
        expect(pending.snapshot.mode).toBe(0o755);
        await expect(tool.execute(args, { approval })).resolves.toEqual({
            fileName: args.fileName, bytesWritten: 5, snapshotId: pending.snapshot.contentHash,
        });
        expect(save).toHaveBeenCalledWith(Buffer.from(original));
        expect(await readFile(path, 'utf8')).toBe('新\r\n');
        expect((await stat(path)).mode & 0o777).toBe(0o755);
    });

    it('rejects missing or invalid permission bits', async () => {
        const { pending } = await setup();
        const { fingerprint: _, ...unsigned } = pending;
        for (const mode of [undefined, -1, 1.5, 0o1000]) {
            expect(unsignedApprovalSchema.safeParse({
                ...unsigned, snapshot: { ...unsigned.snapshot, mode },
            }).success).toBe(false);
        }
    });

    it('rejects a permissions-only change during approval and before execution', async () => {
        const { adapter, pending, approval, tool, save } = await setup();
        await chmod(path, 0o600);
        await expect(adapter.validate(args, pending.snapshot)).rejects.toThrow(/permissions/);
        await expect(tool.execute(args, { approval })).rejects.toThrow(/permissions/);
        expect(save).not.toHaveBeenCalled();
        expect(await readFile(path, 'utf8')).toBe(original);
    });

    it.each(['permissions', 'content'])('preserves concurrent %s changes before commit', async change => {
        const { approval, tool, save } = await setup();
        save.mockImplementationOnce(async () => {
            if (change === 'permissions') await chmod(path, 0o600);
            else await writeFile(path, 'user edit');
            return 'saved';
        });
        await expect(tool.execute(args, { approval })).rejects.toThrow(change);
        expect(await readFile(path, 'utf8')).toBe(change === 'content' ? 'user edit' : original);
        expect((await stat(path)).mode & 0o777).toBe(change === 'permissions' ? 0o600 : 0o755);
        expect(await readdir(workspace.root)).toEqual([args.fileName]);
    });

    it('cancels during the first read before saving a snapshot', async () => {
        const { approval, tool, save } = await setup();
        const controller = new AbortController();
        const result = tool.execute(args, { approval, signal: controller.signal });
        controller.abort();
        await expect(result).rejects.toMatchObject({ name: 'AbortError' });
        expect(save).not.toHaveBeenCalled();
    });

    it('leaves the original intact when saving the snapshot fails', async () => {
        const { approval, tool, save } = await setup();
        save.mockRejectedValueOnce(new Error('snapshot failed'));
        await expect(tool.execute(args, { approval })).rejects.toThrow('snapshot failed');
        expect(await readFile(path, 'utf8')).toBe(original);
    });
});
