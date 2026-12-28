import {
    describe,
    expect,
    it,
    beforeEach,
} from 'vitest';

import { createSearchToolsTool } from '../../src/tools/search-tools';
import { ToolRegistry } from '../../src/tools/registry';
import type { Tool } from '../../src/tools/types';

function createTool(
    name: string,
    description = ''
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

describe('createSearchToolsTool', () => {
    let registry: ToolRegistry;
    let tool: ReturnType<typeof createSearchToolsTool>;

    beforeEach(() => {
        registry = new ToolRegistry();

        registry.registerBatch([
            createTool('read_file', 'Read file contents'),
            createTool('browser_click', 'Click an element'),
            createTool('browser_snapshot', 'Capture page'),
        ]);

        tool = createSearchToolsTool(registry);
    });

    describe('tool metadata', () => {
        it('uses the correct tool name', () => {
            expect(tool.name).toBe('search_tools');
        });

        it('uses the correct schema function name', () => {
            expect(tool.schema.function.name)
                .toBe('search_tools');
        });
    });

    describe('successful execution', () => {
        it('returns matching tools in an object', async () => {
            const result = await tool.execute({
                query: 'browser',
            });

            expect(result).toEqual({
                tools: [
                    {
                        name: 'browser_click',
                        description: 'Click an element',
                    },
                    {
                        name: 'browser_snapshot',
                        description: 'Capture page',
                    },
                ],
            });
        });

        it('respects an explicit limit', async () => {
            const result = await tool.execute({
                query: 'browser',
                limit: 1,
            });

            expect(result).toEqual({
                tools: [
                    {
                        name: 'browser_click',
                        description: 'Click an element',
                    },
                ],
            });
        });

        it('uses ten as the default limit', async () => {
            for (let i = 0; i < 15; i++) {
                registry.register(
                    createTool(`example_tool_${i}`)
                );
            }

            const result = await tool.execute({
                query: 'example_tool',
            });

            expect(result).toEqual({
                tools: Array.from(
                    { length: 10 },
                    (_, i) => ({
                        name: `example_tool_${i}`,
                        description: '',
                    })
                ),
            });
        });

        it('trims query whitespace', async () => {
            expect(
                await tool.execute({
                    query: '  browser  ',
                })
            ).toEqual(
                await tool.execute({
                    query: 'browser',
                })
            );
        });

        it('supports case-insensitive searches', async () => {
            expect(
                await tool.execute({
                    query: 'BROWSER',
                })
            ).toEqual(
                await tool.execute({
                    query: 'browser',
                })
            );
        });

        it('returns an empty result for unmatched queries', async () => {
            await expect(
                tool.execute({
                    query: 'nonexistent',
                })
            ).resolves.toEqual({
                tools: [],
            });
        });

        it('reflects newly registered tools', async () => {
            registry.register(
                createTool('github_search', 'Search repositories')
            );

            await expect(
                tool.execute({
                    query: 'github',
                })
            ).resolves.toEqual({
                tools: [
                    {
                        name: 'github_search',
                        description: 'Search repositories',
                    },
                ],
            });
        });

        it('does not modify the registry', async () => {
            const before = registry.getTools();

            await tool.execute({
                query: 'browser',
            });

            expect(registry.getTools()).toEqual(before);
        });
    });

    describe('argument validation', () => {
        it.each([
            ['missing query', {}],
            ['empty query', { query: '' }],
            ['blank query', { query: '   ' }],
            ['non-string query', { query: 123 }],
            ['null query', { query: null }],
            ['oversized query', { query: 'a'.repeat(201) }],
            ['zero limit', { query: 'browser', limit: 0 }],
            ['negative limit', { query: 'browser', limit: -1 }],
            ['oversized limit', { query: 'browser', limit: 21 }],
            ['fractional limit', { query: 'browser', limit: 1.5 }],
            ['string limit', { query: 'browser', limit: '2' }],
            ['null limit', { query: 'browser', limit: null }],
            ['unknown property', {
                query: 'browser',
                extra: true,
            }],
        ])('rejects %s', async (_, args) => {
            await expect(
                tool.execute(args)
            ).rejects.toThrow();
        });

        it('accepts a query of exactly 200 characters', async () => {
            await expect(
                tool.execute({
                    query: 'a'.repeat(200),
                })
            ).resolves.toEqual({
                tools: [],
            });
        });

        it('accepts the maximum limit', async () => {
            await expect(
                tool.execute({
                    query: 'browser',
                    limit: 20,
                })
            ).resolves.toMatchObject({
                tools: expect.any(Array),
            });
        });

        it('validates query length after trimming', async () => {
            await expect(
                tool.execute({
                    query: `  ${'a'.repeat(200)}  `,
                })
            ).resolves.toEqual({
                tools: [],
            });
        });
    });

    describe('cancellation', () => {
        it('rejects an already aborted signal', async () => {
            const controller = new AbortController();
            const reason = new Error('Task cancelled');

            controller.abort(reason);

            await expect(
                tool.execute(
                    { query: 'browser' },
                    { signal: controller.signal }
                )
            ).rejects.toBe(reason);
        });

        it('supports a non-aborted signal', async () => {
            const controller = new AbortController();

            await expect(
                tool.execute(
                    { query: 'browser' },
                    { signal: controller.signal }
                )
            ).resolves.toMatchObject({
                tools: expect.any(Array),
            });
        });
    });
});