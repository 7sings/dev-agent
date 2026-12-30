import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatApproval } from '../../src/cli/approval.js';
import { createWorkspaceToolOptions, resolveFileToolOptions } from '../../src/cli/workspace.js';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import { createBuiltinRegistry } from '../../src/tools/builtins.js';

describe.skipIf(process.platform === 'win32')('CLI write mode', () => {
    let home: string;
    let project: string;
    let store: string;

    beforeEach(async () => {
        home = await realpath(await mkdtemp(join(tmpdir(), 'agent-home-')));
        vi.stubEnv('HOME', home);
        project = join(home, 'project');
        await mkdir(project);
        const id = createHash('sha256').update(project).digest('hex');
        store = join(home, '.dev-agent', 'workspaces', id, 'snapshots');
    });
    afterEach(async () => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        await rm(home, { recursive: true, force: true });
    });

    async function init(...flags: string[]) {
        const parsed = await resolveFileToolOptions(['--workspace', project, ...flags]);
        return createWorkspaceToolOptions(parsed);
    }

    it('keeps read and create modes independent of the snapshot store', async () => {
        for (const opts of [await init(), await init('--allow-create-file')]) {
            expect(opts).not.toHaveProperty('snapshotStore');
            expect(createBuiltinRegistry(opts).registry.get('edit_file')).toBeUndefined();
        }
        expect(await readdir(home)).toEqual(['project']);
    });

    it('supports concurrent setup and gives write precedence in either order', async () => {
        const options = await Promise.all([
            init('--allow-write', '--allow-create-file'),
            init('--allow-create-file', '--allow-write'),
        ]);
        for (const opts of options) {
            expect(opts.mode).toBe('write');
            expect(createBuiltinRegistry(opts).initialActiveTools).toEqual(
                expect.arrayContaining(['create_file', 'edit_file']),
            );
        }
        expect((await stat(store)).mode & 0o077).toBe(0);
    });

    it.each([0, 1, 2, 3])('rejects symlinks at level %i before creating descendants', async level => {
        const link = join(home, ...store.slice(home.length + 1).split('/').slice(0, level + 1));
        await mkdir(join(link, '..'), { recursive: true });
        await symlink(project, link, 'dir');
        await expect(init('--allow-write')).rejects.toThrow();
        expect(await readdir(project)).toEqual([]);
    });

    it('rejects regular files in place of a directory', async () => {
        await writeFile(join(home, '.dev-agent'), 'keep');
        await expect(init('--allow-write')).rejects.toThrow();
        expect(await readFile(join(home, '.dev-agent'), 'utf8')).toBe('keep');
    });

    it.each(['approved', 'rejected'] as const)('handles an %s edit through Graph', async decision => {
        const opts = await init('--allow-write');
        if (opts.mode !== 'write') throw new Error('Expected write mode');
        const { registry, artifactRoot } = createBuiltinRegistry(opts);
        const fileName = 'demo.ts';
        const file = join(project, fileName);
        const original = 'old\n';
        const newString = 'new\x1b[31m' + 'x'.repeat(220) + 'end';
        await writeFile(file, original);
        const llm = new LLMClient({ apiKey: 'test', baseURL: 'https://example.invalid', model: 'test' });
        vi.spyOn(llm, 'complete').mockRejectedValue(new Error('Unexpected model call'))
            .mockResolvedValueOnce({
                role: 'assistant', content: null, refusal: null,
                tool_calls: [{ id: 'edit', type: 'function', function: {
                    name: 'edit_file', arguments: JSON.stringify({ fileName, oldString: 'old', newString }),
                } }],
            })
            .mockResolvedValueOnce({ role: 'assistant', content: 'ok', refusal: null });
        const agent = new GraphAgentRuntime(llm, registry, undefined, artifactRoot);
        const first = await agent.start([{ role: 'user', content: 'edit' }], { llmMaxRetries: 0 });
        if (first.status !== 'interrupted') throw new Error('Expected approval');
        const request = first.approvalRequest;
        const pending = request.pendingApprovalList[0];
        if (pending?.toolName !== 'edit_file') throw new Error('Expected edit');
        expect(formatApproval(pending)).toContain('Diff truncated');
        const full = formatApproval(pending, 'full');
        expect(full).toContain('-old');
        expect(full).toContain('+new\\x1b[31m');
        expect(full).toContain('end');
        expect(full).not.toContain('\x1b');
        expect(await readFile(file, 'utf8')).toBe(original);
        const result = await agent.resume(first.taskId, {
            taskId: first.taskId, requestId: request.requestId,
            decisions: [{ toolCallId: 'edit', fingerprint: pending.fingerprint, decision }],
        });
        expect(result.status).toBe('completed');
        if (decision === 'approved') {
            expect(await readFile(file, 'utf8')).toBe(newString + '\n');
            expect(await opts.snapshotStore.load(pending.snapshot.contentHash)).toEqual(Buffer.from(original));
        } else {
            expect(await readFile(file, 'utf8')).toBe(original);
            expect(await readdir(store)).toEqual([]);
        }
    });
});
