import { describe, expect, it } from 'vitest';

import {
    selectEnabledPlugins,
} from '../../src/plugins/discovery';

import type {
    PluginInfo,
} from '../../src/plugins/manifest';

function createPlugin(name: string): PluginInfo {
    return {
        manifest: {
            name,
            version: '1.0.0',
            description: `${name} plugin`,
            skills: 'skills',
        },
        rootPath: `/plugins/${name}`,
        skillsPath: `/plugins/${name}/skills`,
    };
}

function createDiscoveredPlugins(): Map<string, PluginInfo> {
    return new Map([
        ['browser', createPlugin('browser')],
        ['github', createPlugin('github')],
        ['frontend', createPlugin('frontend')],
    ]);
}

describe('selectEnabledPlugins', () => {
    it('selects a single enabled plugin', () => {
        const discovered = createDiscoveredPlugins();

        const result = selectEnabledPlugins(
            discovered,
            ['browser']
        );

        expect(result.map(p => p.manifest.name))
            .toEqual(['browser']);
    });

    it('selects multiple enabled plugins', () => {
        const discovered = createDiscoveredPlugins();

        const result = selectEnabledPlugins(
            discovered,
            ['browser', 'frontend']
        );

        expect(result.map(p => p.manifest.name))
            .toEqual(['browser', 'frontend']);
    });

    it('selects all enabled plugins', () => {
        const discovered = createDiscoveredPlugins();

        const result = selectEnabledPlugins(
            discovered,
            ['browser', 'github', 'frontend']
        );

        expect(result).toHaveLength(3);
    });

    it('returns an empty array when no plugins are enabled', () => {
        const discovered = createDiscoveredPlugins();

        expect(
            selectEnabledPlugins(discovered, [])
        ).toEqual([]);
    });

    it('supports an empty discovery result and empty config', () => {
        expect(
            selectEnabledPlugins(new Map(), [])
        ).toEqual([]);
    });

    it('preserves configured order instead of discovery order', () => {
        const discovered = createDiscoveredPlugins();

        const result = selectEnabledPlugins(
            discovered,
            ['frontend', 'github', 'browser']
        );

        expect(result.map(p => p.manifest.name))
            .toEqual(['frontend', 'github', 'browser']);
    });

    it('rejects an unknown plugin', () => {
        const discovered = createDiscoveredPlugins();

        expect(() =>
            selectEnabledPlugins(discovered, ['unknown'])
        ).toThrow('Unknown plugin: unknown');
    });

    it('rejects unknown plugins after valid plugins', () => {
        const discovered = createDiscoveredPlugins();

        expect(() =>
            selectEnabledPlugins(
                discovered,
                ['browser', 'missing', 'github']
            )
        ).toThrow('Unknown plugin: missing');
    });

    it('rejects enabled plugins when discovery is empty', () => {
        expect(() =>
            selectEnabledPlugins(new Map(), ['browser'])
        ).toThrow('Unknown plugin: browser');
    });

    it('does not modify inputs after successful selection', () => {
        const discovered = createDiscoveredPlugins();
        const originalEntries = [...discovered.entries()];

        const enabled = ['github', 'browser'];
        const originalEnabled = [...enabled];

        selectEnabledPlugins(discovered, enabled);

        expect([...discovered.entries()])
            .toEqual(originalEntries);

        expect(enabled).toEqual(originalEnabled);
    });

    it('does not modify inputs after failed selection', () => {
        const discovered = createDiscoveredPlugins();
        const originalEntries = [...discovered.entries()];

        const enabled = ['browser', 'missing'];
        const originalEnabled = [...enabled];

        expect(() =>
            selectEnabledPlugins(discovered, enabled)
        ).toThrow();

        expect([...discovered.entries()])
            .toEqual(originalEntries);

        expect(enabled).toEqual(originalEnabled);
    });

    it('returns independent arrays on repeated calls', () => {
        const discovered = createDiscoveredPlugins();

        const first = selectEnabledPlugins(
            discovered,
            ['browser']
        );

        const second = selectEnabledPlugins(
            discovered,
            ['browser']
        );

        expect(first).not.toBe(second);

        first.pop();

        expect(second).toHaveLength(1);
        expect(discovered.size).toBe(3);
    });

    it('preserves original PluginInfo references', () => {
        const discovered = createDiscoveredPlugins();

        const result = selectEnabledPlugins(
            discovered,
            ['browser', 'github']
        );

        expect(result).toHaveLength(2);
        expect(result[0]).toBe(discovered.get('browser'));
        expect(result[1]).toBe(discovered.get('github'));
    });

    it('supports readonly enabled plugin arrays', () => {
        const discovered = createDiscoveredPlugins();

        const enabled = Object.freeze([
            'github',
            'browser',
        ]);

        const result = selectEnabledPlugins(
            discovered,
            enabled
        );

        expect(result.map(p => p.manifest.name))
            .toEqual(['github', 'browser']);
    });
});