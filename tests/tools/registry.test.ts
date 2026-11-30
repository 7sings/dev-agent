import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ToolRegistry } from '../../src/tools/registry.js';
import type { Tool } from '../../src/tools/types.js';

function createMockTool(name = 'test_tool'): Tool {
    return {
        name,
        schema: {
            type: 'function',
            function: {
                name,
                description: 'A mock tool for testing',
                parameters: {
                    type: 'object',
                    properties: {},
                },
            },
        },
        execute: vi.fn(async () => 'mock result'),
    };
}

describe('ToolRegistry', () => {
    let registry: ToolRegistry;

    beforeEach(() => {
        registry = new ToolRegistry();
    });

    it('should register and retrieve a tool', () => {
        const tool = createMockTool();

        registry.register(tool);

        expect(registry.get(tool.name)).toBe(tool);
    });

    it('should return undefined for an unknown tool', () => {
        expect(registry.get('unknown_tool')).toBeUndefined();
    });

    it('should reject duplicate tool registration', () => {
        const tool = createMockTool();

        registry.register(tool);

        expect(() => registry.register(tool))
            .toThrow(/already registered/);
    });

    it('should reject mismatched tool and schema names', () => {
        const tool = createMockTool();

        const invalidTool: Tool = {
            ...tool,
            name: 'another_tool',
        };

        expect(() => registry.register(invalidTool))
            .toThrow(/does not match/);

        expect(registry.get('another_tool')).toBeUndefined();
    });

    it('should return an empty schema array initially', () => {
        expect(registry.getSchemas()).toEqual([]);
    });

    it('should return schemas of all registered tools', () => {
        const toolA = createMockTool('tool_a');
        const toolB = createMockTool('tool_b');

        registry.register(toolA);
        registry.register(toolB);

        expect(registry.getSchemas()).toEqual([
            toolA.schema,
            toolB.schema,
        ]);
    });

    it('should execute the correct registered tool', async () => {
        const toolA = createMockTool('tool_a');
        const toolB = createMockTool('tool_b');

        registry.register(toolA);
        registry.register(toolB);

        const args = { value: 123 };

        const result = await registry.execute('tool_b', args);

        expect(result).toBe('mock result');
        expect(toolB.execute).toHaveBeenCalledOnce();
        expect(toolB.execute).toHaveBeenCalledWith(args, undefined);
        expect(toolA.execute).not.toHaveBeenCalled();
    });

    it('should reject execution of an unknown tool', async () => {
        await expect(
            registry.execute('unknown_tool', {})
        ).rejects.toThrow(/not registered/);
    });

    it('should propagate tool execution errors', async () => {
        const tool: Tool = {
            ...createMockTool(),
            execute: vi.fn(async () => {
                throw new Error('Tool execution failed');
            }),
        };

        registry.register(tool);

        await expect(
            registry.execute(tool.name, {})
        ).rejects.toThrow('Tool execution failed');
    });
});