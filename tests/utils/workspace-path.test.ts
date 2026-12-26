import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorkspace, type Workspace } from '../../src/core/workspace.js';
import { resolveSafePath } from '../../src/utils/safe-path.js';

describe('resolveSafePath with an explicit workspace', () => {
    let base: string;
    let workspace: Workspace;

    beforeEach(async () => {
        base = await mkdtemp(join(tmpdir(), 'workspace-path-'));
        // 权限策略只检查工作区内部的路径。
        const root = join(base, 'node_modules', 'project');
        await mkdir(join(root, 'tests'), { recursive: true });
        await writeFile(join(root, 'README.md'), 'fixture');
        workspace = await createWorkspace(root);
    });

    afterEach(async () => {
        await rm(base, { recursive: true, force: true });
    });

    it.each(['.', 'tests', 'README.md', 'tests/../README.md'])('resolves %s without cwd', async input => {
        await expect(resolveSafePath(workspace, input)).resolves.toBe(join(workspace.root, input));
    });

    it('preserves spaces in the actual file name', async () => {
        const name = ' report.md ';
        const target = join(workspace.root, name);
        await writeFile(target, '');
        await expect(resolveSafePath(workspace, name)).resolves.toBe(target);
    });

    it.each(['', '  ', 'a\0b', '../project-backup/file.ts', '../../outside'])('rejects %j before lookup', async input => {
        await expect(resolveSafePath(workspace, input)).rejects.toThrow(/empty|NUL|outside/);
    });

    it('rejects even an absolute path inside the workspace', async () => {
        await expect(resolveSafePath(workspace, workspace.root)).rejects.toThrow(/Absolute/);
    });

    it('checks the requested name even if the link target is allowed', async () => {
        await symlink('README.md', join(workspace.root, '.env.json'));
        await expect(resolveSafePath(workspace, '.env.json')).rejects.toThrow(/sensitive/);
    });

    it('checks the actual file behind an allowed name', async () => {
        await writeFile(join(workspace.root, 'secrets.json'), '{}');
        await symlink('secrets.json', join(workspace.root, 'alias.json'));
        await expect(resolveSafePath(workspace, 'alias.json')).rejects.toThrow(/sensitive/);
    });

    it('rejects links to sibling folders with a common prefix', async () => {
        const sibling = workspace.root + '-backup';
        await mkdir(sibling);
        await symlink(sibling, join(workspace.root, 'alias'), 'dir');
        await expect(resolveSafePath(workspace, 'alias')).rejects.toThrow(/outside/);
    });

    it('rejects a redirected root even when the new target contains the requested file', async () => {
        const moved = workspace.root + '-moved';
        await rename(workspace.root, moved);
        await symlink(moved, workspace.root, 'dir');
        await expect(resolveSafePath(workspace, 'README.md')).rejects.toThrow(/root has changed/);
    });
});
