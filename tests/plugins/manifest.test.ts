import { describe, expect, it } from 'vitest';
import {
    pluginManifestSchema,
} from '../../src/plugins/manifest';

const validManifest = {
    name: 'browser',
    version: '1.0.0',
    description: 'Browser Plugin',
    mcp: 'mcp.json',
    skills: 'skills',
};

describe('pluginManifestSchema', () => {
    describe('valid manifest', () => {
        it('accepts both MCP and Skills', () => {
            expect(
                pluginManifestSchema.parse(validManifest)
            ).toEqual(validManifest);
        });

        it('accepts MCP-only plugin', () => {
            const { skills, ...manifest } = validManifest;

            expect(
                pluginManifestSchema.parse(manifest)
            ).toEqual(manifest);
        });

        it('accepts Skills-only plugin', () => {
            const { mcp, ...manifest } = validManifest;

            expect(
                pluginManifestSchema.parse(manifest)
            ).toEqual(manifest);
        });

        it('preserves original string values', () => {
            const manifest = {
                ...validManifest,
                description: ' Browser Plugin ',
                mcp: 'my config.json',
            };

            expect(
                pluginManifestSchema.parse(manifest)
            ).toEqual(manifest);
        });
    });

    describe('name validation', () => {
        it.each([
            'a',
            'browser',
            'browser-plugin',
            'plugin-123',
            '123',
            'a'.repeat(64),
        ])('accepts name: %s', name => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    name,
                }).success
            ).toBe(true);
        });

        it.each([
            '',
            'Browser',
            'browser_plugin',
            'browser plugin',
            '-browser',
            'browser-',
            'browser--plugin',
            'browser/plugin',
            '../browser',
            '中文插件',
            'a'.repeat(65),
        ])('rejects name: %s', name => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    name,
                }).success
            ).toBe(false);
        });
    });

    describe('version validation', () => {
        it.each([
            '0.0.0',
            '1.0.0',
            '0.1.2',
            '12.34.56',
        ])('accepts version: %s', version => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    version,
                }).success
            ).toBe(true);
        });

        it.each([
            '',
            '1',
            '1.0',
            '1.0.0.0',
            'v1.0.0',
            '01.0.0',
            '1.01.0',
            '1.0.01',
            '-1.0.0',
            '1.0.0-beta',
            '1.0.0+build',
            ' 1.0.0 ',
            'latest',
        ])('rejects version: %s', version => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    version,
                }).success
            ).toBe(false);
        });
    });

    describe('description validation', () => {
        it.each([
            'a',
            '浏览器插件',
            'a'.repeat(1024),
        ])('accepts valid description', description => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    description,
                }).success
            ).toBe(true);
        });

        it.each([
            '',
            ' ',
            '\n\t',
            'a'.repeat(1025),
            123,
            null,
            undefined,
        ])('rejects invalid description', description => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    description,
                }).success
            ).toBe(false);
        });
    });

    describe('capability path validation', () => {
        it.each([
            'mcp.json',
            './config/mcp.json',
            'my config.json',
        ])('accepts non-empty MCP path: %s', mcp => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    mcp,
                }).success
            ).toBe(true);
        });

        it.each([
            '',
            '   ',
            '\n\t',
            123,
            null,
            [],
            {},
        ])('rejects invalid MCP path: %j', mcp => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    mcp,
                }).success
            ).toBe(false);
        });

        it.each([
            '',
            '   ',
            '\n\t',
            123,
            null,
            [],
            {},
        ])('rejects invalid Skills path: %j', skills => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    skills,
                }).success
            ).toBe(false);
        });
    });

    describe('cross-field validation', () => {
        it('rejects plugin without any capability', () => {
            const { mcp, skills, ...manifest } = validManifest;

            const result =
                pluginManifestSchema.safeParse(manifest);

            expect(result.success).toBe(false);

            if (!result.success) {
                expect(result.error.issues).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            message:
                                'Plugin must provide at least one capability',
                        }),
                    ])
                );
            }
        });

        it('rejects both capabilities being undefined', () => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    mcp: undefined,
                    skills: undefined,
                }).success
            ).toBe(false);
        });
    });

    describe('strict object validation', () => {
        it.each([
            'permissions',
            'entry',
            'unknown',
            'enabled',
        ])('rejects unknown field: %s', key => {
            expect(
                pluginManifestSchema.safeParse({
                    ...validManifest,
                    [key]: true,
                }).success
            ).toBe(false);
        });

        it.each([
            'name',
            'version',
            'description',
        ] as const)('rejects missing field: %s', key => {
            const manifest = {
                ...validManifest,
                [key]: undefined,
            };

            expect(
                pluginManifestSchema.safeParse(manifest).success
            ).toBe(false);
        });

        it.each([
            null,
            undefined,
            [],
            'browser',
            123,
        ])('rejects non-object input: %j', input => {
            expect(
                pluginManifestSchema.safeParse(input).success
            ).toBe(false);
        });
    });
});