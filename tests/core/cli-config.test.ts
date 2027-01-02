import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, parseConfig, resolveModel, selectProfile } from '../../src/cli/config.js';
import { isWorkspaceAccessAllowed } from '../../src/core/workspace-policy.js';

const model = { name: 'one', model: 'vendor/chat', baseURL: 'https://example.org/v1', apiKey: '${TOKEN}' };
const settings = { defaultModel: 'one', models: [model] };

describe('CLI config', () => {
    it('creates private defaults without saving environment credentials or overwriting edits', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'agent-config-'));
        const path = join(dir, 'dev-agent.jsonc');
        try {
            const initial = await loadConfig(path, { DEEPSEEK_API_KEY: 'dummy-secret' });
            expect(initial.defaultModel).toBe('flash');
            expect(initial.models.map(p => p.name)).toEqual(['flash', 'pro']);
            expect(await readFile(path, 'utf8')).not.toContain('dummy-secret');
            if (process.platform !== 'win32') expect((await stat(path)).mode & 0o077).toBe(0);
            const custom = '// comment\n' + JSON.stringify(settings).slice(0, -1) + ',}';
            await writeFile(path, custom);
            expect((await loadConfig(path, {})).defaultModel).toBe('one');
            expect(await readFile(path, 'utf8')).toBe(custom);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it('selects by name or one-based index, rejects unknown choices', () => {
        expect(selectProfile([model], 'one')).toBe(model);
        expect(selectProfile([model], '1')).toBe(model);
        for (const choice of ['0', '2', 'foo']) expect(selectProfile([model], choice)).toBeUndefined();
    });

    it('resolves keys only from the selected profile', () => {
        expect(resolveModel(model, { LLM_API_KEY: 'other' })).toBeUndefined();
        expect(resolveModel(model, { TOKEN: 'test' })?.apiKey).toBe('test');
        expect(resolveModel({ ...model, apiKey: 'literal', thinking: 'enabled' }, {}))
            .toMatchObject({ apiKey: 'literal', thinking: { type: 'enabled' } });
    });

    it('keeps the complete legacy environment together as a separate profile', () => {
        const config = parseConfig(JSON.stringify(settings), {
            LLM_MODEL: 'other', LLM_API_KEY: 'key', LLM_BASE_URL: 'https://other.example', LLM_THINKING: '0',
        });
        expect(config.defaultModel).toBe('env');
        expect(config.models).toEqual([{ name: 'env', model: 'other', apiKey: 'key',
            baseURL: 'https://other.example', thinking: 'disabled' }, model]);
    });

    it('rejects invalid settings without exposing credentials', () => {
        for (const raw of ['{"apiKey":"secret",', ...[
            { defaultModel: 'missing' }, { models: [model, model] }, { models: [] },
            { maxIterations: 0 }, { llmTimeoutMs: -1 }, { autoReview: 'false' },
            { models: [{ ...model, apiKey: 'secret', baseURL: 'file:///tmp' }] },
        ].map(value => JSON.stringify({ ...settings, ...value }))]) {
            expect(() => parseConfig(raw, {})).toThrow(/^(?!.*secret).+$/);
        }
    });

    it('protects the profile file even if HOME is the workspace', () => {
        expect(isWorkspaceAccessAllowed('dev-agent.jsonc', 'read')).toBe(false);
        expect(isWorkspaceAccessAllowed('dev-agent.jsonc', 'create')).toBe(false);
    });
});
