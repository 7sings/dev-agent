import { describe, expect, it } from 'vitest';
import {
    pluginConfigSchema,
} from '../../src/plugins/config';

describe('pluginConfigSchema', () => {
    describe('valid configuration', () => {
        it('accepts multiple enabled plugins', () => {
            const config = {
                enabledPlugins: ['browser', 'github'],
            };

            expect(
                pluginConfigSchema.parse(config)
            ).toEqual(config);
        });

        it('accepts a single plugin', () => {
            expect(
                pluginConfigSchema.parse({
                    enabledPlugins: ['browser'],
                })
            ).toEqual({
                enabledPlugins: ['browser'],
            });
        });

        it('accepts an empty enabledPlugins array', () => {
            expect(
                pluginConfigSchema.parse({
                    enabledPlugins: [],
                })
            ).toEqual({
                enabledPlugins: [],
            });
        });

        it('defaults to an empty array', () => {
            expect(
                pluginConfigSchema.parse({})
            ).toEqual({
                enabledPlugins: [],
            });
        });

        it('defaults when enabledPlugins is undefined', () => {
            expect(
                pluginConfigSchema.parse({
                    enabledPlugins: undefined,
                })
            ).toEqual({
                enabledPlugins: [],
            });
        });

        it('preserves plugin order', () => {
            const enabledPlugins = [
                'github',
                'browser',
                'frontend',
            ];

            expect(
                pluginConfigSchema.parse({
                    enabledPlugins,
                }).enabledPlugins
            ).toEqual(enabledPlugins);
        });

        it('returns independent default arrays', () => {
            const first = pluginConfigSchema.parse({});
            const second = pluginConfigSchema.parse({});

            first.enabledPlugins.push('browser');

            expect(second.enabledPlugins).toEqual([]);
        });
    });

    describe('duplicate validation', () => {
        it.each([
            ['browser', 'browser'],
            ['browser', 'github', 'browser'],
            ['github', 'github', 'github'],
        ])('rejects duplicate plugins: %j', (...plugins) => {
            const result = pluginConfigSchema.safeParse({
                enabledPlugins: plugins,
            });

            expect(result.success).toBe(false);

            if (!result.success) {
                expect(result.error.issues).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            message:
                                'Duplicate plugin names are not allowed',
                        }),
                    ])
                );
            }
        });
    });

    describe('plugin name validation', () => {
        it.each([
            'browser',
            'frontend-review',
            'plugin-123',
            'a'.repeat(64),
        ])('accepts valid name: %s', name => {
            expect(
                pluginConfigSchema.safeParse({
                    enabledPlugins: [name],
                }).success
            ).toBe(true);
        });

        it.each([
            '',
            ' ',
            'Browser',
            'browser_plugin',
            'browser--plugin',
            '-browser',
            'browser-',
            '../browser',
            'browser/github',
            '中文插件',
            'a'.repeat(65),
        ])('rejects invalid name: %s', name => {
            expect(
                pluginConfigSchema.safeParse({
                    enabledPlugins: [name],
                }).success
            ).toBe(false);
        });

        it('rejects an array containing an invalid name', () => {
            expect(
                pluginConfigSchema.safeParse({
                    enabledPlugins: [
                        'browser',
                        'INVALID',
                        'github',
                    ],
                }).success
            ).toBe(false);
        });
    });

    describe('type validation', () => {
        it.each([
            'browser',
            123,
            true,
            null,
            {},
        ])('rejects non-array value: %j', enabledPlugins => {
            expect(
                pluginConfigSchema.safeParse({
                    enabledPlugins,
                }).success
            ).toBe(false);
        });

        it.each([
            123,
            true,
            null,
            undefined,
            {},
        ])('rejects non-string array item: %j', item => {
            expect(
                pluginConfigSchema.safeParse({
                    enabledPlugins: ['browser', item],
                }).success
            ).toBe(false);
        });

        it.each([
            null,
            undefined,
            [],
            'browser',
        ])('rejects non-object config: %j', config => {
            expect(
                pluginConfigSchema.safeParse(config).success
            ).toBe(false);
        });
    });

    describe('strict object validation', () => {
        it.each([
            'enablePlugins',
            'disabledPlugins',
            'permissions',
            'unknown',
        ])('rejects unknown field: %s', key => {
            expect(
                pluginConfigSchema.safeParse({
                    enabledPlugins: [],
                    [key]: true,
                }).success
            ).toBe(false);
        });
    });
});