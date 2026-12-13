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
    realpath,
    rm,
    symlink,
} from 'node:fs/promises';

import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import {
    loadPluginManifest,
} from '../../src/plugins/manifest';

const validManifest = {
    name: 'browser',
    version: '1.0.0',
    description: 'Browser Plugin',
    mcp: 'mcp.json',
    skills: 'skills',
};

describe('loadPluginManifest', () => {
    let workspace: string;
    let pluginDir: string;

    beforeEach(async () => {
        workspace = await mkdtemp(
            join(tmpdir(), 'plugin-manifest-')
        );

        pluginDir = join(workspace, 'browser');

        await mkdir(pluginDir);

        await writeFile(
            join(pluginDir, 'mcp.json'),
            JSON.stringify({ mcpServers: {} }),
            'utf8'
        );

        await mkdir(join(pluginDir, 'skills'));
    });

    afterEach(async () => {
        await rm(workspace, {
            recursive: true,
            force: true,
        });
    });

    async function writeManifest(
        manifest: unknown
    ): Promise<void> {
        await writeFile(
            join(pluginDir, 'plugin.json'),
            JSON.stringify(manifest),
            'utf8'
        );
    }

    it('loads a valid manifest', async () => {
        await writeManifest(validManifest);

        const result = await loadPluginManifest(pluginDir);

        expect(result.manifest).toEqual(validManifest);
        expect(result.rootPath).toBe(
            await realpath(pluginDir)
        );
    });

    it('supports relative plugin directory paths', async () => {
        await writeManifest(validManifest);

        const relativePath = relative(
            process.cwd(),
            pluginDir
        );

        const result =
            await loadPluginManifest(relativePath);

        expect(result.rootPath).toBe(
            await realpath(pluginDir)
        );
    });

    it('resolves a symbolic link to the plugin root', async () => {
        await writeManifest(validManifest);

        const linkPath = join(workspace, 'browser-link');

        await symlink(pluginDir, linkPath, 'dir');

        const result =
            await loadPluginManifest(linkPath);

        expect(result.rootPath).toBe(
            await realpath(pluginDir)
        );

        expect(result.manifest).toEqual(validManifest);
    });

    it('loads an MCP-only manifest', async () => {
        const { skills, ...manifest } = validManifest;

        await writeManifest(manifest);

        const result =
            await loadPluginManifest(pluginDir);

        expect(result.manifest).toEqual(manifest);
    });

    it('loads a Skills-only manifest', async () => {
        const { mcp, ...manifest } = validManifest;

        await writeManifest(manifest);

        const result =
            await loadPluginManifest(pluginDir);

        expect(result.manifest).toEqual(manifest);
    });

    it('preserves the original manifest values', async () => {
        const manifest = {
            ...validManifest,
            description: ' Browser Plugin ',
            mcp: './config/mcp.json',
        };

        await mkdir(join(pluginDir, 'config'));

        await writeFile(
            join(pluginDir, 'config', 'mcp.json'),
            '{}',
            'utf8'
        );

        await writeManifest(manifest);

        const result = await loadPluginManifest(pluginDir);

        expect(result.manifest).toEqual(manifest);
    });

    it('rejects a missing plugin directory', async () => {
        await expect(
            loadPluginManifest(
                join(workspace, 'missing-plugin')
            )
        ).rejects.toMatchObject({
            code: 'ENOENT',
        });
    });

    it('rejects a missing plugin.json', async () => {
        await expect(
            loadPluginManifest(pluginDir)
        ).rejects.toMatchObject({
            code: 'ENOENT',
        });
    });

    it('rejects invalid JSON', async () => {
        await writeFile(
            join(pluginDir, 'plugin.json'),
            '{ invalid json',
            'utf8'
        );

        await expect(
            loadPluginManifest(pluginDir)
        ).rejects.toBeInstanceOf(SyntaxError);
    });

    it('rejects an empty manifest file', async () => {
        await writeFile(
            join(pluginDir, 'plugin.json'),
            '',
            'utf8'
        );

        await expect(
            loadPluginManifest(pluginDir)
        ).rejects.toBeInstanceOf(SyntaxError);
    });

    it('rejects invalid manifest metadata', async () => {
        await writeManifest({
            ...validManifest,
            name: 'INVALID_NAME',
        });

        await expect(
            loadPluginManifest(pluginDir)
        ).rejects.toMatchObject({
            name: 'ZodError',
        });
    });

    it('rejects a manifest without capabilities', async () => {
        const { mcp, skills, ...manifest } = validManifest;

        await writeManifest(manifest);

        await expect(
            loadPluginManifest(pluginDir)
        ).rejects.toThrow(
            'Plugin must provide at least one capability'
        );
    });

    it('rejects JSON containing a non-object value', async () => {
        await writeManifest(null);

        await expect(
            loadPluginManifest(pluginDir)
        ).rejects.toMatchObject({
            name: 'ZodError',
        });
    });

    it('rejects unknown manifest fields', async () => {
        await writeManifest({
            ...validManifest,
            entry: 'index.js',
        });

        await expect(
            loadPluginManifest(pluginDir)
        ).rejects.toMatchObject({
            name: 'ZodError',
        });
    });


    describe('manifest file safety', () => {
        const MAX_BYTES = 64 * 1024;

        it('accepts a symlink to a manifest inside plugin root', async () => {
            const target = join(pluginDir, 'actual.json');

            await writeFile(
                target,
                JSON.stringify(validManifest),
                'utf8'
            );

            await symlink(
                target,
                join(pluginDir, 'plugin.json')
            );

            const result = await loadPluginManifest(pluginDir);

            expect(result.manifest).toEqual(validManifest);
        });

        it('rejects a symlink pointing outside plugin root', async () => {
            const target = join(workspace, 'outside.json');

            await writeFile(
                target,
                JSON.stringify(validManifest),
                'utf8'
            );

            await symlink(
                target,
                join(pluginDir, 'plugin.json')
            );

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin manifest path escapes root'
            );
        });

        it('rejects a symlink pointing into a sibling directory with a similar prefix', async () => {
            const sibling = join(workspace, 'browser-backup');

            await mkdir(sibling);

            const target = join(sibling, 'plugin.json');

            await writeFile(
                target,
                JSON.stringify(validManifest),
                'utf8'
            );

            await symlink(
                target,
                join(pluginDir, 'plugin.json')
            );

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin manifest path escapes root'
            );
        });

        it('rejects plugin.json when it is a directory', async () => {
            await mkdir(join(pluginDir, 'plugin.json'));

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow('Not a regular file');
        });

        it('rejects a symlink pointing to a directory', async () => {
            const target = join(pluginDir, 'config');

            await mkdir(target);

            await symlink(
                target,
                join(pluginDir, 'plugin.json'),
                'dir'
            );

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow('Not a regular file');
        });

        it('rejects a dangling manifest symlink', async () => {
            await symlink(
                join(pluginDir, 'missing.json'),
                join(pluginDir, 'plugin.json')
            );

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it.each([
            MAX_BYTES - 1,
            MAX_BYTES,
        ])('accepts a manifest of %i bytes', async size => {
            const raw = JSON.stringify(validManifest);

            const content = raw.padEnd(size, ' ');

            expect(Buffer.byteLength(content, 'utf8'))
                .toBe(size);

            await writeFile(
                join(pluginDir, 'plugin.json'),
                content,
                'utf8'
            );

            const result = await loadPluginManifest(pluginDir);

            expect(result.manifest).toEqual(validManifest);
        });

        it.each([
            MAX_BYTES + 1,
            MAX_BYTES * 2,
        ])('rejects a manifest of %i bytes', async size => {
            const raw = JSON.stringify(validManifest);
            const content = raw.padEnd(size, ' ');

            await writeFile(
                join(pluginDir, 'plugin.json'),
                content,
                'utf8'
            );

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin manifest file too large'
            );
        });

        it('checks byte size instead of character count', async () => {
            const manifest = {
                ...validManifest,
                description: '中'.repeat(1024),
            };

            const raw = JSON.stringify(manifest);

            const content = raw.padEnd(
                MAX_BYTES - 100,
                ' '
            );

            expect(content.length)
                .toBeLessThan(MAX_BYTES);

            expect(Buffer.byteLength(content, 'utf8'))
                .toBeGreaterThan(MAX_BYTES);

            await writeFile(
                join(pluginDir, 'plugin.json'),
                content,
                'utf8'
            );

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin manifest file too large'
            );
        });

        it('checks file size before attempting JSON parsing', async () => {
            await writeFile(
                join(pluginDir, 'plugin.json'),
                'x'.repeat(MAX_BYTES + 1),
                'utf8'
            );

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin manifest file too large'
            );
        });
    });


    describe('capability path resolution', () => {
        it('returns resolved capability paths', async () => {
            await writeManifest(validManifest);

            const result = await loadPluginManifest(pluginDir);

            expect(result.mcpConfigPath).toBe(
                await realpath(join(pluginDir, 'mcp.json'))
            );

            expect(result.skillsPath).toBe(
                await realpath(join(pluginDir, 'skills'))
            );
        });

        it('supports custom capability paths', async () => {
            const configDir = join(pluginDir, 'config');
            const customSkills = join(pluginDir, 'custom-skills');

            await mkdir(configDir);
            await mkdir(customSkills);

            await writeFile(
                join(configDir, 'server.json'),
                '{}',
                'utf8'
            );

            await writeManifest({
                ...validManifest,
                mcp: 'config/server.json',
                skills: 'custom-skills',
            });

            const result = await loadPluginManifest(pluginDir);

            expect(result.mcpConfigPath).toBe(
                await realpath(join(configDir, 'server.json'))
            );

            expect(result.skillsPath).toBe(
                await realpath(customSkills)
            );
        });

        it('supports MCP-only plugin without skills directory', async () => {
            await rm(join(pluginDir, 'skills'), {
                recursive: true,
            });

            const { skills, ...manifest } = validManifest;

            await writeManifest(manifest);

            const result = await loadPluginManifest(pluginDir);

            expect(result.mcpConfigPath).toBe(
                await realpath(join(pluginDir, 'mcp.json'))
            );

            expect(result.skillsPath).toBeUndefined();
        });

        it('supports Skills-only plugin without MCP config', async () => {
            await rm(join(pluginDir, 'mcp.json'));

            const { mcp, ...manifest } = validManifest;

            await writeManifest(manifest);

            const result = await loadPluginManifest(pluginDir);

            expect(result.mcpConfigPath).toBeUndefined();

            expect(result.skillsPath).toBe(
                await realpath(join(pluginDir, 'skills'))
            );
        });

        it.each(['mcp', 'skills'] as const)(
            'rejects absolute %s path even inside plugin root',
            async key => {
                const target = key === 'mcp'
                    ? join(pluginDir, 'mcp.json')
                    : join(pluginDir, 'skills');

                await writeManifest({
                    ...validManifest,
                    [key]: await realpath(target),
                });

                await expect(
                    loadPluginManifest(pluginDir)
                ).rejects.toThrow(
                    'Plugin capability path must be relative'
                );
            }
        );

        it.each(['mcp', 'skills'] as const)(
            'rejects traversal outside root via %s',
            async key => {
                await writeManifest({
                    ...validManifest,
                    [key]: '../outside',
                });

                await expect(
                    loadPluginManifest(pluginDir)
                ).rejects.toThrow(
                    'Plugin capability path escapes root'
                );
            }
        );

        it.each(['.', './', 'skills/..'])(
            'rejects plugin root itself: %s',
            async skills => {
                await writeManifest({
                    ...validManifest,
                    skills,
                });

                await expect(
                    loadPluginManifest(pluginDir)
                ).rejects.toThrow(
                    'Plugin capability path escapes root'
                );
            }
        );

        it('accepts normalized paths remaining inside root', async () => {
            await writeManifest({
                ...validManifest,
                mcp: 'skills/../mcp.json',
                skills: './skills',
            });

            const result = await loadPluginManifest(pluginDir);

            expect(result.mcpConfigPath).toBe(
                await realpath(join(pluginDir, 'mcp.json'))
            );

            expect(result.skillsPath).toBe(
                await realpath(join(pluginDir, 'skills'))
            );
        });

        it('accepts an internal MCP config symlink', async () => {
            await symlink(
                join(pluginDir, 'mcp.json'),
                join(pluginDir, 'config-link.json')
            );

            await writeManifest({
                ...validManifest,
                mcp: 'config-link.json',
            });

            const result = await loadPluginManifest(pluginDir);

            expect(result.mcpConfigPath).toBe(
                await realpath(join(pluginDir, 'mcp.json'))
            );
        });

        it('accepts an internal skills directory symlink', async () => {
            await symlink(
                join(pluginDir, 'skills'),
                join(pluginDir, 'skills-link'),
                'dir'
            );

            await writeManifest({
                ...validManifest,
                skills: 'skills-link',
            });

            const result = await loadPluginManifest(pluginDir);

            expect(result.skillsPath).toBe(
                await realpath(join(pluginDir, 'skills'))
            );
        });

        it('rejects an external MCP config symlink', async () => {
            const outside = join(workspace, 'outside.json');

            await writeFile(outside, '{}', 'utf8');

            await symlink(
                outside,
                join(pluginDir, 'outside-link.json')
            );

            await writeManifest({
                ...validManifest,
                mcp: 'outside-link.json',
            });

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin capability path escapes root'
            );
        });

        it('rejects an external skills directory symlink', async () => {
            const outside = join(workspace, 'outside-skills');

            await mkdir(outside);

            await symlink(
                outside,
                join(pluginDir, 'outside-skills-link'),
                'dir'
            );

            await writeManifest({
                ...validManifest,
                skills: 'outside-skills-link',
            });

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin capability path escapes root'
            );
        });

        it('rejects escape through an intermediate directory symlink', async () => {
            const outside = join(workspace, 'external-config');

            await mkdir(outside);

            await writeFile(
                join(outside, 'mcp.json'),
                '{}',
                'utf8'
            );

            await symlink(
                outside,
                join(pluginDir, 'config-link'),
                'dir'
            );

            await writeManifest({
                ...validManifest,
                mcp: 'config-link/mcp.json',
            });

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin capability path escapes root'
            );
        });

        it('rejects a symlink resolving to the plugin root', async () => {
            await symlink(
                pluginDir,
                join(pluginDir, 'root-link'),
                'dir'
            );

            await writeManifest({
                ...validManifest,
                skills: 'root-link',
            });

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow(
                'Plugin capability path escapes root'
            );
        });

        it('rejects MCP path pointing to a directory', async () => {
            await writeManifest({
                ...validManifest,
                mcp: 'skills',
            });

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow('Not a regular file');
        });

        it('rejects skills path pointing to a file', async () => {
            await writeManifest({
                ...validManifest,
                skills: 'mcp.json',
            });

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toThrow('Not a directory');
        });

        it('rejects missing MCP config', async () => {
            await rm(join(pluginDir, 'mcp.json'));

            await writeManifest(validManifest);

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it('rejects missing skills directory', async () => {
            await rm(join(pluginDir, 'skills'), {
                recursive: true,
            });

            await writeManifest(validManifest);

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it('rejects dangling capability symlinks', async () => {
            await symlink(
                join(pluginDir, 'missing.json'),
                join(pluginDir, 'dangling.json')
            );

            await writeManifest({
                ...validManifest,
                mcp: 'dangling.json',
            });

            await expect(
                loadPluginManifest(pluginDir)
            ).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });

        it('does not parse MCP config contents during manifest loading', async () => {
            await writeFile(
                join(pluginDir, 'mcp.json'),
                'invalid JSON',
                'utf8'
            );

            await writeManifest(validManifest);

            const result = await loadPluginManifest(pluginDir);

            expect(result.mcpConfigPath).toBe(
                await realpath(join(pluginDir, 'mcp.json'))
            );
        });

        it('does not discover skills during manifest loading', async () => {
            await mkdir(
                join(pluginDir, 'skills', 'invalid-skill')
            );

            await writeManifest(validManifest);

            const result = await loadPluginManifest(pluginDir);

            expect(result.skillsPath).toBe(
                await realpath(join(pluginDir, 'skills'))
            );
        });
    });
});

