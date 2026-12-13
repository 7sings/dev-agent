import { describe, expect, it } from 'vitest';

import {
    collectSkillRoots,
} from '../../src/plugins/manager';

import type {
    PluginInfo,
} from '../../src/plugins/manifest';

import type {
    SkillRoot,
} from '../../skills/loader';

function createPlugin(
    name: string,
    hasSkills = true
): PluginInfo {
    return {
        manifest: {
            name,
            version: '1.0.0',
            description: `${name} plugin`,
            mcp: 'mcp.json',
            skills: hasSkills ? 'skills' : undefined,
        },
        rootPath: `/plugins/${name}`,
        mcpConfigPath: `/plugins/${name}/mcp.json`,
        skillsPath: hasSkills
            ? `/plugins/${name}/skills`
            : undefined,
    };
}

describe('collectSkillRoots', () => {
    it('returns an empty array when both inputs are empty', () => {
        expect(
            collectSkillRoots([], [])
        ).toEqual([]);
    });

    it('collects a plugin skill root', () => {
        const result = collectSkillRoots(
            [createPlugin('browser')],
            []
        );

        expect(result).toEqual([
            { path: '/plugins/browser/skills' },
        ]);
    });

    it('skips MCP-only plugins', () => {
        const result = collectSkillRoots(
            [createPlugin('browser', false)],
            []
        );

        expect(result).toEqual([]);
    });

    it('collects multiple plugin roots in enabled order', () => {
        const result = collectSkillRoots(
            [
                createPlugin('github'),
                createPlugin('browser'),
                createPlugin('frontend'),
            ],
            []
        );

        expect(result).toEqual([
            { path: '/plugins/github/skills' },
            { path: '/plugins/browser/skills' },
            { path: '/plugins/frontend/skills' },
        ]);
    });

    it('skips plugins without skills among mixed plugins', () => {
        const result = collectSkillRoots(
            [
                createPlugin('browser'),
                createPlugin('github', false),
                createPlugin('frontend'),
            ],
            []
        );

        expect(result).toEqual([
            { path: '/plugins/browser/skills' },
            { path: '/plugins/frontend/skills' },
        ]);
    });

    it('supports host roots without plugins', () => {
        const hostRoots: SkillRoot[] = [
            { path: '/user/skills', optional: true },
            { path: '/project/skills' },
        ];

        expect(
            collectSkillRoots([], hostRoots)
        ).toEqual(hostRoots);
    });

    it('places host roots after plugin roots', () => {
        const result = collectSkillRoots(
            [
                createPlugin('browser'),
                createPlugin('github'),
            ],
            [
                { path: '/user/skills', optional: true },
                { path: '/project/skills' },
            ]
        );

        expect(result).toEqual([
            { path: '/plugins/browser/skills' },
            { path: '/plugins/github/skills' },
            { path: '/user/skills', optional: true },
            { path: '/project/skills' },
        ]);
    });

    it('treats plugin skill roots as required', () => {
        const result = collectSkillRoots(
            [createPlugin('browser')],
            []
        );

        expect(result).toHaveLength(1);
        expect(result[0]?.optional).not.toBe(true);
    });

    it('preserves host optional configurations', () => {
        const hostRoots: SkillRoot[] = [
            { path: '/user/skills', optional: true },
            { path: '/project/skills', optional: false },
            { path: '/other/skills' },
        ];

        expect(
            collectSkillRoots([], hostRoots)
        ).toEqual(hostRoots);
    });

    it('does not mutate either input array', () => {
        const plugins = [createPlugin('browser')];

        const hostRoots: SkillRoot[] = [
            { path: '/user/skills', optional: true },
        ];

        const originalPlugins = structuredClone(plugins);
        const originalHostRoots = structuredClone(hostRoots);

        collectSkillRoots(plugins, hostRoots);

        expect(plugins).toEqual(originalPlugins);
        expect(hostRoots).toEqual(originalHostRoots);
    });

    it('returns independent host root objects', () => {
        const hostRoots: SkillRoot[] = [
            { path: '/user/skills', optional: true },
        ];

        const result = collectSkillRoots([], hostRoots);

        expect(result[0]).not.toBe(hostRoots[0]);

        const root = result[0];

        if (!root) {
            throw new Error('Expected a skill root');
        }

        root.path = '/modified';
        root.optional = false;

        expect(hostRoots).toEqual([
            { path: '/user/skills', optional: true },
        ]);
    });

    it('returns independent arrays on repeated calls', () => {
        const plugins = [createPlugin('browser')];

        const first = collectSkillRoots(plugins, []);
        const second = collectSkillRoots(plugins, []);

        expect(first).not.toBe(second);

        first.pop();

        expect(second).toEqual([
            { path: '/plugins/browser/skills' },
        ]);
    });

    it('returns independent root objects on repeated calls', () => {
        const plugins = [createPlugin('browser')];

        const hostRoots: SkillRoot[] = [
            { path: '/user/skills', optional: true },
        ];

        const first = collectSkillRoots(plugins, hostRoots);
        const second = collectSkillRoots(plugins, hostRoots);

        expect(first).toEqual(second);
        expect(first[0]).not.toBe(second[0]);
        expect(first[1]).not.toBe(second[1]);
    });

    it('supports readonly input arrays', () => {
        const plugins = Object.freeze([
            createPlugin('browser'),
        ]);

        const hostRoots = Object.freeze([
            Object.freeze({
                path: '/user/skills',
                optional: true,
            }),
        ]);

        expect(
            collectSkillRoots(plugins, hostRoots)
        ).toEqual([
            { path: '/plugins/browser/skills' },
            { path: '/user/skills', optional: true },
        ]);
    });
});