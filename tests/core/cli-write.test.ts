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
        expect(await opts.editHistory?.list(fileName)).toHaveLength(decision === 'approved' ? 1 : 0);
        if (decision === 'approved') {
            expect(await readFile(file, 'utf8')).toBe(newString + '\n');
            expect(await opts.snapshotStore.load(pending.snapshot.contentHash)).toEqual(Buffer.from(original));
        } else {
            expect(await readFile(file, 'utf8')).toBe(original);
            expect(await readdir(store)).toEqual([]);
        }
    });

    it('重开工作区后能按提交顺序还原 A → B → C，保留任务、权限及原始字节', async () => {
        const opts = await init('--allow-write');
        if (opts.mode !== 'write') throw new Error('Expected write mode');
        const fileName = 'Demo.ts';
        const file = join(project, fileName);
        await writeFile(file, 'A\r\n', { mode: 0o640 });
        const mode = (await stat(file)).mode & 0o777;
        const { registry, artifactRoot } = createBuiltinRegistry(opts);
        const llm = new LLMClient({ apiKey: 'test', baseURL: 'https://example.invalid', model: 'test' });
        const mock = vi.spyOn(llm, 'complete').mockRejectedValue(new Error('Unexpected model call'));
        const agent = new GraphAgentRuntime(llm, registry, undefined, artifactRoot);
        const tasks: string[] = [];
        for (const [oldString, newString] of [['A', '乙'], ['乙', 'C']] as const) {
            mock.mockResolvedValueOnce({
                role: 'assistant', content: null, refusal: null,
                tool_calls: [{ id: 'edit', type: 'function', function: {
                    name: 'edit_file', arguments: JSON.stringify({ fileName, oldString, newString }),
                } }],
            }).mockResolvedValueOnce({ role: 'assistant', content: 'ok', refusal: null });
            const started = await agent.start([{ role: 'user', content: 'edit' }], { llmMaxRetries: 0 });
            if (started.status !== 'interrupted') throw new Error('Expected approval');
            const { requestId, pendingApprovalList } = started.approvalRequest;
            tasks.push(started.taskId);
            const result = await agent.resume(started.taskId, {
                taskId: started.taskId, requestId,
                decisions: pendingApprovalList.map(({ toolCallId, fingerprint }) =>
                    ({ toolCallId, fingerprint, decision: 'approved' as const })),
            });
            expect(result.status).toBe('completed');
            expect(await readFile(file, 'utf8')).toBe(newString + '\r\n');
        }

        const reopened = await init('--allow-write');
        if (reopened.mode !== 'write' || !reopened.editHistory) throw new Error('Missing history');
        const rows = await reopened.editHistory.list(fileName);
        const hash = (value: string) => createHash('sha256').update(value + '\r\n').digest('hex');
        expect(rows).toMatchObject([
            { id: 1, taskId: tasks[0], beforeHash: hash('A'), afterHash: hash('乙'), beforeMode: mode, afterMode: mode },
            { id: 2, taskId: tasks[1], beforeHash: hash('乙'), afterHash: hash('C'), beforeMode: mode, afterMode: mode },
        ]);
        for (const row of rows) {
            const bytes = await reopened.snapshotStore.load(row.snapshotId);
            expect(createHash('sha256').update(bytes).digest('hex')).toBe(row.beforeHash);
        }
        expect(await reopened.editHistory.list('other.ts')).toEqual([]);
        expect(await reopened.editHistory.list()).toEqual(rows);
        expect((await stat(file)).mode & 0o777).toBe(mode);
    });

    it('文件提交失败时 SQLite 记录回滚，数据库不能打开时不执行替换', async () => {
        const opts = await init('--allow-write');
        if (opts.mode !== 'write' || !opts.editHistory) throw new Error('Missing history');
        const entry = { taskId: 'test', filePath: 'a.ts', snapshotId: 'a'.repeat(64),
            beforeHash: 'a'.repeat(64), afterHash: 'b'.repeat(64), beforeMode: 420, afterMode: 420 };
        const failure = new Error('rename failed');
        await expect(opts.editHistory.apply(entry, async () => { throw failure; })).rejects.toBe(failure);
        expect(await opts.editHistory.list()).toEqual([]);

        const db = join(store, '..', 'edits.sqlite');
        await rm(db);
        const target = join(project, 'untouched');
        await writeFile(target, 'original');
        await symlink(target, db);
        const replace = vi.fn(async () => {});
        await expect(opts.editHistory.apply(entry, replace)).rejects.toThrow();
        expect(replace).not.toHaveBeenCalled();
        expect(await readFile(target, 'utf8')).toBe('original');
    });
});
