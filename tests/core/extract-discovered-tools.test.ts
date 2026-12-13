import {
    describe,
    expect,
    it,
    beforeEach,
} from 'vitest';

import {
    extractDiscoveredToolNames,
} from '../../src/core/agent-support';

import { ToolRegistry } from '../../src/tools/registry';
import type { Tool } from '../../src/tools/types';

function createTool(name: string): Tool {
    return {
        name,
        schema: {
            type: 'function',
            function: {
                name,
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

function createResult(names: string[]): string {
    return JSON.stringify({
        success: true,
        data: {
            tools: names.map(name => ({
                name,
                description: `${name} description`,
            })),
        },
    });
}

describe('extractDiscoveredToolNames', () => {
    let registry: ToolRegistry;

    beforeEach(() => {
        registry = new ToolRegistry();

        registry.registerBatch([
            createTool('search_tools'),
            createTool('read_file'),
            createTool('browser_click'),
            createTool('browser_snapshot'),
        ]);
    });

    it('extracts registered tool names', () => {
        expect(
            extractDiscoveredToolNames(
                registry,
                createResult([
                    'browser_click',
                    'browser_snapshot',
                ])
            )
        ).toEqual([
            'browser_click',
            'browser_snapshot',
        ]);
    });

    it('preserves discovery order', () => {
        expect(
            extractDiscoveredToolNames(
                registry,
                createResult([
                    'browser_snapshot',
                    'browser_click',
                    'read_file',
                ])
            )
        ).toEqual([
            'browser_snapshot',
            'browser_click',
            'read_file',
        ]);
    });

    it('filters unregistered tools', () => {
        expect(
            extractDiscoveredToolNames(
                registry,
                createResult([
                    'missing',
                    'browser_click',
                    'unknown',
                ])
            )
        ).toEqual(['browser_click']);
    });

    it('deduplicates tool names', () => {
        expect(
            extractDiscoveredToolNames(
                registry,
                createResult([
                    'browser_click',
                    'browser_snapshot',
                    'browser_click',
                    'browser_snapshot',
                ])
            )
        ).toEqual([
            'browser_click',
            'browser_snapshot',
        ]);
    });

    it('returns empty array for no matches', () => {
        expect(
            extractDiscoveredToolNames(
                registry,
                createResult([])
            )
        ).toEqual([]);
    });

    it('returns empty array for entirely unknown tools', () => {
        expect(
            extractDiscoveredToolNames(
                registry,
                createResult(['missing', 'unknown'])
            )
        ).toEqual([]);
    });

    it('does not require descriptions', () => {
        const content = JSON.stringify({
            success: true,
            data: {
                tools: [{ name: 'browser_click' }],
            },
        });

        expect(
            extractDiscoveredToolNames(registry, content)
        ).toEqual(['browser_click']);
    });

    it('rejects failed tool executions', () => {
        const content = JSON.stringify({
            success: false,
            error: 'Search failed',
            data: {
                tools: [{ name: 'browser_click' }],
            },
        });

        expect(
            extractDiscoveredToolNames(registry, content)
        ).toEqual([]);
    });

    it.each([
        '',
        'invalid-json',
        '{',
        'undefined',
    ])('rejects invalid JSON: %s', content => {
        expect(
            extractDiscoveredToolNames(registry, content)
        ).toEqual([]);
    });

    it.each([
        ['null', null],
        ['empty object', {}],
        ['missing success', {
            data: { tools: [] },
        }],
        ['invalid success', {
            success: 'true',
            data: { tools: [] },
        }],
        ['missing data', {
            success: true,
        }],
        ['missing tools', {
            success: true,
            data: {},
        }],
        ['invalid tools type', {
            success: true,
            data: { tools: 'browser_click' },
        }],
        ['missing tool name', {
            success: true,
            data: { tools: [{}] },
        }],
        ['empty tool name', {
            success: true,
            data: { tools: [{ name: '' }] },
        }],
        ['non-string tool name', {
            success: true,
            data: { tools: [{ name: 123 }] },
        }],
        ['mixed valid and invalid entries', {
            success: true,
            data: {
                tools: [
                    { name: 'browser_click' },
                    { name: 123 },
                ],
            },
        }],
    ])('rejects malformed result: %s', (_, value) => {
        expect(
            extractDiscoveredToolNames(
                registry,
                JSON.stringify(value)
            )
        ).toEqual([]);
    });

    it('accepts exactly twenty search results', () => {
        expect(
            extractDiscoveredToolNames(
                registry,
                createResult(
                    Array(20).fill('browser_click')
                )
            )
        ).toEqual(['browser_click']);
    });

    it('rejects more than twenty search results', () => {
        expect(
            extractDiscoveredToolNames(
                registry,
                createResult(
                    Array(21).fill('browser_click')
                )
            )
        ).toEqual([]);
    });

    it('excludes tools that have been unregistered', () => {
        registry.unregister('browser_click');

        expect(
            extractDiscoveredToolNames(
                registry,
                createResult(['browser_click'])
            )
        ).toEqual([]);
    });

    it('does not modify registry state', () => {
        const before = registry.getTools();

        extractDiscoveredToolNames(
            registry,
            createResult(['browser_click'])
        );

        expect(registry.getTools()).toEqual(before);
    });

    it('returns independent result arrays', () => {
        const content = createResult(['browser_click']);

        const first = extractDiscoveredToolNames(
            registry,
            content
        );

        first.push('modified');

        expect(
            extractDiscoveredToolNames(registry, content)
        ).toEqual(['browser_click']);
    });
});