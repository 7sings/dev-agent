import { describe, expect, it, beforeEach } from 'vitest';

import { searchTools } from '../../src/tools/search-tools';
import { ToolRegistry } from '../../src/tools/registry';
import type { Tool } from '../../src/tools/types';

function createTool(
    name: string,
    description?: string
): Tool {
    return {
        name,
        schema: {
            type: 'function',
            function: {
                name,
                description,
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

describe('searchTools', () => {
    let registry: ToolRegistry;

    beforeEach(() => {
        registry = new ToolRegistry();

        registry.registerBatch([
            createTool('read_file', 'Read File Contents'),
            createTool('search_code', 'Search project source code'),
            createTool('browser_click', 'Click an element'),
            createTool('browser_snapshot', 'Capture page snapshot'),
            createTool('load_skill', 'Load skill instructions'),
            createTool('unknown_tool'),
        ]);
    });

    it('matches tool names', () => {
        expect(searchTools(registry, 'browser')).toEqual([
            {
                name: 'browser_click',
                description: 'Click an element',
            },
            {
                name: 'browser_snapshot',
                description: 'Capture page snapshot',
            },
        ]);
    });

    it('matches tool descriptions', () => {
        expect(searchTools(registry, 'element')).toEqual([
            {
                name: 'browser_click',
                description: 'Click an element',
            },
        ]);
    });

    it('matches names case-insensitively', () => {
        expect(searchTools(registry, 'BROWSER'))
            .toHaveLength(2);
    });

    it('matches descriptions case-insensitively', () => {
        expect(searchTools(registry, 'READ FILE')).toEqual([
            {
                name: 'read_file',
                description: 'Read File Contents',
            },
        ]);
    });

    it('trims whitespace from queries', () => {
        expect(searchTools(registry, '  browser  '))
            .toEqual(searchTools(registry, 'browser'));
    });

    it('returns no results for empty queries', () => {
        expect(searchTools(registry, '')).toEqual([]);
    });

    it('returns no results for whitespace-only queries', () => {
        expect(searchTools(registry, ' \t\n ')).toEqual([]);
    });

    it('handles missing descriptions', () => {
        expect(searchTools(registry, 'unknown_tool'))
            .toEqual([
                {
                    name: 'unknown_tool',
                    description: '',
                },
            ]);
    });

    it('returns no results for unmatched queries', () => {
        expect(searchTools(registry, 'nonexistent'))
            .toEqual([]);
    });

    it('respects the result limit', () => {
        expect(searchTools(registry, 'browser', 1))
            .toEqual([
                {
                    name: 'browser_click',
                    description: 'Click an element',
                },
            ]);
    });

    it('supports limits greater than matching results', () => {
        expect(searchTools(registry, 'browser', 20))
            .toHaveLength(2);
    });

    it('preserves registry registration order', () => {
        const names = searchTools(registry, '_')
            .map(item => item.name);

        expect(names).toEqual([
            'read_file',
            'search_code',
            'browser_click',
            'browser_snapshot',
            'load_skill',
            'unknown_tool',
        ]);
    });

    it('limits results to ten by default', () => {
        const largeRegistry = new ToolRegistry();

        for (let i = 0; i < 20; i++) {
            largeRegistry.register(
                createTool(`test_tool_${i}`)
            );
        }

        expect(searchTools(largeRegistry, 'test_tool'))
            .toHaveLength(10);
    });

    it('does not expose full tool schemas', () => {
        const results = searchTools(registry, 'browser');

        for (const result of results) {
            expect(Object.keys(result).sort())
                .toEqual(['description', 'name']);
        }
    });

    it('supports an empty registry', () => {
        expect(searchTools(new ToolRegistry(), 'browser'))
            .toEqual([]);
    });

    it('does not return duplicate name and description matches', () => {
        expect(searchTools(registry, 'read'))
            .toHaveLength(1);
    });

    it('does not modify the registry', () => {
        const before = registry.getTools();

        searchTools(registry, 'browser');

        expect(registry.getTools()).toEqual(before);
    });

    it('returns independent result objects', () => {
        const first = searchTools(registry, 'browser');

        first[0]!.name = 'modified';
        first[0]!.description = 'modified';

        expect(searchTools(registry, 'browser')[0])
            .toEqual({
                name: 'browser_click',
                description: 'Click an element',
            });
    });

    it('reflects newly registered tools', () => {
        expect(searchTools(registry, 'github')).toEqual([]);

        registry.register(
            createTool('github_search', 'Search repositories')
        );

        expect(searchTools(registry, 'github'))
            .toHaveLength(1);
    });

    it('excludes unregistered tools', () => {
        registry.unregister('browser_click');

        expect(searchTools(registry, 'browser')).toEqual([
            {
                name: 'browser_snapshot',
                description: 'Capture page snapshot',
            },
        ]);
    });

    it('支持多个关键词及部分命中', () => {
        registry.register(
            createTool(
                'mcp_project-info_get_project_info',
                'Get package.json information for dev-agent'
            )
        );

        expect(
            searchTools(registry, '  PACKAGE.JSON   dependencies npm scripts  ')
        ).toEqual([
            {
                name: 'mcp_project-info_get_project_info',
                description: 'Get package.json information for dev-agent',
            },
        ]);
    });

    it('按相关性排序后再应用 limit', () => {
        const local = new ToolRegistry();

        local.registerBatch([
            createTool('custom_action', 'Click an element'),
            createTool('browser_snapshot', 'Capture page snapshot'),
            createTool('browser_click', 'Click an element'),
        ]);

        expect(
            searchTools(local, 'browser click', 2).map(item => item.name)
        ).toEqual([
            'browser_click',
            'browser_snapshot',
        ]);
    });

    it('完整工具名匹配优先于部分匹配', () => {
        const local = new ToolRegistry();

        local.registerBatch([
            createTool('read_file_extended'),
            createTool('read_file'),
        ]);

        expect(
            searchTools(local, 'read_file', 1).map(item => item.name)
        ).toEqual(['read_file']);
    });

    it('重复关键词不影响排序', () => {
        const local = new ToolRegistry();

        local.registerBatch([
            createTool('cache_tool', 'Read cached data'),
            createTool('read_tool'),
        ]);

        const result = searchTools(local, 'read read read cache');

        expect(result).toEqual(
            searchTools(local, 'read cache')
        );

        expect(result.map(item => item.name)).toEqual([
            'cache_tool',
            'read_tool',
        ]);
    });

    it('同一关键词不重复计分且同分保持注册顺序', () => {
        const local = new ToolRegistry();

        local.registerBatch([
            createTool('read_first'),
            createTool('read_second', 'Read data'),
        ]);

        expect(
            searchTools(local, 'read').map(item => item.name)
        ).toEqual([
            'read_first',
            'read_second',
        ]);
    });
});