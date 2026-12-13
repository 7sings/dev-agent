import {
    describe,
    expect,
    it,
    beforeEach,
    afterEach,
} from 'vitest';

import {
    mkdtemp,
    mkdir,
    writeFile,
    rm,
} from 'node:fs/promises';

import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import {
    loadPluginConfig,
} from '../../src/plugins/config';

describe('loadPluginConfig', () => {
    let workspace: string;
    let configPath: string;

    beforeEach(async () => {
        workspace = await mkdtemp(
            join(tmpdir(), 'plugin-config-')
        );

        configPath = join(workspace, 'plugins.json');
    });

    afterEach(async () => {
        await rm(workspace, {
            recursive: true,
            force: true,
        });
    });

    async function writeConfig(
        config: unknown
    ): Promise<void> {
        await writeFile(
            configPath,
            JSON.stringify(config),
            'utf8'
        );
    }

    describe('valid configuration', () => {
        it('loads enabled plugins from a JSON file', async () => {
            const config = {
                enabledPlugins: ['browser', 'github'],
            };

            await writeConfig(config);

            expect(
                await loadPluginConfig(configPath)
            ).toEqual(config);
        });

        it('supports relative config paths', async () => {
            await writeConfig({
                enabledPlugins: ['browser'],
            });

            const result = await loadPluginConfig(
                relative(process.cwd(), configPath)
            );

            expect(result.enabledPlugins).toEqual([
                'browser',
            ]);
        });

        it('accepts an explicitly empty array', async () => {
            await writeConfig({
                enabledPlugins: [],
            });

            expect(
                await loadPluginConfig(configPath)
            ).toEqual({
                enabledPlugins: [],
            });
        });

        it('applies schema defaults to an empty object', async () => {
            await writeConfig({});

            expect(
                await loadPluginConfig(configPath)
            ).toEqual({
                enabledPlugins: [],
            });
        });

        it('preserves configured plugin order', async () => {
            const enabledPlugins = [
                'github',
                'browser',
                'frontend',
            ];

            await writeConfig({ enabledPlugins });

            expect(
                (await loadPluginConfig(configPath))
                    .enabledPlugins
            ).toEqual(enabledPlugins);
        });
    });

    describe('missing configuration', () => {
        it('returns default config when file is missing', async () => {
            expect(
                await loadPluginConfig(configPath)
            ).toEqual({
                enabledPlugins: [],
            });
        });

        it('returns default config when parent directory is missing', async () => {
            expect(
                await loadPluginConfig(
                    join(workspace, 'missing', 'plugins.json')
                )
            ).toEqual({
                enabledPlugins: [],
            });
        });

        it('returns independent default configurations', async () => {
            const first = await loadPluginConfig(configPath);
            const second = await loadPluginConfig(configPath);

            first.enabledPlugins.push('browser');

            expect(second.enabledPlugins).toEqual([]);
        });
    });

    describe('invalid configuration', () => {
        it.each([
            '',
            '   ',
            '{ invalid json',
            '{"enabledPlugins":}',
        ])('rejects invalid JSON: %j', async raw => {
            await writeFile(configPath, raw, 'utf8');

            await expect(
                loadPluginConfig(configPath)
            ).rejects.toBeInstanceOf(SyntaxError);
        });

        it.each([
            { enabledPlugins: ['browser', 'browser'] },
            { enabledPlugins: ['INVALID'] },
            { enabledPlugins: 'browser' },
            { enabledPlugins: null },
            { enabledPlugins: [123] },
            { unknown: true },
            null,
            [],
        ])('rejects invalid config: %j', async config => {
            await writeConfig(config);

            await expect(
                loadPluginConfig(configPath)
            ).rejects.toMatchObject({
                name: 'ZodError',
            });
        });
    });

    describe('filesystem errors', () => {
        it('rejects a config path pointing to a directory', async () => {
            await mkdir(configPath);

            await expect(
                loadPluginConfig(configPath)
            ).rejects.toMatchObject({
                code: 'EISDIR',
            });
        });

        it('propagates ENOTDIR instead of using defaults', async () => {
            const filePath = join(workspace, 'file');

            await writeFile(filePath, '{}');

            await expect(
                loadPluginConfig(
                    join(filePath, 'plugins.json')
                )
            ).rejects.toMatchObject({
                code: 'ENOTDIR',
            });
        });
    });

    describe('stateless loading', () => {
        it('reflects config changes on subsequent loads', async () => {
            await writeConfig({
                enabledPlugins: ['browser'],
            });

            const first = await loadPluginConfig(configPath);

            await writeConfig({
                enabledPlugins: ['github'],
            });

            const second = await loadPluginConfig(configPath);

            expect(first.enabledPlugins).toEqual(['browser']);
            expect(second.enabledPlugins).toEqual(['github']);
        });

        it('returns defaults after config file is removed', async () => {
            await writeConfig({
                enabledPlugins: ['browser'],
            });

            const first = await loadPluginConfig(configPath);

            await rm(configPath);

            const second = await loadPluginConfig(configPath);

            expect(first.enabledPlugins).toEqual(['browser']);
            expect(second.enabledPlugins).toEqual([]);
        });
    });
});