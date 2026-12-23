import {
    describe,
    expect,
    it,
    beforeEach,
    vi,
} from 'vitest';

import { AgentRuntime } from '../../src/core/agent';
import { LLMClient } from '../../src/core/llm';
import { ToolRegistry } from '../../src/tools/registry';
import { createSearchToolsTool } from '../../src/tools/search-tools';

import { GraphAgentRuntime } from '../../src/core/graph-agent';
import type { AgentRunner } from '../../src/core/agent';

import type { Tool } from '../../src/tools/types';
import type {
    ChatCompletionMessage,
    ChatCompletionMessageToolCall,
} from 'openai/resources';

function createToolCall(
    name: string,
    args: unknown = {},
    id = 'call-1'
): ChatCompletionMessageToolCall {
    return {
        id,
        type: 'function',
        function: {
            name,
            arguments: JSON.stringify(args),
        },
    };
}

function toolResponse(
    ...calls: ChatCompletionMessageToolCall[]
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: calls,
    };
}

function finalResponse(): ChatCompletionMessage {
    return {
        role: 'assistant',
        content: 'Done',
        refusal: null,
    };
}

function createTool(
    name: string,
    result: unknown = { ok: true }
): Tool {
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
        execute: vi.fn(async () => result),
    };
}

describe.each([
    {
        name: 'Legacy',
        Runtime: AgentRuntime,
    },
    {
        name: 'Graph',
        Runtime: GraphAgentRuntime,
    },
])('$name Runtime Active Tool Set', ({ Runtime }) => {
    let registry: ToolRegistry;
    let llm: LLMClient;
    let agent: AgentRunner;
    let browserTool: Tool;

    const messages = [
        {
            role: 'user' as const,
            content: 'Test active tools',
        },
    ];

    beforeEach(() => {
        registry = new ToolRegistry();

        registry.register(
            createSearchToolsTool(registry)
        );

        registry.register(createTool('read_file'));

        browserTool = createTool('browser_click');

        registry.register(browserTool);

        llm = new LLMClient({
            apiKey: 'test-key',
            baseURL: 'http://localhost:1',
            model: 'test-model',
        });

        vi.spyOn(llm, 'complete')
            .mockRejectedValue(
                new Error('Unexpected LLM call')
            );

        agent = new Runtime(llm, registry);
    });

    function exposedNames(round: number): string[] {
        const call = vi.mocked(llm.complete)
            .mock.calls[round];

        if (!call) {
            throw new Error(`Missing LLM round: ${round}`);
        }

        return (call[0].tools ?? [])
            .filter(tool => tool.type === 'function')
            .map(tool => tool.function.name);
    }
    it('preserves cancellation from model_end before returning success', async () => {
        const controller = new AbortController();
        const reason = new Error('Cancelled at model_end');

        vi.spyOn(llm, 'streamComplete')
            .mockResolvedValue(finalResponse());

        await expect(agent.run(messages, {
            signal: controller.signal,

            onEvent(event) {
                if (event.type === 'model_end') {
                    controller.abort(reason);
                }
            },
        })).rejects.toBe(reason);
    });
    it('emits model_end before rejecting a final-round tool call', async () => {
        const onEvent = vi.fn();

        vi.spyOn(llm, 'streamComplete')
            .mockResolvedValue(
                toolResponse(createToolCall('browser_click'))
            );

        await expect(agent.run(messages, {
            maxIterations: 1,
            reserveFinalIteration: true,
            onEvent,
        })).rejects.toThrow(
            'Tool calls are not allowed in final iteration'
        );

        // 即使模型请求调用工具，也不能真正执行
        expect(browserTool.execute).not.toHaveBeenCalled();

        // 模型响应生命周期应该完整
        expect(onEvent.mock.calls).toEqual([
            [{ type: 'model_start', iteration: 1 }],
            [{
                type: 'model_end',
                iteration: 1,
                hasToolCalls: true,
            }],
        ]);
    });

    it('exposes all tools by default', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(finalResponse());

        await agent.run(messages);

        expect(exposedNames(0)).toEqual([
            'search_tools',
            'read_file',
            'browser_click',
        ]);
    });

    it('exposes only initially active tools', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(finalResponse());

        await agent.run(messages, {
            initialActiveTools: ['search_tools'],
        });

        expect(exposedNames(0)).toEqual([
            'search_tools',
        ]);
    });

    it('supports an empty initial active set', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(finalResponse());

        await agent.run(messages, {
            initialActiveTools: [],
        });

        expect(exposedNames(0)).toEqual([]);
    });

    it('activates discovered tools in the next round', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall('search_tools', {
                        query: 'browser',
                    })
                )
            )
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall('browser_click')
                )
            )
            .mockResolvedValueOnce(finalResponse());

        const result = await agent.run(messages, {
            initialActiveTools: ['search_tools'],
        });

        expect(exposedNames(0)).toEqual([
            'search_tools',
        ]);

        expect(exposedNames(1)).toEqual([
            'search_tools',
            'browser_click',
        ]);

        expect(browserTool.execute)
            .toHaveBeenCalledTimes(1);

        expect(result.content).toBe('Done');
        expect(result.iterations).toBe(3);
        expect(result.toolCalls).toBe(2);
    });

    it('rejects inactive tool execution', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall('browser_click')
                )
            )
            .mockResolvedValueOnce(finalResponse());

        const result = await agent.run(messages, {
            initialActiveTools: ['search_tools'],
        });

        expect(browserTool.execute)
            .not.toHaveBeenCalled();

        expect(result.messages).toContainEqual({
            role: 'tool',
            tool_call_id: 'call-1',
            content: JSON.stringify({
                success: false,
                error: 'Tool is not active: browser_click',
            }),
        });
    });

    it('rejects newly discovered tools in the same round', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall(
                        'search_tools',
                        { query: 'browser' },
                        'search-call'
                    ),
                    createToolCall(
                        'browser_click',
                        {},
                        'premature-call'
                    )
                )
            )
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall(
                        'browser_click',
                        {},
                        'valid-call'
                    )
                )
            )
            .mockResolvedValueOnce(finalResponse());

        const result = await agent.run(messages, {
            initialActiveTools: ['search_tools'],
        });

        expect(result.messages).toContainEqual({
            role: 'tool',
            tool_call_id: 'premature-call',
            content: JSON.stringify({
                success: false,
                error: 'Tool is not active: browser_click',
            }),
        });

        expect(browserTool.execute)
            .toHaveBeenCalledTimes(1);

        expect(exposedNames(1)).toContain(
            'browser_click'
        );
    });

    it('does not activate tools after failed searches', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall('search_tools', {
                        query: '',
                    })
                )
            )
            .mockResolvedValueOnce(finalResponse());

        await agent.run(messages, {
            initialActiveTools: ['search_tools'],
        });

        expect(exposedNames(1)).toEqual([
            'search_tools',
        ]);
    });

    it('does not activate anything for unmatched searches', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall('search_tools', {
                        query: 'nonexistent',
                    })
                )
            )
            .mockResolvedValueOnce(finalResponse());

        await agent.run(messages, {
            initialActiveTools: ['search_tools'],
        });

        expect(exposedNames(1)).toEqual([
            'search_tools',
        ]);
    });

    it('ignores discovery-shaped results from ordinary tools', async () => {
        registry.register(
            createTool('fake_discovery', {
                tools: [
                    { name: 'browser_click' },
                ],
            })
        );

        vi.mocked(llm.complete)
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall('fake_discovery')
                )
            )
            .mockResolvedValueOnce(finalResponse());

        await agent.run(messages, {
            initialActiveTools: [
                'search_tools',
                'fake_discovery',
            ],
        });

        expect(exposedNames(1)).toEqual([
            'search_tools',
            'fake_discovery',
        ]);
    });

    it('isolates activation state between runs', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall('search_tools', {
                        query: 'browser',
                    })
                )
            )
            .mockResolvedValueOnce(finalResponse())
            .mockResolvedValueOnce(finalResponse());

        const options = {
            initialActiveTools: ['search_tools'],
        };

        await agent.run(messages, options);
        await agent.run(messages, options);

        expect(exposedNames(1)).toContain(
            'browser_click'
        );

        expect(exposedNames(2)).toEqual([
            'search_tools',
        ]);
    });

    it('deduplicates repeated discovery results', async () => {
        vi.mocked(llm.complete)
            .mockResolvedValueOnce(
                toolResponse(
                    createToolCall(
                        'search_tools',
                        { query: 'browser' },
                        'search-1'
                    ),
                    createToolCall(
                        'search_tools',
                        { query: 'browser' },
                        'search-2'
                    )
                )
            )
            .mockResolvedValueOnce(finalResponse());

        await agent.run(messages, {
            initialActiveTools: ['search_tools'],
        });

        expect(exposedNames(1)).toEqual([
            'search_tools',
            'browser_click',
        ]);
    });
});