import { createApprovalAdapterRegistry } from '../../src/core/approval-adapter.js';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorkspaceToolOptions, resolveFileToolOptions } from '../../src/cli/workspace.js';
import { createWorkspace } from '../../src/core/workspace.js';
import { createPendingApproval } from '../../src/core/approval.js';
import { guardApprovedTool } from '../../src/core/tool-guard.js';
import { createBuiltinRegistry } from '../../src/tools/builtins.js';
import { parseRipgrepOutput } from '../../src/tools/search-code.js';
import { resolveSafeCreatePath } from '../../src/utils/safe-create-path.js';

let base: string;
let root: string;
beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'workspace-tools-')));
    root = join(base, 'project');
    await mkdir(join(root, 'src', 'utils'), { recursive: true });
    await writeFile(join(root, 'README.md'), 'project marker');
});
afterEach(async () => {
    await rm(base, { recursive: true, force: true });
});

describe('CLI workspace', () => {
    it('defaults to cwd with no create capability', async () => {
        const options = await resolveFileToolOptions([]);
        expect(options.workspace.root).toBe(await realpath(process.cwd()));
        expect(createBuiltinRegistry(await createWorkspaceToolOptions(options)).registry.get('create_file')).toBeUndefined();
    });

    it('opts into creation in the current workspace without a temporary output directory', async () => {
        const options = await resolveFileToolOptions(['--allow-create-file']);
        expect(createBuiltinRegistry(await createWorkspaceToolOptions(options)).artifactRoot).toBe(await realpath(process.cwd()));
    });

    it.each([['--workspace'], ['--workspace='], ['--workspace=.', '--workspace=.'], ['--wrong']])(
        'rejects invalid flags %s', async (...args) => {
            await expect(resolveFileToolOptions(args)).rejects.toThrow();
        },
    );

    it('binds independent roots without changing process.cwd()', async () => {
        const cwd = process.cwd();
        await writeFile(join(base, 'README.md'), 'other marker');
        const a = createBuiltinRegistry(await createWorkspaceToolOptions(await resolveFileToolOptions(['--workspace', relative(cwd, root)])));
        const b = createBuiltinRegistry(await createWorkspaceToolOptions(await resolveFileToolOptions(['--workspace=' + base])));
        const read = { path: 'README.md' };
        const [first, second] = await Promise.all([
            a.registry.execute('read_file', read), b.registry.execute('read_file', read),
        ]);
        expect(first).toMatchObject({ path: 'README.md', content: 'project marker' });
        expect(second).toMatchObject({ path: 'README.md', content: 'other marker' });
        expect(process.cwd()).toBe(cwd);
        await expect(a.registry.execute('read_file', { path: '../README.md' })).rejects.toThrow(/outside/);
        expect(a.initialActiveTools).not.toContain('create_file');
    });

    it('lists the workspace root without exposing denied entries', async () => {
        await mkdir(join(root, 'node_modules'));
        await writeFile(join(root, '.env.test'), 'fixture');
        const { registry } = createBuiltinRegistry({ workspace: await createWorkspace(root) });
        const entries = await registry.execute('list_directory', { path: '.' });
        expect(entries).toHaveLength(2);
        expect(entries).toContainEqual({ name: 'README.md', type: 'file' });
    });

    it.skipIf(spawnSync('rg', ['--version']).status !== 0)('searches from the workspace root by default', async () => {
        await writeFile(join(root, 'secrets.json'), 'project marker');
        const { registry } = createBuiltinRegistry({ workspace: await createWorkspace(root) });
        await expect(registry.execute('search_code', { query: 'project marker' })).resolves.toMatchObject({
            matches: [{ path: 'README.md', line: 1, text: 'project marker' }],
        });
    });

    it('filters out-of-root results before applying the search budget', () => {
        const events = ['../outside.ts', 'src/inside.ts'].map(text => JSON.stringify({
            type: 'match', data: { path: { text }, lines: { text: 'ok' }, line_number: 1 },
        })).join('\n');
        expect(parseRipgrepOutput(events, 1, root)).toEqual({
            matches: [{ path: join('src', 'inside.ts'), line: 1, text: 'ok' }], truncated: false,
        });
    });
});

describe('workspace create_file', () => {
    const args = { fileName: 'src/utils/add.ts', content: 'export const answer = 42;' };
    const policyContext = {
        deniedTools: new Set<string>(), approvalRequiredTools: new Set<string>(),
        approvableTools: new Set(['create_file']),
    };

    it('approves and reads back the same nested path, without overwriting', async () => {
        const options = await resolveFileToolOptions(['--allow-create-file', '--workspace', root]);
        const { registry, artifactRoot } = createBuiltinRegistry(await createWorkspaceToolOptions(options));
        const tool = registry.get('create_file');
        if (!tool || !artifactRoot) throw new Error('Missing create tool');
        expect(tool.permission).toBe('ask');
        const approvalAdapters = createApprovalAdapterRegistry({ root: artifactRoot });
        const pendingApproval = await createPendingApproval('call', 'create_file', args, approvalAdapters);
        expect(pendingApproval.snapshot.absolutePath).toBe(join(root, args.fileName));
        expect(await readdir(join(root, 'src/utils'))).toEqual([]);
        const decision = { toolCallId: 'call', decision: 'approved' as const, fingerprint: pendingApproval.fingerprint };
        const input = { pendingApproval, tool, policyContext, decision, approvalAdapters, artifactRoot };
        expect(await guardApprovedTool(input)).toEqual({ kind: 'pass' });
        await tool.execute(args);
        await expect(tool.execute({ ...args, content: 'other' })).rejects.toMatchObject({ code: 'EEXIST' });
        expect(await readFile(join(root, args.fileName), 'utf8')).toBe(args.content);
        await expect(registry.execute('read_file', { path: args.fileName })).resolves.toMatchObject({
            path: join('src', 'utils', 'add.ts'), content: args.content,
        });
    });

    it('rejects a tool bound to a different directory even with valid approval data', async () => {
        const tool = createBuiltinRegistry(base).registry.get('create_file');
        if (!tool) throw new Error('Missing create tool');
        const approvalAdapters = createApprovalAdapterRegistry({ root });
        const pendingApproval = await createPendingApproval('call', 'create_file', args, approvalAdapters);
        const decision = { toolCallId: 'call', decision: 'approved' as const, fingerprint: pendingApproval.fingerprint };
        expect(await guardApprovedTool({ tool, decision, policyContext, approvalAdapters, artifactRoot: root, pendingApproval }))
            .toMatchObject({ kind: 'deny' });
    });

    it.each(['src/../evil.ts', '../evil.ts', 'src/.git/config', 'src//evil.ts', 'src/./evil.ts',
        'src\\evil.ts', 'src/.env', 'src/PACKAGE.JSON', 'src/key.PEM', 'src/utils/'])(
        'rejects unsafe paths %s', async name => {
            await expect(resolveSafeCreatePath(root, name)).rejects.toThrow();
        },
    );

    it('does not create a missing parent during approval', async () => {
        const adapters = createApprovalAdapterRegistry({ root });
        await expect(createPendingApproval('call', 'create_file', {
            ...args, fileName: 'newdir/foo.ts',
        }, adapters)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await readdir(root)).not.toContain('newdir');
    });

    it('rejects a changed parent at approval recheck and execution', async () => {
        const { registry } = createBuiltinRegistry({ workspace: await createWorkspace(root), mode: 'create' });
        const tool = registry.get('create_file');
        if (!tool) throw new Error('Missing create tool');
        const approvalAdapters = createApprovalAdapterRegistry({ root });
        const pendingApproval = await createPendingApproval('call', 'create_file', args, approvalAdapters);
        const decision = { toolCallId: 'call', decision: 'approved' as const, fingerprint: pendingApproval.fingerprint };
        const parent = join(root, 'src/utils');
        await rename(parent, join(root, 'src/old'));
        await symlink(base, parent, 'dir');
        expect(await guardApprovedTool({ tool, decision, policyContext, approvalAdapters, artifactRoot: root, pendingApproval }))
            .toMatchObject({ kind: 'deny' });
        await expect(tool.execute(args)).rejects.toThrow();
        expect(await readdir(base)).toEqual(['project']);
    });
});
