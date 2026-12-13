import {
    describe,
    expect,
    it,
    beforeEach,
    vi,
} from 'vitest';

import { executeToolCall } from '../../src/core/agent-support';
import { ToolRegistry } from '../../src/tools/registry';
import type { Tool } from '../../src/tools/types';

import type {
    ChatCompletionMessageToolCall,
} from 'openai/resources';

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
        execute: vi.fn(async () => ({
            executed: true,
        })),
    };
}

function createCall(
    name: string,
    args = '{}'
): ChatCompletionMessageToolCall {
    return {
        id: 'call-1',
        type: 'function',
        function: {
            name,
            arguments: args,
        },
    };
}

describe('executeToolCall active tool restriction', () => {
    let registry: ToolRegistry;
    let tool: Tool;

    beforeEach(() => {
        registry = new ToolRegistry();

        tool = createTool('browser_click');

        registry.register(tool);
    });

    it('preserves unrestricted execution by default', async () => {
        const result = await executeToolCall(
            registry,
            createCall('browser_click'),
            {
                timeoutMs: 1000,
            }
        );

        expect(result.content).toBe(JSON.stringify({
            success: true,
            data: { executed: true },
        }));

        expect(tool.execute).toHaveBeenCalledTimes(1);
    });

    it('allows an active registered tool', async () => {
        const result = await executeToolCall(
            registry,
            createCall('browser_click'),
            {
                timeoutMs: 1000,
                activeNames: new Set(['browser_click']),
            }
        );

        expect(result.content).toBe(JSON.stringify({
            success: true,
            data: { executed: true },
        }));

        expect(tool.execute).toHaveBeenCalledTimes(1);
    });

    it('rejects an inactive registered tool', async () => {
        const result = await executeToolCall(
            registry,
            createCall('browser_click'),
            {
                timeoutMs: 1000,
                activeNames: new Set(['search_tools']),
            }
        );

        expect(result.content).toBe(JSON.stringify({
            success: false,
            error: 'Tool is not active: browser_click',
        }));

        expect(tool.execute).not.toHaveBeenCalled();
    });

    it('rejects all calls with an empty active set', async () => {
        const result = await executeToolCall(
            registry,
            createCall('browser_click'),
            {
                timeoutMs: 1000,
                activeNames: new Set<string>(),
            }
        );

        expect(result.content).toBe(JSON.stringify({
            success: false,
            error: 'Tool is not active: browser_click',
        }));

        expect(tool.execute).not.toHaveBeenCalled();
    });

    it('does not invoke registry.execute for inactive tools', async () => {
        const executeSpy = vi.spyOn(registry, 'execute');

        await executeToolCall(
            registry,
            createCall('browser_click'),
            {
                timeoutMs: 1000,
                activeNames: new Set<string>(),
            }
        );

        expect(executeSpy).not.toHaveBeenCalled();
    });

    it('checks activation before parsing arguments', async () => {
        const result = await executeToolCall(
            registry,
            createCall('browser_click', 'invalid-json'),
            {
                timeoutMs: 1000,
                activeNames: new Set<string>(),
            }
        );

        expect(result.content).toBe(JSON.stringify({
            success: false,
            error: 'Tool is not active: browser_click',
        }));

        expect(tool.execute).not.toHaveBeenCalled();
    });

    it('still validates arguments for active tools', async () => {
        const result = await executeToolCall(
            registry,
            createCall('browser_click', 'invalid-json'),
            {
                timeoutMs: 1000,
                activeNames: new Set(['browser_click']),
            }
        );

        expect(result.content).toContain('"success":false');
        expect(tool.execute).not.toHaveBeenCalled();
    });

    it('rejects an active but unregistered tool', async () => {
        const result = await executeToolCall(
            registry,
            createCall('missing_tool'),
            {
                timeoutMs: 1000,
                activeNames: new Set(['missing_tool']),
            }
        );

        expect(result.content).toBe(JSON.stringify({
            success: false,
            error: 'Tool with name "missing_tool" is not registered.',
        }));
    });

    it('preserves tool message metadata on rejection', async () => {
        const result = await executeToolCall(
            registry,
            createCall('browser_click'),
            {
                timeoutMs: 1000,
                activeNames: new Set<string>(),
            }
        );

        expect(result).toEqual({
            role: 'tool',
            tool_call_id: 'call-1',
            content: JSON.stringify({
                success: false,
                error: 'Tool is not active: browser_click',
            }),
        });
    });

    it('preserves external cancellation semantics', async () => {
        const controller = new AbortController();
        const reason = new Error('Task cancelled');

        controller.abort(reason);

        await expect(
            executeToolCall(
                registry,
                createCall('browser_click'),
                {
                    timeoutMs: 1000,
                    activeNames: new Set(['browser_click']),
                    signal: controller.signal,
                }
            )
        ).rejects.toBe(reason);

        expect(tool.execute).not.toHaveBeenCalled();
    });

    it('does not mutate the active name snapshot', async () => {
        const activeNames = new Set([
            'search_tools',
            'browser_click',
        ]);

        await executeToolCall(
            registry,
            createCall('browser_click'),
            {
                timeoutMs: 1000,
                activeNames,
            }
        );

        expect([...activeNames]).toEqual([
            'search_tools',
            'browser_click',
        ]);
    });
});