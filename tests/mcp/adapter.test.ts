
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@modelcontextprotocol/client';
import { registerMcpTools } from '../../src/mcp/adapter';
import { evaluateToolPolicy } from '../../src/core/tool-policy';
import { ToolRegistry } from '../../src/tools/registry';

const inputSchema = {
    type: 'object' as const,
    properties: { path: { type: 'string' } },
    required: ['path'],
};

const remote = {
    name: 'read',
    description: 'Read a file',
    inputSchema,
};

const content = [{ type: 'text', text: 'test result' }];

function fixture() {
    const listTools = vi.fn().mockResolvedValue({
        tools: [remote],
    });

    const callTool = vi.fn().mockResolvedValue({
        content,
    });

    const client = {
        listTools,
        callTool,
    } as unknown as Client;

    return {
        client,
        listTools,
        callTool,
        registry: new ToolRegistry(),
    };
}

describe('registerMcpTools', () => {
    let f: ReturnType<typeof fixture>;

    beforeEach(() => {
        f = fixture();
    });

    // ========================================
    // 基础注册与 Schema 适配
    // ========================================

    it('maps names and preserves the remote input schema', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        expect(f.listTools).toHaveBeenCalledTimes(1);
        expect(f.registry.getSchemas()).toEqual([{
            type: 'function',
            function: {
                name: 'mcp_fs_read',
                description: 'Read a file',
                parameters: inputSchema,
            },
        }]);
        const registered = f.registry.get('mcp_fs_read');
        expect(registered?.permission).toBe('allow');
        expect(evaluateToolPolicy(registered!, {
            deniedTools: new Set(),
            approvalRequiredTools: new Set(),
            approvableTools: new Set(),
        })).toEqual({ kind: 'allow' });
    });

    it('supports explicit permission overrides and still respects host deny policy', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read'], 'ask',
        );
        const tool = f.registry.get('mcp_fs_read');
        expect(tool?.permission).toBe('ask');
        expect(evaluateToolPolicy(tool!, {
            deniedTools: new Set(),
            approvalRequiredTools: new Set(),
            approvableTools: new Set(),
        })).toMatchObject({ kind: 'deny' });

        const allowRegistry = new ToolRegistry();
        await registerMcpTools(f.client, allowRegistry, 'fs', ['read']);
        const allowTool = allowRegistry.get('mcp_fs_read')!;
        expect(evaluateToolPolicy(allowTool, {
            deniedTools: new Set(['mcp_fs_read']),
            approvalRequiredTools: new Set(),
            approvableTools: new Set(),
        })).toMatchObject({ kind: 'deny' });
    });

    it('uses the generated name when description is absent', async () => {
        f.listTools.mockResolvedValueOnce({
            tools: [{ name: 'read', inputSchema }],
        });

        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        expect(
            f.registry.get('mcp_fs_read')
                ?.schema.function.description
        ).toBe('mcp_fs_read');
    });

    it('registers multiple tools and isolates server namespaces', async () => {
        f.listTools.mockResolvedValue({
            tools: [
                remote,
                { ...remote, name: 'list' },
            ],
        });

        await registerMcpTools(
            f.client, f.registry, 'first', ['read', 'list']
        );

        await registerMcpTools(
            f.client, f.registry, 'second', ['read', 'list']
        );

        expect(f.registry.getSchemas()).toHaveLength(4);
        expect(
            f.registry.get('mcp_second_list')
        ).toBeDefined();
    });

    // ========================================
    // 白名单与默认拒绝
    // ========================================

    it('does not discover or register tools with an empty allowlist', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', []
        );

        expect(f.listTools).not.toHaveBeenCalled();
        expect(f.registry.getSchemas()).toEqual([]);
    });

    it('registers only explicitly allowed tools', async () => {
        f.listTools.mockResolvedValueOnce({
            tools: [
                remote,
                { ...remote, name: 'list' },
                { ...remote, name: 'write' },
            ],
        });

        await registerMcpTools(
            f.client, f.registry, 'fs', ['read', 'list']
        );

        expect(f.registry.getSchemas()).toHaveLength(2);
        expect(f.registry.get('mcp_fs_read')).toBeDefined();
        expect(f.registry.get('mcp_fs_list')).toBeDefined();
        expect(f.registry.get('mcp_fs_write')).toBeUndefined();
    });

    it('rejects execution of an unauthorized tool', async () => {
        f.listTools.mockResolvedValueOnce({
            tools: [
                remote,
                { ...remote, name: 'write' },
            ],
        });

        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        await expect(
            f.registry.execute('mcp_fs_write', {})
        ).rejects.toThrow(/not registered/);

        expect(f.callTool).not.toHaveBeenCalled();
    });

    it('rejects missing allowed tools without partial registration', async () => {
        await expect(
            registerMcpTools(
                f.client,
                f.registry,
                'fs',
                ['read', 'missing']
            )
        ).rejects.toThrow(/mcp_fs_missing/);

        expect(f.registry.getSchemas()).toEqual([]);
    });

    it('rejects a nonempty allowlist when the remote catalog is empty', async () => {
        f.listTools.mockResolvedValueOnce({
            tools: [],
        });

        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', ['read']
            )
        ).rejects.toThrow(/mcp_fs_read/);

        expect(f.registry.getSchemas()).toEqual([]);
    });

    it('matches remote tool names exactly', async () => {
        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', ['READ']
            )
        ).rejects.toThrow(/mcp_fs_READ/);

        expect(f.registry.getSchemas()).toEqual([]);
    });

    it('does not silently trim allowlisted names', async () => {
        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', [' read ']
            )
        ).rejects.toThrow();

        expect(f.registry.getSchemas()).toEqual([]);
    });

    // ========================================
    // 最终工具名称校验
    // ========================================

    it.each([
        'invalid.tool',
        'invalid tool',
        'invalid/tool',
        '工具',
    ])('rejects invalid final tool name %s', async name => {
        f.listTools.mockResolvedValueOnce({
            tools: [
                remote,
                { ...remote, name },
            ],
        });

        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', ['read', name]
            )
        ).rejects.toThrow(/unavailable/);

        expect(f.registry.getSchemas()).toEqual([]);
    });

    it('rejects an invalid server namespace', async () => {
        await expect(
            registerMcpTools(
                f.client, f.registry, 'invalid.server', ['read']
            )
        ).rejects.toThrow(/unavailable/);

        expect(f.registry.getSchemas()).toEqual([]);
    });

    it('accepts a final tool name of exactly 64 characters', async () => {
        // mcp_fs_ = 7 characters
        const name = 'a'.repeat(57);

        f.listTools.mockResolvedValueOnce({
            tools: [{ ...remote, name }],
        });

        await registerMcpTools(
            f.client, f.registry, 'fs', [name]
        );

        const finalName = `mcp_fs_${name}`;

        expect(finalName).toHaveLength(64);
        expect(f.registry.get(finalName)).toBeDefined();
    });

    it('rejects a final tool name longer than 64 characters', async () => {
        const name = 'a'.repeat(58);

        f.listTools.mockResolvedValueOnce({
            tools: [
                remote,
                { ...remote, name },
            ],
        });

        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', ['read', name]
            )
        ).rejects.toThrow(/unavailable/);

        expect(f.registry.getSchemas()).toEqual([]);
    });

    it('ignores invalid names of unauthorized remote tools', async () => {
        f.listTools.mockResolvedValueOnce({
            tools: [
                remote,
                { ...remote, name: 'invalid.tool' },
            ],
        });

        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        expect(f.registry.getSchemas()).toHaveLength(1);
        expect(f.registry.get('mcp_fs_read')).toBeDefined();
    });

    // ========================================
    // 名称冲突与两阶段注册
    // ========================================

    it('does not silently overwrite duplicate registrations', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        const original = f.registry.get('mcp_fs_read');

        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', ['read']
            )
        ).rejects.toThrow(/mcp_fs_read/);

        expect(f.registry.getSchemas()).toHaveLength(1);
        expect(f.registry.get('mcp_fs_read')).toBe(original);
    });

    it('does not partially register tools when a registry conflict occurs', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        const original = f.registry.get('mcp_fs_read');

        f.listTools.mockResolvedValueOnce({
            tools: [
                { ...remote, name: 'list' },
                remote,
            ],
        });

        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', ['list', 'read']
            )
        ).rejects.toThrow(/mcp_fs_read/);

        expect(f.registry.getSchemas()).toHaveLength(1);
        expect(f.registry.get('mcp_fs_read')).toBe(original);
        expect(f.registry.get('mcp_fs_list')).toBeUndefined();
    });

    it('rejects duplicate remote names within the same batch', async () => {
        f.listTools.mockResolvedValueOnce({
            tools: [
                { ...remote, name: 'list' },
                remote,
                { ...remote, description: 'Duplicate read' },
            ],
        });

        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', ['list', 'read']
            )
        ).rejects.toThrow(/mcp_fs_read/);

        expect(f.registry.getSchemas()).toEqual([]);
    });

    it('preserves previously registered tools when preparation fails', async () => {
        await registerMcpTools(
            f.client, f.registry, 'first', ['read']
        );

        const before = f.registry.getSchemas();
        const original = f.registry.get('mcp_first_read');

        f.listTools.mockResolvedValueOnce({
            tools: [
                remote,
                { ...remote, name: 'invalid.tool' },
            ],
        });

        await expect(
            registerMcpTools(
                f.client,
                f.registry,
                'second',
                ['read', 'invalid.tool']
            )
        ).rejects.toThrow(/unavailable/);

        expect(f.registry.getSchemas()).toEqual(before);
        expect(f.registry.get('mcp_first_read')).toBe(original);
    });

    it('detects final name collisions across server namespaces', async () => {
        f.listTools.mockResolvedValueOnce({
            tools: [{ ...remote, name: 'b_read' }],
        });

        await registerMcpTools(
            f.client, f.registry, 'a', ['b_read']
        );

        const original = f.registry.get('mcp_a_b_read');

        await expect(
            registerMcpTools(
                f.client, f.registry, 'a_b', ['read']
            )
        ).rejects.toThrow(/mcp_a_b_read/);

        expect(f.registry.getSchemas()).toHaveLength(1);
        expect(f.registry.get('mcp_a_b_read')).toBe(original);
    });

    // ========================================
    // 工具调用与错误传播
    // ========================================

    it('forwards original tool name and args and returns content', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        const args = {
            path: 'a.ts',
            nested: { value: 1 },
        };

        await expect(
            f.registry.execute('mcp_fs_read', args)
        ).resolves.toEqual(content);

        expect(f.callTool).toHaveBeenCalledExactlyOnceWith(
            {
                name: 'read',
                arguments: args,
            },
            {
                signal: undefined,
            }
        );
    });

    it.each([
        null, undefined, [], 1, 'text', true,
    ])('rejects non-object args %j before RPC', async args => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        await expect(
            f.registry.execute('mcp_fs_read', args)
        ).rejects.toThrow();

        expect(f.callTool).not.toHaveBeenCalled();
    });

    it('propagates remote isError with serialized content', async () => {
        f.callTool.mockResolvedValueOnce({
            isError: true,
            content,
        });

        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        await expect(
            f.registry.execute('mcp_fs_read', {})
        ).rejects.toThrow(JSON.stringify(content));
    });

    it('propagates RPC errors unchanged', async () => {
        const error = new Error('RPC failed');

        f.callTool.mockRejectedValueOnce(error);

        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        await expect(
            f.registry.execute('mcp_fs_read', {})
        ).rejects.toBe(error);
    });

    it('propagates tool discovery errors', async () => {
        const error = new Error('list failed');

        f.listTools.mockRejectedValueOnce(error);

        await expect(
            registerMcpTools(
                f.client, f.registry, 'fs', ['read']
            )
        ).rejects.toBe(error);

        expect(f.registry.getSchemas()).toEqual([]);
    });

    // ========================================
    // 取消机制（保留现有行为）
    // ========================================

    it('checks cancellation in the adapter before RPC', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        const controller = new AbortController();
        const reason = new Error('cancelled');

        controller.abort(reason);

        const tool = f.registry.get('mcp_fs_read');

        if (!tool) {
            throw new Error('missing registered tool');
        }

        await expect(
            tool.execute({}, { signal: controller.signal })
        ).rejects.toBe(reason);

        expect(f.callTool).not.toHaveBeenCalled();
    });

    it('checks cancellation after RPC completion and preserves reason', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        const controller = new AbortController();
        const reason = new Error('cancelled during RPC');

        f.callTool.mockImplementationOnce(async () => {
            controller.abort(reason);
            return { content };
        });

        await expect(
            f.registry.execute(
                'mcp_fs_read', {}, { signal: controller.signal }
            )
        ).rejects.toBe(reason);

        expect(f.callTool).toHaveBeenCalledTimes(1);
    });

    it('forwards the original AbortSignal to MCP SDK', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        const controller = new AbortController();

        await f.registry.execute(
            'mcp_fs_read', {}, { signal: controller.signal }
        );

        expect(f.callTool).toHaveBeenCalledExactlyOnceWith(
            { name: 'read', arguments: {} },
            { signal: controller.signal }
        );
    });

    it('preserves the original abort reason when SDK rejects', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        const controller = new AbortController();
        const reason = new Error('Tool execution timed out');

        f.callTool.mockImplementationOnce(async () => {
            controller.abort(reason);
            throw new DOMException('SDK aborted', 'AbortError');
        });

        await expect(
            f.registry.execute(
                'mcp_fs_read', {}, { signal: controller.signal }
            )
        ).rejects.toBe(reason);
    });

    it('preserves RPC errors when signal is not aborted', async () => {
        await registerMcpTools(
            f.client, f.registry, 'fs', ['read']
        );

        const controller = new AbortController();
        const error = new Error('RPC connection failed');

        f.callTool.mockRejectedValueOnce(error);

        await expect(
            f.registry.execute(
                'mcp_fs_read', {}, { signal: controller.signal }
            )
        ).rejects.toBe(error);

        expect(controller.signal.aborted).toBe(false);
    });
});
