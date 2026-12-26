import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
} from 'vitest';

import path from 'node:path';
import { symlink, writeFile } from 'node:fs/promises';

import { resolveSourcePath } from '../../src/tools/source-path.js';
import { createWorkspace } from '../helpers/workspace.js';

describe('resolveSourcePath', () => {
    let workspace: Awaited<ReturnType<typeof createWorkspace>>;

    beforeEach(async () => {
        workspace = await createWorkspace();
    });

    afterEach(async () => {
        await workspace?.cleanup();
    });

    it('should allow the src root directory', async () => {
        await expect(
            resolveSourcePath('src')
        ).resolves.toBe(
            path.join(workspace.root, 'src')
        );
    });

    it('should allow a nested directory', async () => {
        await expect(
            resolveSourcePath('src/core')
        ).resolves.toBe(
            path.join(workspace.root, 'src/core')
        );
    });

    it('should allow a file inside src', async () => {
        await expect(
            resolveSourcePath('src/core/agent.ts')
        ).resolves.toBe(
            path.join(workspace.root, 'src/core/agent.ts')
        );
    });

    it.each([
        '.',
        'src/..',
        '.env',
        'src/../.env',
        'src-backup/config.ts',
        '../',
        'src/core/../../.env',
    ])('should reject paths outside src: %s', async (input) => {
        await expect(
            resolveSourcePath(input)
        ).rejects.toThrow(
            'Target path is outside the allowed root'
        );
    });

    it('should reject absolute paths', async () => {
        const absolutePath = path.join(
            workspace.root,
            'src/core/agent.ts'
        );

        await expect(
            resolveSourcePath(absolutePath)
        ).rejects.toThrow(
            'Absolute paths are not allowed'
        );
    });

    it('should allow filenames starting with two dots', async () => {
        const target = path.join(
            workspace.root,
            'src/..config.ts'
        );

        await writeFile(target, 'export {};');

        await expect(
            resolveSourcePath('src/..config.ts')
        ).resolves.toBe(target);
    });

    it('should preserve spaces in filenames', async () => {
        const target = path.join(
            workspace.root,
            'src/example.ts '
        );

        await writeFile(target, 'export {};');

        await expect(
            resolveSourcePath('src/example.ts ')
        ).resolves.toBe(target);
    });

    it('should reject a nonexistent path', async () => {
        await expect(
            resolveSourcePath('src/missing.ts')
        ).rejects.toMatchObject({
            code: 'ENOENT',
        });
    });

    it('should reject symbolic links pointing outside src', async () => {
        await symlink(
            path.join(workspace.root, '.env'),
            path.join(workspace.root, 'src/external-link.ts')
        );

        await expect(
            resolveSourcePath('src/external-link.ts')
        ).rejects.toThrow(
            'Target path is outside the allowed root'
        );
    });

    it('should allow symbolic links pointing inside src', async () => {
        const target = path.join(
            workspace.root,
            'src/core/agent.ts'
        );

        await symlink(
            target,
            path.join(workspace.root, 'src/internal-link.ts')
        );

        await expect(
            resolveSourcePath('src/internal-link.ts')
        ).resolves.toBe(target);
    });

    it.each([
        '',
        '   ',
    ])('should reject empty paths: %j', async (input) => {
        await expect(
            resolveSourcePath(input)
        ).rejects.toThrow('Path cannot be empty');
    });
});