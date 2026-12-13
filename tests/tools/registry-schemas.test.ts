import { describe, expect, it, beforeEach } from 'vitest';

import { ToolRegistry } from '../../src/tools/registry';
import type { Tool } from '../../src/tools/types';

function createTool(name: string): Tool {
    return {
        name,
        schema: {
            type: 'function',
            function: {
                name,
                description: `${name} description`,
                parameters: {
                    type: 'object',
                    properties: {},
                },
            },
        },
        async execute() {
            return {};
        },
    };
}

describe('ToolRegistry.getSchemas', () => {
    let registry: ToolRegistry;

    beforeEach(() => {
        registry = new ToolRegistry();

        registry.registerBatch([
            createTool('read_file'),
            createTool('search_code'),
            createTool('search_tools'),
            createTool('browser_click'),
        ]);
    });

    it('returns all schemas without names', () => {
        expect(registry.getSchemas()).toEqual(
            registry.getTools().map(tool => tool.schema)
        );
    });

    it('returns all schemas for undefined', () => {
        expect(registry.getSchemas(undefined))
            .toHaveLength(4);
    });

    it('returns no schemas for an empty array', () => {
        expect(registry.getSchemas([])).toEqual([]);
    });

    it('returns a single requested schema', () => {
        expect(registry.getSchemas(['read_file']))
            .toEqual([
                registry.get('read_file')!.schema,
            ]);
    });

    it('returns multiple requested schemas', () => {
        expect(
            registry.getSchemas([
                'read_file',
                'search_tools',
            ])
        ).toEqual([
            registry.get('read_file')!.schema,
            registry.get('search_tools')!.schema,
        ]);
    });

    it('preserves requested order', () => {
        expect(
            registry.getSchemas([
                'browser_click',
                'search_code',
                'read_file',
            ])
        ).toEqual([
            registry.get('browser_click')!.schema,
            registry.get('search_code')!.schema,
            registry.get('read_file')!.schema,
        ]);
    });

    it('skips unknown names', () => {
        expect(
            registry.getSchemas([
                'missing',
                'read_file',
                'unknown',
            ])
        ).toEqual([
            registry.get('read_file')!.schema,
        ]);
    });

    it('returns an empty array for entirely unknown names', () => {
        expect(
            registry.getSchemas(['missing', 'unknown'])
        ).toEqual([]);
    });

    it('deduplicates repeated names', () => {
        expect(
            registry.getSchemas([
                'read_file',
                'read_file',
                'read_file',
            ])
        ).toEqual([
            registry.get('read_file')!.schema,
        ]);
    });

    it('deduplicates while preserving insertion order', () => {
        expect(
            registry.getSchemas([
                'browser_click',
                'read_file',
                'browser_click',
                'search_tools',
                'read_file',
            ])
        ).toEqual([
            registry.get('browser_click')!.schema,
            registry.get('read_file')!.schema,
            registry.get('search_tools')!.schema,
        ]);
    });

    it('supports readonly input arrays', () => {
        const names = Object.freeze([
            'browser_click',
            'read_file',
        ]);

        expect(registry.getSchemas(names)).toHaveLength(2);
    });

    it('does not modify the input names', () => {
        const names = [
            'read_file',
            'missing',
            'read_file',
        ];

        const original = [...names];

        registry.getSchemas(names);

        expect(names).toEqual(original);
    });

    it('does not modify registry state', () => {
        const before = registry.getTools();

        registry.getSchemas(['read_file']);

        expect(registry.getTools()).toEqual(before);
        expect(registry.getSchemas()).toHaveLength(4);
    });

    it('returns independent arrays', () => {
        const first = registry.getSchemas(['read_file']);
        const second = registry.getSchemas(['read_file']);

        expect(first).not.toBe(second);

        first.pop();

        expect(second).toHaveLength(1);
    });

    it('reflects newly registered tools', () => {
        expect(registry.getSchemas(['github_search']))
            .toEqual([]);

        registry.register(createTool('github_search'));

        expect(registry.getSchemas(['github_search']))
            .toHaveLength(1);
    });

    it('excludes unregistered tools', () => {
        registry.unregister('browser_click');

        expect(registry.getSchemas(['browser_click']))
            .toEqual([]);
    });

    it('supports an empty registry', () => {
        const emptyRegistry = new ToolRegistry();

        expect(emptyRegistry.getSchemas()).toEqual([]);
        expect(emptyRegistry.getSchemas(['read_file']))
            .toEqual([]);
    });
});