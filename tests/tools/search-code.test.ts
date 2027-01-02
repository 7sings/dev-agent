import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { join, resolve } from 'node:path';
import { mkdir, writeFile, symlink } from 'node:fs/promises';
import { buildRipgrepArgs, parseRipgrepOutput, searchCodeParameters, searchCodeTool } from '../../src/tools/search-code';
import { runRipgrep, OutputLimitError } from '../../src/utils/ripgrep';
import { ToolRegistry } from '../../src/tools/registry';
import { createWorkspace } from '../helpers/workspace';

vi.mock('../../src/utils/ripgrep', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../src/utils/ripgrep')>(),
    runRipgrep: vi.fn(),
}));

function match(text: string, line = 1, path = 'src/core/agent.ts') {
    return JSON.stringify({ type: 'match', data: {
        path: { text: path }, lines: { text }, line_number: line,
        submatches: [], absolute_offset: 0,
    } });
}

describe('searchCodeParameters and buildRipgrepArgs', () => {
    it('fills defaults', () => {
        expect(searchCodeParameters.parse({ query: 'foo' })).toEqual({
            query: 'foo', path: 'src', ignoreCase: false, maxResults: 30,
        });
    });
    it.each(['', '  ', '\t', 'a\n', 'a\r', 'a\0', 'a'.repeat(201)])('rejects invalid query %j', query => {
        expect(() => searchCodeParameters.parse({ query })).toThrow();
    });
    it.each([0, 101, 1.5, NaN, Infinity])('rejects invalid maxResults %s', maxResults => {
        expect(() => searchCodeParameters.parse({ query: 'x', maxResults })).toThrow();
    });
    it.each([{ path: '' }, { path: 'a\0' }, { ignoreCase: 'true' }, { follow: true }])('rejects invalid options %j', options => {
        expect(() => searchCodeParameters.parse({ query: 'x', ...options })).toThrow();
    });
    it('builds literal, bounded arguments with ordered filters and no mutation', () => {
        const args = searchCodeParameters.parse({ query: '--follow', ignoreCase: true });
        const before = { ...args };
        const path = resolve('src');
        const result = buildRipgrepArgs(args, path);
        expect(result).toEqual([
            '--json', '--fixed-strings', '--no-config', '--no-follow', '--max-filesize=64K',
            '--ignore-case', '--iglob', '*.{ts,tsx,js,jsx,json,md}',
            '--iglob', '!.git', '--iglob', '!node_modules',
            '--iglob', '!.npmrc', '--iglob', '!.netrc', '--iglob', '!.git-credentials',
            '--iglob', '!credentials.json', '--iglob', '!secrets.json',
            '--iglob', '!service-account.json', '--iglob', '!.env',
            '--iglob', '!dev-agent.jsonc', '--iglob', '!.env.*',
            '--iglob', '!*.pem', '--iglob', '!*.key',
            '--', '--follow', path,
        ]);
        expect(args).toEqual(before);
    });
    it('preserves query whitespace and defaults to case-sensitive search', () => {
        const result = buildRipgrepArgs(searchCodeParameters.parse({ query: ' a.b ' }), resolve('src'));
        expect(result).not.toContain('--ignore-case');
        expect(result.slice(-3)).toEqual(['--', ' a.b ', resolve('src')]);
    });
});

describe('parseRipgrepOutput', () => {
    it('ignores non-match and blank events, preserves formatting and normalizes paths', () => {
        const input = ['  ', '{"type":"begin"}', match('  你好 🚀  \r\n', 9, resolve('src/core/agent.ts')),
            '{"type":"end"}', match('no newline', 2, 'src/types.ts'), '{"type":"summary"}', ''].join('\n');
        expect(parseRipgrepOutput(input, 2)).toEqual({
            matches: [
                { path: join('src', 'core', 'agent.ts'), line: 9, text: '  你好 🚀  ' },
                { path: join('src', 'types.ts'), line: 2, text: 'no newline' },
            ], truncated: false,
        });
    });
    it('returns no matches for empty or non-match output', () => {
        expect(parseRipgrepOutput('', 1)).toEqual({ matches: [], truncated: false });
        expect(parseRipgrepOutput('{"type":"summary"}\n', 1)).toEqual({ matches: [], truncated: false });
    });
    it('truncates only after another valid match', () => {
        expect(parseRipgrepOutput(match('a'), 1).truncated).toBe(false);
        expect(parseRipgrepOutput([match('a'), match('b', 2)].join('\n'), 1)).toEqual({
            matches: [{ path: join('src', 'core', 'agent.ts'), line: 1, text: 'a' }], truncated: true,
        });
    });
    it.each(['{bad json}', '{"type":"match"}', match('x', 0), match('x', -1),
        match('x', 1.5), match('x', Number.MAX_SAFE_INTEGER + 1), match('x', 1, ''),
        '{"type":"match","data":{"path":{"text":"src/a.ts"},"lines":{"bytes":"eA=="},"line_number":1}}',
        '{"type":"match","data":{"path":{"bytes":"eA=="},"lines":{"text":"x"},"line_number":1}}'
    ])('rejects malformed match or JSON %s', input => {
        expect(() => parseRipgrepOutput(input, 30)).toThrow();
    });
    it('validates the extra match before truncating', () => {
        expect(() => parseRipgrepOutput(match('a') + '\n{"type":"match"}', 1)).toThrow();
    });
    it.each([0, -1, 101, 1.5, NaN, Infinity])('rejects invalid parser budget %s', budget => {
        expect(() => parseRipgrepOutput('', budget)).toThrow('Invalid maxResults');
    });
});

describe('searchCodeTool composition', () => {
    let workspace: Awaited<ReturnType<typeof createWorkspace>>;
    beforeEach(async () => {
        vi.resetAllMocks();
        workspace = await createWorkspace();
        vi.mocked(runRipgrep).mockResolvedValue({ stdout: '', stderr: '', exitCode: 1 });
    });
    afterEach(async () => {
        await workspace?.cleanup();
    });
    it('uses safe path, defaults, signal and parser through Registry', async () => {
        const controller = new AbortController();
        const registry = new ToolRegistry();
        registry.register(searchCodeTool);
        vi.mocked(runRipgrep).mockResolvedValueOnce({
            stdout: match('hello\n', 1, join(workspace.root, 'src/core/agent.ts')),
            stderr: '', exitCode: 0,
        });
        const result = await registry.execute('search_code', { query: 'hello', path: 'src/core' }, { signal: controller.signal });
        expect(runRipgrep).toHaveBeenCalledExactlyOnceWith(
            buildRipgrepArgs(searchCodeParameters.parse({ query: 'hello', path: 'src/core' }), join(workspace.root, 'src/core')),
            { signal: controller.signal }
        );
        expect(result).toEqual({ matches: [{ path: join('src', 'core', 'agent.ts'), line: 1, text: 'hello' }], truncated: false });
        expect(registry.getSchemas()).toContainEqual(searchCodeTool.schema);
    });
    it('returns empty result for exit 1', async () => {
        await expect(searchCodeTool.execute({ query: 'missing' })).resolves.toEqual({ matches: [], truncated: false });
    });
    it.each(['src-backup', 'src/../src-backup', 'src/core/agent.ts', 'src/missing'])('rejects invalid search target %s before spawn', async path => {
        await expect(searchCodeTool.execute({ query: 'x', path })).rejects.toThrow();
        expect(runRipgrep).not.toHaveBeenCalled();
    });
    it('rejects absolute paths and outside directory symlinks', async () => {
        await mkdir(join(workspace.root, 'outside'));
        await writeFile(join(workspace.root, 'outside/secret.ts'), 'fake');
        await symlink(join(workspace.root, 'outside'), join(workspace.root, 'src/link'), 'dir');
        await expect(searchCodeTool.execute({ query: 'x', path: join(workspace.root, 'src') })).rejects.toThrow();
        await expect(searchCodeTool.execute({ query: 'x', path: 'src/link' })).rejects.toThrow();
        expect(runRipgrep).not.toHaveBeenCalled();
    });
    it('propagates process errors unchanged', async () => {
        const error = new OutputLimitError('stdout', 256 * 1024);
        vi.mocked(runRipgrep).mockRejectedValueOnce(error);
        await expect(searchCodeTool.execute({ query: 'x' })).rejects.toBe(error);
    });
    it('preserves pre-abort and does not invoke process', async () => {
        const controller = new AbortController();
        const reason = { code: 'cancelled' };
        controller.abort(reason);
        await expect(searchCodeTool.execute({ query: 'x' }, { signal: controller.signal })).rejects.toBe(reason);
        expect(runRipgrep).not.toHaveBeenCalled();
    });
    it('checks cancellation after process success, before parsing', async () => {
        const controller = new AbortController();
        const reason = new Error('cancelled');
        vi.mocked(runRipgrep).mockImplementationOnce(async () => {
            controller.abort(reason);
            return { stdout: '{invalid json}', stderr: '', exitCode: 0 };
        });
        await expect(searchCodeTool.execute({ query: 'x' }, { signal: controller.signal })).rejects.toBe(reason);
    });
});
