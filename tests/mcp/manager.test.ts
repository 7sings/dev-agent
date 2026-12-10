import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { McpManager } from '../../src/mcp/manager';
import { connectMcp } from '../../src/mcp/client';
import { registerMcpTools } from '../../src/mcp/adapter';
import { ToolRegistry } from '../../src/tools/registry';

vi.mock('../../src/mcp/client', async importOriginal => ({
    ...await importOriginal<typeof import('../../src/mcp/client')>(),
    connectMcp: vi.fn(),
}));
vi.mock('../../src/mcp/adapter', () => ({ registerMcpTools: vi.fn() }));

function fakeClient() {
    const close = vi.fn().mockResolvedValue(undefined);
    return { close, client: { close } as unknown as Client };
}

describe('McpManager', () => {
    let root: string;
    let configPath: string;
    let manager: McpManager;
    let registry: ToolRegistry;
    const connect = vi.mocked(connectMcp);
    const register = vi.mocked(registerMcpTools);

    beforeEach(async () => {
        vi.resetAllMocks();
        register.mockResolvedValue(undefined);
        connect.mockRejectedValue(new Error('unexpected connection'));
        root = await mkdtemp(join(tmpdir(), 'dev-agent-mcp-'));
        configPath = join(root, 'mcp.json');
        manager = new McpManager();
        registry = new ToolRegistry();
    });

    afterEach(async () => {
        try { await manager.close(); }
        finally { await rm(root, { recursive: true, force: true }); }
    });

    async function config(servers: unknown) {
        await writeFile(configPath, JSON.stringify({ mcpServers: servers }), 'utf8');
    }

    it('connects and registers servers sequentially with parsed config', async () => {
        const a = fakeClient();
        const b = fakeClient();
        const order: string[] = [];
        await config({ alpha: { command: 'node' }, beta: { command: 'other', args: ['server'], allowedTools: ['read', 'list'] } });
        connect.mockImplementationOnce(async () => { order.push('connect alpha'); return a.client; })
            .mockImplementationOnce(async () => { order.push('connect beta'); return b.client; });
        register.mockImplementation(async (_client, _registry, name) => { order.push('register ' + name); });
        await manager.initialize(configPath, registry);
        expect(order).toEqual(['connect alpha', 'register alpha', 'connect beta', 'register beta']);
        expect(connect).toHaveBeenNthCalledWith(1, { command: 'node', args: [], allowedTools: [] });
        expect(connect).toHaveBeenNthCalledWith(2, { command: 'other', args: ['server'], allowedTools: ['read', 'list'] });
        expect(register).toHaveBeenNthCalledWith(1, a.client, registry, 'alpha', []);
        expect(register).toHaveBeenNthCalledWith(2, b.client, registry, 'beta', ['read', 'list']);
        expect(a.close).not.toHaveBeenCalled();
        expect(b.close).not.toHaveBeenCalled();
    });

    it('handles an empty server map', async () => {
        await config({});
        await manager.initialize(configPath, registry);
        expect(connect).not.toHaveBeenCalled();
        expect(register).not.toHaveBeenCalled();
    });

    it.each([
        { mcpServers: { 'bad name': { command: 'node' } } },
        { mcpServers: { alpha: { command: '' } } },
        { mcpServers: { alpha: { command: 'node', extra: true } } },
        { mcpServers: { alpha: { command: 'node', allowedTools: ['read', 'read'] } } },
        { mcpServers: { alpha: { command: 'node', allowedTools: ['  '] } } },
        { mcpServers: { alpha: { command: 'node', allowedTools: 'read' } } },
        { mcpServers: [] },
        { mcpServers: {}, extra: true },
        {},
    ])('rejects invalid config before connecting %j', async value => {
        await writeFile(configPath, JSON.stringify(value), 'utf8');
        await expect(manager.initialize(configPath, registry)).rejects.toThrow();
        expect(connect).not.toHaveBeenCalled();
    });

    it('rejects invalid JSON without connecting', async () => {
        await writeFile(configPath, '{invalid', 'utf8');
        await expect(manager.initialize(configPath, registry)).rejects.toBeInstanceOf(SyntaxError);
        expect(connect).not.toHaveBeenCalled();
    });

    it('propagates missing configuration file', async () => {
        await expect(manager.initialize(configPath, registry)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(connect).not.toHaveBeenCalled();
    });

    it('closes earlier clients when a subsequent connection fails', async () => {
        const a = fakeClient();
        const error = new Error('second connection failed');
        await config({ alpha: { command: 'node' }, beta: { command: 'node' } });
        connect.mockResolvedValueOnce(a.client).mockRejectedValueOnce(error);
        await expect(manager.initialize(configPath, registry)).rejects.toBe(error);
        expect(a.close).toHaveBeenCalledTimes(1);
        expect(register).toHaveBeenCalledTimes(1);
        await manager.close();
        expect(a.close).toHaveBeenCalledTimes(1);
    });

    it('closes all connected clients when registration fails', async () => {
        const a = fakeClient();
        const b = fakeClient();
        const error = new Error('registration failed');
        await config({ alpha: { command: 'node' }, beta: { command: 'node' }, gamma: { command: 'node' } });
        connect.mockResolvedValueOnce(a.client).mockResolvedValueOnce(b.client);
        register.mockResolvedValueOnce(undefined).mockRejectedValueOnce(error);
        await expect(manager.initialize(configPath, registry)).rejects.toBe(error);
        expect(a.close).toHaveBeenCalledTimes(1);
        expect(b.close).toHaveBeenCalledTimes(1);
        expect(connect).toHaveBeenCalledTimes(2);
    });

    it('closes each client once and tolerates repeated close', async () => {
        const a = fakeClient();
        const b = fakeClient();
        await config({ alpha: { command: 'node' }, beta: { command: 'node' } });
        connect.mockResolvedValueOnce(a.client).mockResolvedValueOnce(b.client);
        await manager.initialize(configPath, registry);
        await manager.close();
        await manager.close();
        expect(a.close).toHaveBeenCalledTimes(1);
        expect(b.close).toHaveBeenCalledTimes(1);
    });

    it('attempts remaining closes when one close rejects', async () => {
        const a = fakeClient();
        const b = fakeClient();
        a.close.mockRejectedValueOnce(new Error('close failed'));
        await config({ alpha: { command: 'node' }, beta: { command: 'node' } });
        connect.mockResolvedValueOnce(a.client).mockResolvedValueOnce(b.client);
        await manager.initialize(configPath, registry);
        await expect(manager.close()).resolves.toBeUndefined();
        expect(a.close).toHaveBeenCalledTimes(1);
        expect(b.close).toHaveBeenCalledTimes(1);
    });
});
