
import { beforeEach, describe, expect, it } from 'vitest';
import { ToolRegistry } from '../../src/tools/registry';
import type { Tool } from '../../src/tools/types';

function createTool(
    name: string,
    schemaName = name,
): Tool {
    return {
        name,
        schema: {
            type: 'function',
            function: {
                name: schemaName,
                description: `Test tool ${name}`,
                parameters: {
                    type: 'object',
                    properties: {},
                },
            },
        },
        async execute() {
            return name;
        },
    };
}

describe('ToolRegistry batch operations', () => {
    let registry: ToolRegistry;

    beforeEach(() => {
        registry = new ToolRegistry();
    });

    // ========================================
    // 批量注册
    // ========================================

    it('accepts an empty batch', () => {
        const existing = createTool('existing');
        registry.register(existing);

        registry.registerBatch([]);

        expect(registry.getTools()).toEqual([existing]);
    });

    it('registers all tools in a valid batch', () => {
        const a = createTool('a');
        const b = createTool('b');
        const c = createTool('c');

        registry.registerBatch([a, b, c]);

        expect(registry.getTools()).toEqual([a, b, c]);
        expect(registry.getSchemas()).toHaveLength(3);
    });

    it('preserves original tool references', () => {
        const a = createTool('a');

        registry.registerBatch([a]);

        expect(registry.get('a')).toBe(a);
    });

    it('executes batch-registered tools', async () => {
        registry.registerBatch([
            createTool('a'),
            createTool('b'),
        ]);

        await expect(
            registry.execute('a', {})
        ).resolves.toBe('a');

        await expect(
            registry.execute('b', {})
        ).resolves.toBe('b');
    });

    // ========================================
    // 原子性与冲突检测
    // ========================================

    it('rejects existing name conflicts without partial registration', () => {
        const existing = createTool('existing');
        registry.register(existing);

        expect(() =>
            registry.registerBatch([
                createTool('a'),
                createTool('existing'),
                createTool('b'),
            ])
        ).toThrow();

        expect(registry.getTools()).toEqual([existing]);
        expect(registry.get('existing')).toBe(existing);
        expect(registry.get('a')).toBeUndefined();
        expect(registry.get('b')).toBeUndefined();
    });

    it('rejects duplicate names within a batch', () => {
        expect(() =>
            registry.registerBatch([
                createTool('a'),
                createTool('b'),
                createTool('a'),
            ])
        ).toThrow();

        expect(registry.getTools()).toEqual([]);
    });

    it('rejects schema name mismatches without partial registration', () => {
        expect(() =>
            registry.registerBatch([
                createTool('a'),
                createTool('b', 'wrong_name'),
            ])
        ).toThrow();

        expect(registry.getTools()).toEqual([]);
    });

    it('preserves existing tools when a batch fails validation', () => {
        const existing = createTool('existing');
        registry.register(existing);

        expect(() =>
            registry.registerBatch([
                createTool('a'),
                createTool('b', 'invalid'),
            ])
        ).toThrow();

        expect(registry.getTools()).toEqual([existing]);
        expect(registry.get('existing')).toBe(existing);
    });

    // ========================================
    // getTools 快照行为
    // ========================================

    it('returns an independent array from getTools', () => {
        const a = createTool('a');
        registry.register(a);

        const snapshot = registry.getTools();
        snapshot.push(createTool('b'));

        expect(registry.getTools()).toEqual([a]);
        expect(registry.get('b')).toBeUndefined();
    });

    it('does not mutate previous snapshots after registration', () => {
        const a = createTool('a');

        registry.register(a);
        const snapshot = registry.getTools();

        registry.register(createTool('b'));

        expect(snapshot).toEqual([a]);
        expect(registry.getTools()).toHaveLength(2);
    });

    // ========================================
    // 注销工具
    // ========================================

    it('unregisters an existing tool', () => {
        registry.register(createTool('a'));

        expect(registry.unregister('a')).toBe(true);
        expect(registry.get('a')).toBeUndefined();
        expect(registry.getSchemas()).toEqual([]);
    });

    it('returns false when unregistering an unknown tool', () => {
        expect(registry.unregister('missing')).toBe(false);
    });

    it('supports repeated unregistration', () => {
        registry.register(createTool('a'));

        expect(registry.unregister('a')).toBe(true);
        expect(registry.unregister('a')).toBe(false);
    });

    it('does not affect unrelated tools during unregistration', () => {
        const b = createTool('b');

        registry.registerBatch([
            createTool('a'),
            b,
        ]);

        registry.unregister('a');

        expect(registry.getTools()).toEqual([b]);
        expect(registry.get('b')).toBe(b);
    });

    it('rejects execution after unregistration', async () => {
        registry.register(createTool('a'));
        registry.unregister('a');

        await expect(
            registry.execute('a', {})
        ).rejects.toThrow(/not registered/);
    });

    it('allows a tool name to be registered again after removal', () => {
        const original = createTool('a');
        const replacement = createTool('a');

        registry.register(original);
        registry.unregister('a');
        registry.register(replacement);

        expect(registry.get('a')).toBe(replacement);
        expect(registry.get('a')).not.toBe(original);
    });
});
