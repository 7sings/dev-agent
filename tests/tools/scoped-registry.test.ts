import type { ToolExecutionContext } from '../../src/tools/types.js';

import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';

import { ToolRegistry } from '../../src/tools/registry.js';
import { defineTool } from '../../src/tools/define-tool.js';
import {
    createScopedRegistry,
} from '../../src/tools/scoped-registry.js';

function createMockTool(name: string) {
    const execute = vi.fn(
        async (
            args: { value: string },
            _context?: ToolExecutionContext,
        ) => ({
            name,
            value: args.value,
        })
    );

    const tool = defineTool({
        name,
        description: `Mock ${name}`,
        parameters: z.strictObject({
            value: z.string().min(1),
        }),
        execute,
    });

    return { tool, execute };
}

function createFixture() {
    const parent = new ToolRegistry();

    const readFile = createMockTool('read_file');
    const searchCode = createMockTool('search_code');
    const delegateReview = createMockTool('delegate_review');

    parent.register(readFile.tool);
    parent.register(searchCode.tool);
    parent.register(delegateReview.tool);

    return {
        parent,
        readFile,
        searchCode,
        delegateReview,
    };
}

function getToolNames(registry: ToolRegistry): string[] {
    return registry.getSchemas().map(schema => {
        if (schema.type !== 'function') {
            throw new Error('Expected function tool');
        }

        return schema.function.name;
    });
}

describe('createScopedRegistry', () => {
    it('01. creates a distinct registry instance', () => {
        const { parent } = createFixture();

        const child = createScopedRegistry(
            parent,
            ['read_file']
        );

        expect(child).not.toBe(parent);
    });

    it('02. exposes only allowed tool schemas', () => {
        const { parent } = createFixture();

        const child = createScopedRegistry(
            parent,
            ['read_file', 'search_code']
        );

        expect(getToolNames(child)).toEqual([
            'read_file',
            'search_code',
        ]);
    });

    it('03. reuses original tool instances', () => {
        const { parent, readFile, searchCode } =
            createFixture();

        const child = createScopedRegistry(
            parent,
            ['read_file', 'search_code']
        );

        expect(child.get('read_file')).toBe(readFile.tool);
        expect(child.get('search_code')).toBe(searchCode.tool);
    });

    it('04. preserves the source registry', () => {
        const { parent } = createFixture();

        createScopedRegistry(parent, ['read_file']);

        expect(getToolNames(parent)).toEqual([
            'read_file',
            'search_code',
            'delegate_review',
        ]);
    });

    it('05. supports an empty allowlist', () => {
        const { parent } = createFixture();

        const child = createScopedRegistry(parent, []);

        expect(child.getSchemas()).toEqual([]);
        expect(child.get('read_file')).toBeUndefined();
    });

    it('06. rejects missing tools', () => {
        const { parent } = createFixture();

        expect(() =>
            createScopedRegistry(parent, ['unknown_tool'])
        ).toThrow('Missing required tool: unknown_tool');
    });

    it('07. rejects duplicate names', () => {
        const { parent } = createFixture();

        expect(() =>
            createScopedRegistry(
                parent,
                ['read_file', 'read_file']
            )
        ).toThrow(/already registered/i);
    });

    it('08. failed creation does not modify parent', () => {
        const { parent } = createFixture();

        const before = getToolNames(parent);

        expect(() =>
            createScopedRegistry(
                parent,
                ['read_file', 'unknown_tool']
            )
        ).toThrow();

        expect(getToolNames(parent)).toEqual(before);
    });

    it('09. executes allowed tools', async () => {
        const { parent, readFile } = createFixture();

        const child = createScopedRegistry(
            parent,
            ['read_file']
        );

        const result = await child.execute(
            'read_file',
            { value: 'test' }
        );

        expect(result).toEqual({
            name: 'read_file',
            value: 'test',
        });

        expect(readFile.execute).toHaveBeenCalledTimes(1);
    });

    it('10. rejects unauthorized delegation', async () => {
        const { parent, delegateReview } =
            createFixture();

        const child = createScopedRegistry(
            parent,
            ['read_file', 'search_code']
        );

        await expect(
            child.execute(
                'delegate_review',
                { value: 'nested task' }
            )
        ).rejects.toThrow(/not registered/i);

        expect(delegateReview.execute).not.toHaveBeenCalled();
    });

    it('11. isolates multiple scoped registries', () => {
        const { parent } = createFixture();

        const a = createScopedRegistry(
            parent,
            ['read_file']
        );

        const b = createScopedRegistry(
            parent,
            ['search_code']
        );

        expect(getToolNames(a)).toEqual(['read_file']);
        expect(getToolNames(b)).toEqual(['search_code']);

        expect(a.get('search_code')).toBeUndefined();
        expect(b.get('read_file')).toBeUndefined();
    });

    it('12. parent registration does not expand child scope', () => {
        const { parent } = createFixture();

        const child = createScopedRegistry(
            parent,
            ['read_file']
        );

        parent.register(
            createMockTool('new_tool').tool
        );

        expect(parent.get('new_tool')).toBeDefined();
        expect(child.get('new_tool')).toBeUndefined();
    });

    it('13. child registration does not modify parent', () => {
        const { parent } = createFixture();

        const child = createScopedRegistry(
            parent,
            ['read_file']
        );

        child.register(
            createMockTool('child_only').tool
        );

        expect(child.get('child_only')).toBeDefined();
        expect(parent.get('child_only')).toBeUndefined();
    });

    it('14. preserves original parameter validation', async () => {
        const { parent, readFile } = createFixture();

        const child = createScopedRegistry(
            parent,
            ['read_file']
        );

        await expect(
            child.execute('read_file', { value: 123 })
        ).rejects.toThrow();

        expect(readFile.execute).not.toHaveBeenCalled();
    });

    it('15. forwards the original AbortSignal', async () => {
        const { parent, readFile } = createFixture();
        const controller = new AbortController();

        const child = createScopedRegistry(
            parent,
            ['read_file']
        );

        await child.execute(
            'read_file',
            { value: 'test' },
            { signal: controller.signal }
        );

        expect(readFile.execute).toHaveBeenCalledWith(
            { value: 'test' },
            { signal: controller.signal }
        );
    });

    it('16. rejects pre-aborted execution', async () => {
        const { parent, readFile } = createFixture();
        const controller = new AbortController();

        const reason = new Error('Cancelled');
        controller.abort(reason);

        const child = createScopedRegistry(
            parent,
            ['read_file']
        );

        await expect(
            child.execute(
                'read_file',
                { value: 'test' },
                { signal: controller.signal }
            )
        ).rejects.toBe(reason);

        expect(readFile.execute).not.toHaveBeenCalled();
    });
});
