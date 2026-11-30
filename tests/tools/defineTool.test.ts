
import { describe, it, expect, vi, expectTypeOf } from 'vitest';
import { z } from 'zod';

import { defineTool } from '../../src/tools/define-tool.js';
import { ToolRegistry } from '../../src/tools/registry.js';

function createEchoTool() {
    const execute = vi.fn(
        async (args: { message: string; repeat: number }) =>
            args.message.repeat(args.repeat)
    );

    const tool = defineTool({
        name: 'echo',
        description: 'Return the provided message',
        parameters: z.strictObject({
            message: z.string().min(1).describe('Message to repeat'),
            repeat: z.number().int().min(1).max(5),
        }),
        execute,
    });

    return { tool, execute };
}

describe('defineTool', () => {
    it('should preserve tool name and description', () => {
        const { tool } = createEchoTool();

        expect(tool.name).toBe('echo');
        expect(tool.schema.type).toBe('function');
        expect(tool.schema.function.name).toBe(tool.name);
        expect(tool.schema.function.description)
            .toBe('Return the provided message');
    });

    it('should generate JSON Schema from Zod', () => {
        const { tool } = createEchoTool();

        expect(tool.schema.function.parameters).toMatchObject({
            type: 'object',
            properties: {
                message: {
                    type: 'string',
                    minLength: 1,
                    description: 'Message to repeat',
                },
                repeat: {
                    type: 'integer',
                    minimum: 1,
                    maximum: 5,
                },
            },
            required: ['message', 'repeat'],
            additionalProperties: false,
        });
    });

    it('should infer business argument types', () => {
        defineTool({
            name: 'type_test',
            description: 'Test type inference',
            parameters: z.strictObject({
                path: z.string(),
                recursive: z.boolean(),
            }),
            async execute(args) {
                expectTypeOf(args).toEqualTypeOf<{
                    path: string;
                    recursive: boolean;
                }>();

                return args.path;
            },
        });
    });

    it.each([
        [1, 'hi'],
        [3, 'hihihi'],
        [5, 'hihihihihi'],
    ])('should execute valid arguments: %i', async (repeat, expected) => {
        const { tool, execute } = createEchoTool();

        const args = { message: 'hi', repeat };

        await expect(tool.execute(args)).resolves.toBe(expected);

        expect(execute).toHaveBeenCalledOnce();
        expect(execute).toHaveBeenCalledWith(args, undefined);
    });

    it.each([
        null,
        undefined,
        123,
        [],
        {},
        { message: 'hi' },
        { message: '', repeat: 3 },
        { message: 123, repeat: 3 },
        { message: 'hi', repeat: '3' },
        { message: 'hi', repeat: 0 },
        { message: 'hi', repeat: 6 },
        { message: 'hi', repeat: 2.5 },
        { message: 'hi', repeat: 3, extra: true },
    ])('should reject invalid arguments: %j', async (args) => {
        const { tool, execute } = createEchoTool();

        await expect(tool.execute(args))
            .rejects.toThrow(z.ZodError);

        expect(execute).not.toHaveBeenCalled();
    });

    it('should reject asynchronously instead of throwing synchronously', async () => {
        const { tool } = createEchoTool();

        const promise = tool.execute({
            message: 'hi',
            repeat: 0,
        });

        expect(promise).toBeInstanceOf(Promise);

        await expect(promise).rejects.toThrow(z.ZodError);
    });

    it('should pass parsed data to the business function', async () => {
        const execute = vi.fn(async (args: { count: number }) => args);

        const tool = defineTool({
            name: 'default_test',
            description: 'Test default values',
            parameters: z.strictObject({
                count: z.number().default(1),
            }),
            execute,
        });

        await expect(tool.execute({})).resolves.toEqual({
            count: 1,
        });

        expect(execute).toHaveBeenCalledWith({
            count: 1,
        }, undefined);

        expect(
            tool.schema.function.parameters?.required ?? []
        ).not.toContain('count');
    });

    it('should preserve business execution errors', async () => {
        const error = new Error('Business execution failed');

        const tool = defineTool({
            name: 'failing_tool',
            description: 'Test error propagation',
            parameters: z.strictObject({}),
            async execute() {
                throw error;
            },
        });

        await expect(tool.execute({})).rejects.toBe(error);
    });

    it('should integrate with the existing ToolRegistry', async () => {
        const registry = new ToolRegistry();
        const { tool } = createEchoTool();

        registry.register(tool);

        expect(registry.get('echo')).toBe(tool);
        expect(registry.getSchemas()).toEqual([tool.schema]);

        await expect(
            registry.execute('echo', {
                message: 'hi',
                repeat: 2,
            })
        ).resolves.toBe('hihi');

        await expect(
            registry.execute('echo', {
                message: 'hi',
                repeat: 0,
            })
        ).rejects.toThrow(z.ZodError);
    });
});
