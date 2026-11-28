import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
} from 'vitest';

import { z } from 'zod';

import { listDirectoryTool } from '../../src/tools/list-directory.js';
import { createWorkspace } from '../helpers/workspace.js';

describe('listDirectoryTool', () => {
    let workspace: Awaited<ReturnType<typeof createWorkspace>>;

    beforeEach(async () => {
        workspace = await createWorkspace();
    });

    afterEach(async () => {
        await workspace?.cleanup();
    });

    it('should list files and directories', async () => {
        const result = await listDirectoryTool.execute({
            path: 'src',
        });

        expect(result).toEqual(
            expect.arrayContaining([
                {
                    name: 'core',
                    type: 'directory',
                },
                {
                    name: 'types.ts',
                    type: 'file',
                },
            ])
        );

        expect(result).toHaveLength(2);
    });

    it('should list a nested directory', async () => {
        const result = await listDirectoryTool.execute({
            path: 'src/core',
        });

        expect(result).toEqual([
            {
                name: 'agent.ts',
                type: 'file',
            },
        ]);
    });

    it.each([
        null,
        undefined,
        123,
        'src',
        {},
        { path: 123 },
        { path: null },
        { path: '' },
        { path: '   ' },
        { path: '\t\n' },
        { path: 'src', extra: true },
    ])('should reject invalid arguments: %j', async (args) => {
        await expect(
            listDirectoryTool.execute(args)
        ).rejects.toThrow(z.ZodError);
    });

    it('should reject directories outside src', async () => {
        await expect(
            listDirectoryTool.execute({
                path: 'src-backup',
            })
        ).rejects.toThrow(
            'Target path is outside the allowed root'
        );
    });

    it('should reject a nonexistent directory', async () => {
        await expect(
            listDirectoryTool.execute({
                path: 'src/missing',
            })
        ).rejects.toThrow();
    });

    it('should reject a file used as a directory', async () => {
        await expect(
            listDirectoryTool.execute({
                path: 'src/types.ts',
            })
        ).rejects.toThrow();
    });
});