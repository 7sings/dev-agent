import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@modelcontextprotocol/client';
import { registerMcpTools } from '../../src/mcp/adapter';
import { ToolRegistry } from '../../src/tools/registry';

const inputSchema = { type: 'object' as const, properties: { path: { type: 'string' } }, required: ['path'] };
const remote = { name: 'read', description: 'Read a file', inputSchema };
const content = [{ type: 'text', text: 'test result' }];

function fixture() {
    const listTools = vi.fn().mockResolvedValue({ tools: [remote] });
    const callTool = vi.fn().mockResolvedValue({ content });
    const client = { listTools, callTool } as unknown as Client;
    return { client, listTools, callTool, registry: new ToolRegistry() };
}

describe('registerMcpTools', () => {
    let f: ReturnType<typeof fixture>;
    beforeEach(() => { f = fixture(); });

    it('maps names and preserves the remote input schema', async () => {
        await registerMcpTools(f.client, f.registry, 'fs');
        expect(f.listTools).toHaveBeenCalledTimes(1);
        expect(f.registry.getSchemas()).toEqual([{
            type: 'function', function: {
                name: 'mcp_fs_read', description: 'Read a file', parameters: inputSchema,
            },
        }]);
    });
    it('uses the generated name when description is absent', async () => {
        f.listTools.mockResolvedValueOnce({ tools: [{ name: 'read', inputSchema }] });
        await registerMcpTools(f.client, f.registry, 'fs');
        expect(f.registry.get('mcp_fs_read')?.schema.function.description).toBe('mcp_fs_read');
    });
    it('registers multiple tools and isolates server namespaces', async () => {
        f.listTools.mockResolvedValue({ tools: [remote, { ...remote, name: 'list' }] });
        await registerMcpTools(f.client, f.registry, 'first');
        await registerMcpTools(f.client, f.registry, 'second');
        expect(f.registry.getSchemas()).toHaveLength(4);
        expect(f.registry.get('mcp_second_list')).toBeDefined();
    });
    it('accepts an empty remote catalog', async () => {
        f.listTools.mockResolvedValueOnce({ tools: [] });
        await registerMcpTools(f.client, f.registry, 'fs');
        expect(f.registry.getSchemas()).toEqual([]);
    });
    it('forwards original tool name and args and returns content', async () => {
        await registerMcpTools(f.client, f.registry, 'fs');
        const args = { path: 'a.ts', nested: { value: 1 } };
        await expect(f.registry.execute('mcp_fs_read', args)).resolves.toEqual(content);
        expect(f.callTool).toHaveBeenCalledExactlyOnceWith({ name: 'read', arguments: args });
    });
    it.each([null, undefined, [], 1, 'text', true])('rejects non-object args %j before RPC', async args => {
        await registerMcpTools(f.client, f.registry, 'fs');
        await expect(f.registry.execute('mcp_fs_read', args)).rejects.toThrow();
        expect(f.callTool).not.toHaveBeenCalled();
    });
    it('propagates remote isError with serialized content', async () => {
        f.callTool.mockResolvedValueOnce({ isError: true, content });
        await registerMcpTools(f.client, f.registry, 'fs');
        await expect(f.registry.execute('mcp_fs_read', {})).rejects.toThrow(JSON.stringify(content));
    });
    it('propagates RPC errors unchanged', async () => {
        const error = new Error('RPC failed');
        f.callTool.mockRejectedValueOnce(error);
        await registerMcpTools(f.client, f.registry, 'fs');
        await expect(f.registry.execute('mcp_fs_read', {})).rejects.toBe(error);
    });
    it('propagates tool discovery errors', async () => {
        const error = new Error('list failed');
        f.listTools.mockRejectedValueOnce(error);
        await expect(registerMcpTools(f.client, f.registry, 'fs')).rejects.toBe(error);
        expect(f.registry.getSchemas()).toEqual([]);
    });
    it('does not silently overwrite duplicate registrations', async () => {
        await registerMcpTools(f.client, f.registry, 'fs');
        await expect(registerMcpTools(f.client, f.registry, 'fs')).rejects.toThrow(/already registered/);
        expect(f.registry.getSchemas()).toHaveLength(1);
    });
    it('checks cancellation in the adapter before RPC', async () => {
        await registerMcpTools(f.client, f.registry, 'fs');
        const controller = new AbortController();
        const reason = new Error('cancelled');
        controller.abort(reason);
        const tool = f.registry.get('mcp_fs_read');
        if (!tool) throw new Error('missing registered tool');
        await expect(tool.execute({}, controller.signal)).rejects.toBe(reason);
        expect(f.callTool).not.toHaveBeenCalled();
    });
    it('checks cancellation after RPC completion and preserves reason', async () => {
        await registerMcpTools(f.client, f.registry, 'fs');
        const controller = new AbortController();
        const reason = new Error('cancelled during RPC');
        f.callTool.mockImplementationOnce(async () => {
            controller.abort(reason);
            return { content };
        });
        await expect(f.registry.execute('mcp_fs_read', {}, controller.signal)).rejects.toBe(reason);
        expect(f.callTool).toHaveBeenCalledTimes(1);
    });
});
