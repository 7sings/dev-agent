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
    realpath,
    symlink,
} from 'node:fs/promises';

import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import {
    discoverPlugins,
} from '../../src/plugins/discovery';

describe('discoverPlugins', () => {
    let workspace: string;
    let pluginsDir: string;

    beforeEach(async () => {
        workspace = await mkdtemp(
            join(tmpdir(), 'plugin-discovery-')
        );

        pluginsDir = join(workspace, 'plugins');

        await mkdir(pluginsDir);
    });

    afterEach(async () => {
        await rm(workspace, {
            recursive: true,
            force: true,
        });
    });

    async function createPlugin(
        name: string,
        overrides: Record<string, unknown> = {},
        parentDir = pluginsDir
    ): Promise<string> {
        const pluginDir = join(parentDir, name);

        await mkdir(pluginDir);

        await mkdir(join(pluginDir, 'skills'));

        await writeFile(
            join(pluginDir, 'mcp.json'),
            JSON.stringify({ mcpServers: {} }),
            'utf8'
        );

        await writeFile(
            join(pluginDir, 'plugin.json'),
            JSON.stringify({
                name,
                version: '1.0.0',
                description: `${name} plugin`,
                mcp: 'mcp.json',
                skills: 'skills',
                ...overrides,
            }),
            'utf8'
        );

        return pluginDir;
    }

    describe('basic discovery', () => {
        it('returns an empty Map for an empty directory', async () => {
            const result = await discoverPlugins(pluginsDir);

            expect(result).toBeInstanceOf(Map);
            expect(result.size).toBe(0);
        });

        it('discovers a single plugin', async () => {
            const pluginDir = await createPlugin('browser');

            const result = await discoverPlugins(pluginsDir);

            expect(result.size).toBe(1);

            expect(result.get('browser')).toMatchObject({
                manifest: {
                    name: 'browser',
                    version: '1.0.0',
                },
                rootPath: await realpath(pluginDir),
                mcpConfigPath: await realpath(
                    join(pluginDir, 'mcp.json')
                ),
                skillsPath: await realpath(
                    join(pluginDir, 'skills')
                ),
            });
        });

        it('discovers multiple plugins', async () => {
            await createPlugin('browser');
            await createPlugin('github');
            await createPlugin('frontend');

            const result = await discoverPlugins(pluginsDir);

            expect(result.size).toBe(3);

            expect([...result.keys()].sort()).toEqual([
                'browser',
                'frontend',
                'github',
            ]);
        });

        it('supports relative root paths', async () => {
            await createPlugin('browser');

            const result = await discoverPlugins(
                relative(process.cwd(), pluginsDir)
            );

            expect(result.has('browser')).toBe(true);
        });

        it('supports a symlink to the discovery root', async () => {
            await createPlugin('browser');

            const link = join(workspace, 'plugins-link');

            await symlink(pluginsDir, link, 'dir');

            const result = await discoverPlugins(link);

            expect(result.size).toBe(1);
            expect(result.has('browser')).toBe(true);
        });

        it('discovers plugins with different capability types', async () => {
            await createPlugin('mcp-only', {
                skills: undefined,
            });

            await createPlugin('skills-only', {
                mcp: undefined,
            });

            await createPlugin('mixed');

            const result = await discoverPlugins(pluginsDir);

            expect(result.size).toBe(3);

            expect(
                result.get('mcp-only')?.mcpConfigPath
            ).toBeDefined();

            expect(
                result.get('mcp-only')?.skillsPath
            ).toBeUndefined();

            expect(
                result.get('skills-only')?.mcpConfigPath
            ).toBeUndefined();

            expect(
                result.get('skills-only')?.skillsPath
            ).toBeDefined();

            expect(
                result.get('mixed')?.mcpConfigPath
            ).toBeDefined();

            expect(
                result.get('mixed')?.skillsPath
            ).toBeDefined();
        });
    });

    describe('directory entry filtering', () => {
        it('ignores regular files', async () => {
            await createPlugin('browser');

            await writeFile(
                join(pluginsDir, 'README.md'),
                'Plugin documentation'
            );

            await writeFile(
                join(pluginsDir, 'config.json'),
                '{}'
            );

            const result = await discoverPlugins(pluginsDir);

            expect([...result.keys()]).toEqual(['browser']);
        });

        it('ignores symlinks to external plugin directories', async () => {
            const outside = await createPlugin(
                'external',
                {},
                workspace
            );

            await symlink(
                outside,
                join(pluginsDir, 'external'),
                'dir'
            );

            const result = await discoverPlugins(pluginsDir);

            expect(result.size).toBe(0);
        });

        it('ignores symlinks to internal plugin directories', async () => {
            const target = await createPlugin('browser');

            await symlink(
                target,
                join(pluginsDir, 'browser-link'),
                'dir'
            );

            const result = await discoverPlugins(pluginsDir);

            expect([...result.keys()]).toEqual(['browser']);
        });

        it('ignores symlinks to files', async () => {
            const target = join(workspace, 'outside.json');

            await writeFile(target, '{}');

            await symlink(
                target,
                join(pluginsDir, 'file-link')
            );

            const result = await discoverPlugins(pluginsDir);

            expect(result.size).toBe(0);
        });

        it('ignores dangling symbolic links', async () => {
            await symlink(
                join(workspace, 'missing'),
                join(pluginsDir, 'dangling')
            );

            const result = await discoverPlugins(pluginsDir);

            expect(result.size).toBe(0);
        });

        it('does not recursively discover nested plugins', async () => {
            const parent = await createPlugin('browser');

            await createPlugin('nested', {}, parent);

            const result = await discoverPlugins(pluginsDir);

            expect([...result.keys()]).toEqual(['browser']);
        });
    });

    describe('failure handling', () => {
        it('rejects a missing discovery root', async () => {
            await expect(
                discoverPlugins(
                    join(workspace, 'missing')
                )
            ).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it('rejects a discovery root that is a file', async () => {
            const file = join(workspace, 'file.json');

            await writeFile(file, '{}');

            await expect(
                discoverPlugins(file)
            ).rejects.toMatchObject({
                code: 'ENOTDIR',
            });
        });

        it('rejects a plugin without plugin.json', async () => {
            await mkdir(
                join(pluginsDir, 'incomplete')
            );

            await expect(
                discoverPlugins(pluginsDir)
            ).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it('rejects invalid manifest JSON', async () => {
            const pluginDir = await createPlugin('browser');

            await writeFile(
                join(pluginDir, 'plugin.json'),
                '{ invalid json'
            );

            await expect(
                discoverPlugins(pluginsDir)
            ).rejects.toBeInstanceOf(SyntaxError);
        });

        it('rejects invalid manifest metadata', async () => {
            await createPlugin('browser', {
                version: 'latest',
            });

            await expect(
                discoverPlugins(pluginsDir)
            ).rejects.toMatchObject({
                name: 'ZodError',
            });
        });

        it('rejects a plugin name mismatch', async () => {
            await createPlugin('browser', {
                name: 'github',
            });

            await expect(
                discoverPlugins(pluginsDir)
            ).rejects.toThrow('Plugin name mismatch');
        });

        it('propagates capability path validation errors', async () => {
            await createPlugin('browser', {
                mcp: '../outside.json',
            });

            await expect(
                discoverPlugins(pluginsDir)
            ).rejects.toThrow(
                'Plugin capability path escapes root'
            );
        });

        it('rejects discovery instead of returning partial results', async () => {
            await createPlugin('valid-plugin');

            await createPlugin('invalid-plugin', {
                version: 'invalid',
            });

            await expect(
                discoverPlugins(pluginsDir)
            ).rejects.toMatchObject({
                name: 'ZodError',
            });
        });

        it('can discover again after fixing an invalid plugin', async () => {
            await createPlugin('browser');

            const invalid = await createPlugin('github', {
                version: 'invalid',
            });

            await expect(
                discoverPlugins(pluginsDir)
            ).rejects.toThrow();

            await rm(invalid, {
                recursive: true,
            });

            await createPlugin('github');

            const result = await discoverPlugins(pluginsDir);

            expect([...result.keys()].sort()).toEqual([
                'browser',
                'github',
            ]);
        });
    });

    describe('stateless discovery', () => {
        it('returns independent Maps on repeated discovery', async () => {
            await createPlugin('browser');

            const first = await discoverPlugins(pluginsDir);
            const second = await discoverPlugins(pluginsDir);

            expect(first).not.toBe(second);

            first.clear();

            expect(second.size).toBe(1);
        });

        it('reflects plugins added between discovery calls', async () => {
            await createPlugin('browser');

            const first = await discoverPlugins(pluginsDir);

            await createPlugin('github');

            const second = await discoverPlugins(pluginsDir);

            expect(first.size).toBe(1);
            expect(second.size).toBe(2);
        });

        it('reflects plugins removed between discovery calls', async () => {
            const pluginDir = await createPlugin('browser');

            const first = await discoverPlugins(pluginsDir);

            await rm(pluginDir, {
                recursive: true,
            });

            const second = await discoverPlugins(pluginsDir);

            expect(first.size).toBe(1);
            expect(second.size).toBe(0);
        });
    });
});