import { describe, expect, it, beforeEach } from 'vitest';

import { createActiveToolSet } from '../../src/core/agent-support';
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

describe('createActiveToolSet', () => {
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

    it('activates all registered tools by default', () => {
        const active = createActiveToolSet(registry);

        expect(active.list()).toEqual([
            'search_tools',
            'read_file',
            'browser_click',
            'browser_snapshot',
        ]);
    });

    it('activates all tools for explicit undefined', () => {
        const active = createActiveToolSet(
            registry,
            undefined
        );

        expect(active.list()).toHaveLength(4);
    });

    it('activates no tools for an empty array', () => {
        const active = createActiveToolSet(registry, []);

        expect(active.list()).toEqual([]);
    });

    it('activates only requested tools', () => {
        const active = createActiveToolSet(registry, [
            'search_tools',
            'read_file',
        ]);

        expect(active.list()).toEqual([
            'search_tools',
            'read_file',
        ]);

        expect(active.has('browser_click')).toBe(false);
    });

    it('ignores unregistered tool names', () => {
        const active = createActiveToolSet(registry, [
            'missing',
            'search_tools',
            'unknown',
        ]);

        expect(active.list()).toEqual(['search_tools']);
    });

    it('returns empty set for entirely unknown names', () => {
        const active = createActiveToolSet(registry, [
            'missing',
            'unknown',
        ]);

        expect(active.list()).toEqual([]);
    });

    it('deduplicates requested names', () => {
        const active = createActiveToolSet(registry, [
            'read_file',
            'read_file',
            'search_tools',
            'read_file',
        ]);

        expect(active.list()).toEqual([
            'read_file',
            'search_tools',
        ]);
    });

    it('preserves requested order', () => {
        const active = createActiveToolSet(registry, [
            'browser_snapshot',
            'read_file',
            'search_tools',
        ]);

        expect(active.list()).toEqual([
            'browser_snapshot',
            'read_file',
            'search_tools',
        ]);
    });

    it('supports an empty registry', () => {
        const active = createActiveToolSet(
            new ToolRegistry()
        );

        expect(active.list()).toEqual([]);
    });

    it('isolates activation state between runs', () => {
        const first = createActiveToolSet(registry, [
            'search_tools',
        ]);

        const second = createActiveToolSet(registry, [
            'search_tools',
        ]);

        first.activate(['browser_click']);

        expect(first.has('browser_click')).toBe(true);
        expect(second.has('browser_click')).toBe(false);
    });

    it('isolates initial name mutations', () => {
        const names = ['search_tools'];
        const active = createActiveToolSet(registry, names);

        names.push('browser_click');

        expect(active.list()).toEqual(['search_tools']);
    });

    it('does not automatically activate newly registered tools', () => {
        const active = createActiveToolSet(registry);

        registry.register(createTool('github_search'));

        expect(active.has('github_search')).toBe(false);
    });

    it('reflects current registry for new runs', () => {
        registry.register(createTool('github_search'));

        const active = createActiveToolSet(registry);

        expect(active.has('github_search')).toBe(true);
    });

    it('does not modify the registry', () => {
        const before = registry.getTools();

        const active = createActiveToolSet(registry, [
            'search_tools',
        ]);

        active.activate(['browser_click']);

        expect(registry.getTools()).toEqual(before);
    });
});