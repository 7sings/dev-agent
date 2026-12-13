
import { describe, expect, it } from 'vitest';
import { snapshotPlugins } from '../../src/plugins/manager';
import type { PluginInfo } from '../../src/plugins/manifest';

function createPlugin(name: string): PluginInfo {
    return {
        manifest: {
            name,
            version: '1.0.0',
            description: `${name} plugin`,
            mcp: 'mcp.json',
            skills: 'skills',
        },
        rootPath: `/plugins/${name}`,
        mcpConfigPath: `/plugins/${name}/mcp.json`,
        skillsPath: `/plugins/${name}/skills`,
    };
}

describe('snapshotPlugins', () => {
    it('supports empty inputs', () => {
        expect(snapshotPlugins([])).toEqual([]);
    });

    it('preserves values and order', () => {
        const plugins = [
            createPlugin('github'),
            createPlugin('browser'),
        ];

        expect(snapshotPlugins(plugins)).toEqual(plugins);
    });

    it('returns an independent array', () => {
        const plugins = [createPlugin('browser')];
        const snapshot = snapshotPlugins(plugins);

        expect(snapshot).not.toBe(plugins);

        snapshot.pop();

        expect(plugins).toHaveLength(1);
    });

    it('copies PluginInfo objects', () => {
        const plugin = createPlugin('browser');
        const snapshot = snapshotPlugins([plugin]);

        expect(snapshot[0]).not.toBe(plugin);

        snapshot[0]!.mcpConfigPath = '/modified';

        expect(plugin.mcpConfigPath)
            .toBe('/plugins/browser/mcp.json');
    });

    it('copies nested manifests', () => {
        const plugin = createPlugin('browser');
        const snapshot = snapshotPlugins([plugin]);

        expect(snapshot[0]!.manifest)
            .not.toBe(plugin.manifest);

        snapshot[0]!.manifest.name = 'modified';

        expect(plugin.manifest.name).toBe('browser');
    });

    it('rejects adjacent duplicate names', () => {
        expect(() =>
            snapshotPlugins([
                createPlugin('browser'),
                createPlugin('browser'),
            ])
        ).toThrow('Duplicate plugin: browser');
    });

    it('rejects non-adjacent duplicate names', () => {
        expect(() =>
            snapshotPlugins([
                createPlugin('browser'),
                createPlugin('github'),
                createPlugin('browser'),
            ])
        ).toThrow('Duplicate plugin: browser');
    });

    it('does not mutate inputs on failure', () => {
        const plugins = [
            createPlugin('browser'),
            createPlugin('browser'),
        ];

        const original = structuredClone(plugins);

        expect(() => snapshotPlugins(plugins)).toThrow();

        expect(plugins).toEqual(original);
    });

    it('returns independent snapshots on repeated calls', () => {
        const plugins = [createPlugin('browser')];

        const first = snapshotPlugins(plugins);
        const second = snapshotPlugins(plugins);

        expect(first).not.toBe(second);
        expect(first[0]).not.toBe(second[0]);
        expect(first[0]!.manifest)
            .not.toBe(second[0]!.manifest);
    });
});