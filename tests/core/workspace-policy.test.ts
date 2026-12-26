import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertWorkspaceAccess, isWorkspaceAccessAllowed } from '../../src/core/workspace-policy.js';
import { listDirectoryTool } from '../../src/tools/list-directory.js';
import { readFileTool } from '../../src/tools/read-file.js';
import { parseRipgrepOutput } from '../../src/tools/search-code.js';
import { resolveSafeCreatePath } from '../../src/utils/safe-create-path.js';
import { createWorkspace } from '../helpers/workspace.js';

describe('Workspace access policy', () => {
    it.each([
        '.env', '.ENV.local.json', 'src/Service-Account.JSON', 'src/.npmrc',
        'src/.git/config', 'src/NODE_MODULES/lib/a.js', 'cert/server.PEM', 'private.key',
    ])('blocks reading and creating %s', file => {
        for (const operation of ['read', 'create'] as const) {
            expect(isWorkspaceAccessAllowed(file, operation)).toBe(false);
            expect(() => assertWorkspaceAccess(file, operation)).toThrow();
        }
    });

    it.each(['src/node_modules_helper.ts', 'src/.environment.ts', 'README.md'])(
        'does not block lookalikes or ordinary files: %s', file => {
            expect(isWorkspaceAccessAllowed(file, 'read')).toBe(true);
            expect(isWorkspaceAccessAllowed(file, 'create')).toBe(true);
        },
    );

    it('allows reading package metadata but blocks creating it', async () => {
        expect(isWorkspaceAccessAllowed('lib/PACKAGE.JSON', 'read')).toBe(true);
        expect(isWorkspaceAccessAllowed('lib/PACKAGE.JSON', 'create')).toBe(false);
        await expect(resolveSafeCreatePath(process.cwd(), 'package.json')).rejects.toThrow(/denied/);
    });

    it('filters entries and checks both requested and resolved paths', async () => {
        const ws = await createWorkspace();
        try {
            const src = join(ws.root, 'src');
            await mkdir(join(src, 'node_modules'));
            await writeFile(join(src, 'service-account.json'), '{}');
            await symlink(join(src, 'types.ts'), join(src, '.env.ts'));
            await symlink(join(src, 'service-account.json'), join(src, 'alias.json'));
            const entries = await listDirectoryTool.execute({ path: 'src' });
            expect(entries).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'types.ts' })]));
            for (const name of ['node_modules', 'service-account.json', '.env.ts']) {
                expect(entries).not.toContainEqual(expect.objectContaining({ name }));
            }
            for (const name of ['.env.ts', 'alias.json']) {
                await expect(readFileTool.execute({ path: 'src/' + name })).rejects.toThrow(/sensitive/);
            }
        } finally {
            await ws.cleanup();
        }
    });

    it('drops denied matches before counting the result limit', () => {
        const stdout = ['src/.env.json', 'src/node_modules/x.js', 'src/ok.ts', 'src/SECRETS.json']
            .map(text => JSON.stringify({ type: 'match', data: {
                path: { text }, lines: { text: 'result' }, line_number: 1,
            } })).join('\n');
        expect(parseRipgrepOutput(stdout, 1)).toEqual({
            matches: [{ path: join('src', 'ok.ts'), line: 1, text: 'result' }],
            truncated: false,
        });
    });
});
