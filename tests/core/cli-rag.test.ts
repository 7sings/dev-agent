import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig, template } from '../../src/cli/config.js';
import { prepareSemanticSearch } from '../../src/cli/semantic-search.js';
import { resolveFileToolOptions } from '../../src/cli/workspace.js';

const defaults = parseConfig(template, {});
const rag = { ...defaults.rag, enabled: true, directory: 'lib' };
const embedded: string[] = [];
const provider = {
    async embed(texts: readonly string[]) {
        embedded.push(...texts);
        return texts.map(() => [1, 0]);
    },
};
let root: string;
let file: string;

beforeEach(async () => {
    embedded.length = 0;
    root = await realpath(await mkdtemp(join(tmpdir(), 'cli-rag-')));
    await mkdir(join(root, 'lib'));
    file = join(root, 'lib', 'a.ts');
    await writeFile(file, 'export const value = 1;');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('CLI defaults', () => {
    it('keeps previous files valid and honors RAG overrides', () => {
        const old = JSON.stringify({ models: defaults.models, defaultModel: defaults.defaultModel });
        expect(parseConfig(old, {})).toEqual(defaults);
        expect(defaults.fileAccess).toBe('read');
        expect(defaults.rag.enabled).toBe(false);
        expect(parseConfig(old, { RAG_EXPERIMENT: '1', RAG_MODEL_ID: 'custom' }).rag)
            .toMatchObject({ enabled: true, modelId: 'custom' });
    });

    it('rejects invalid permissions, budgets and chunking', () => {
        for (const override of [{ fileAccess: 'auto' }, { rag: { chunkSize: 10, overlap: 10 } },
            { context: { contextWindow: 1 } }, { toolTimeoutMs: 0 }, { maxToolConcurrency: 0 }]) {
            expect(() => parseConfig(JSON.stringify({ ...defaults, ...override }), {})).toThrow();
        }
    });

    it('allows temporary downgrades and explicit CLI overrides', async () => {
        const config = { workspace: root, fileAccess: 'write' as const };
        expect(await resolveFileToolOptions([], config)).toMatchObject({ workspace: { root }, mode: 'write' });
        expect(await resolveFileToolOptions(['--read-only', '--no-rag'], config))
            .toMatchObject({ mode: 'read', rag: false });
        expect(await resolveFileToolOptions(['--allow-create-file', '--rebuild'], config))
            .toMatchObject({ mode: 'create', rag: true, rebuild: true });
        expect(await resolveFileToolOptions(['--workspace', join(root, 'lib'), '--allow-write', '--rag'], defaults))
            .toMatchObject({ workspace: { root: join(root, 'lib') }, mode: 'write', rag: true });
        await expect(resolveFileToolOptions(['--no-rag', '--rag'])).rejects.toThrow();
    });
});

describe('semantic_search_code', () => {
    it('restores, updates and deletes entries and respects workspace paths', async () => {
        await writeFile(join(root, 'lib', 'secrets.json'), '{"token":"secret"}');
        await writeFile(join(root, 'outside.ts'), 'not indexed');
        const start = () => prepareSemanticSearch(root, rag, provider, root);
        expect((await start()).stats.embeddedChunks).toBe(1);
        const { tool, stats } = await start();
        expect(stats.embeddedChunks).toBe(0);
        expect(embedded).toEqual(['export const value = 1;']);
        await writeFile(file, 'export const value = 2;');
        expect(await tool.execute({ query: 'value' })).toMatchObject({
            matches: [{ path: 'lib/a.ts', content: 'export const value = 2;', score: 1 }],
        });
        await rm(file);
        expect(await tool.execute({ query: 'value' })).toEqual({ matches: [] });
    });

    it('rebuilds on explicit request and when the embedding identity changes', async () => {
        for (const config of [rag, { ...rag, rebuild: true }, { ...rag, modelId: 'new' }]) {
            expect((await prepareSemanticSearch(root, config, provider, root)).stats.embeddedChunks).toBe(1);
        }
    });

    it('blocks out-of-workspace and hidden or linked roots before embedding', async () => {
        await symlink(join(root, 'lib'), join(root, 'link'));
        for (const directory of ['..', '.git', 'node_modules', 'link', root]) {
            await expect(prepareSemanticSearch(root, { ...rag, directory }, provider, root)).rejects.toThrow();
        }
        expect(embedded).toEqual([]);
    });
});
