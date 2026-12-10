import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { McpManager } from '../../src/mcp/manager';
import { connectMcp } from '../../src/mcp/client';
import { registerMcpTools } from '../../src/mcp/adapter';
import { ToolRegistry } from '../../src/tools/registry';
import type { Tool } from '../../src/tools/types';

vi.mock('../../src/mcp/client', async importOriginal => ({
    ...await importOriginal<typeof import('../../src/mcp/client')>(),
    connectMcp: vi.fn(),
}));
vi.mock('../../src/mcp/adapter', () => ({ registerMcpTools: vi.fn() }));

function fakeClient() {
    const close = vi.fn().mockResolvedValue(undefined);
    return { close, client: { close } as unknown as Client };
}

function createTool(name: string): Tool {
    return {
        name,
        schema: {
            type: 'function',
            function: {
                name,
                description: `Test tool ${name}`,
                parameters: { type: 'object', properties: {} },
            },
        },
        async execute() { return name; },
    };
}

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>(r => { resolve = r; });
    return { promise, resolve };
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
        const stagingRegistry = register.mock.calls[0]?.[1];
        expect(stagingRegistry).toBeInstanceOf(ToolRegistry);
        expect(stagingRegistry).not.toBe(registry);
        expect(register).toHaveBeenNthCalledWith(1, a.client, stagingRegistry, 'alpha', []);
        expect(register).toHaveBeenNthCalledWith(2, b.client, stagingRegistry, 'beta', ['read', 'list']);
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

    // Cross-server atomic registration
    it('commits all tools only after every server succeeds', async () => {
        const a = fakeClient();
        const b = fakeClient();
        const builtin = createTool('builtin');
        const toolA = createTool('mcp_alpha_read');
        const toolB = createTool('mcp_beta_read');
        registry.register(builtin);
        await config({
            alpha: { command: 'node', allowedTools: ['read'] },
            beta: { command: 'node', allowedTools: ['read'] },
        });
        connect.mockResolvedValueOnce(a.client).mockResolvedValueOnce(b.client);
        register.mockImplementation(async (_, staging, name) => {
            expect(staging).not.toBe(registry);
            expect(registry.getTools()).toEqual([builtin]);
            staging.register(name === 'alpha' ? toolA : toolB);
        });
        await manager.initialize(configPath, registry);
        expect(registry.getTools()).toEqual([builtin, toolA, toolB]);
        expect(registry.get(toolA.name)).toBe(toolA);
        expect(registry.get(toolB.name)).toBe(toolB);
    });

    it('does not commit staged tools when a later connection fails', async () => {
        const a = fakeClient();
        const builtin = createTool('builtin');
        const error = new Error('connection failed');
        registry.register(builtin);
        await config({
            alpha: { command: 'node', allowedTools: ['read'] },
            beta: { command: 'node', allowedTools: ['read'] },
        });
        connect.mockResolvedValueOnce(a.client).mockRejectedValueOnce(error);
        register.mockImplementationOnce(async (_, staging) => {
            staging.register(createTool('mcp_alpha_read'));
        });
        await expect(manager.initialize(configPath, registry)).rejects.toBe(error);
        expect(registry.getTools()).toEqual([builtin]);
        expect(a.close).toHaveBeenCalledTimes(1);
    });

    it('does not commit staged tools when a later registration fails', async () => {
        const a = fakeClient();
        const b = fakeClient();
        const builtin = createTool('builtin');
        const error = new Error('registration failed');
        registry.register(builtin);
        await config({
            alpha: { command: 'node', allowedTools: ['read'] },
            beta: { command: 'node', allowedTools: ['read'] },
        });
        connect.mockResolvedValueOnce(a.client).mockResolvedValueOnce(b.client);
        register.mockImplementationOnce(async (_, staging) => {
            staging.register(createTool('mcp_alpha_read'));
        }).mockRejectedValueOnce(error);
        await expect(manager.initialize(configPath, registry)).rejects.toBe(error);
        expect(registry.getTools()).toEqual([builtin]);
        expect(a.close).toHaveBeenCalledTimes(1);
        expect(b.close).toHaveBeenCalledTimes(1);
    });

    it('rolls back when servers produce conflicting tool names', async () => {
        const a = fakeClient();
        const b = fakeClient();
        await config({
            a: { command: 'node', allowedTools: ['b_read'] },
            a_b: { command: 'node', allowedTools: ['read'] },
        });
        connect.mockResolvedValueOnce(a.client).mockResolvedValueOnce(b.client);
        register.mockImplementation(async (_, staging) => {
            staging.register(createTool('mcp_a_b_read'));
        });
        await expect(manager.initialize(configPath, registry)).rejects.toThrow(/mcp_a_b_read/);
        expect(registry.getTools()).toEqual([]);
        expect(a.close).toHaveBeenCalledTimes(1);
        expect(b.close).toHaveBeenCalledTimes(1);
    });

    it('rolls back when the final commit conflicts with an existing tool', async () => {
        const a = fakeClient();
        const existing = createTool('mcp_alpha_read');
        registry.register(existing);
        await config({ alpha: { command: 'node', allowedTools: ['list', 'read'] } });
        connect.mockResolvedValueOnce(a.client);
        register.mockImplementationOnce(async (_, staging) => {
            staging.registerBatch([
                createTool('mcp_alpha_list'),
                createTool('mcp_alpha_read'),
            ]);
        });
        await expect(manager.initialize(configPath, registry)).rejects.toThrow(/mcp_alpha_read/);
        expect(registry.getTools()).toEqual([existing]);
        expect(registry.get(existing.name)).toBe(existing);
        expect(a.close).toHaveBeenCalledTimes(1);
    });

    // Initialization lifecycle
    it('rejects repeated initialization while ready', async () => {
        const a = fakeClient();
        await config({ alpha: { command: 'node' } });
        connect.mockResolvedValueOnce(a.client);
        await manager.initialize(configPath, registry);
        await expect(manager.initialize(configPath, registry)).rejects.toThrow(/ready/);
        expect(connect).toHaveBeenCalledTimes(1);
        expect(a.close).not.toHaveBeenCalled();
    });

    it('rejects concurrent initialization', async () => {
        const a = fakeClient();
        const gate = deferred();
        await config({ alpha: { command: 'node' } });
        connect.mockImplementationOnce(async () => {
            await gate.promise;
            return a.client;
        });
        const initializing = manager.initialize(configPath, registry);
        try {
            await expect(manager.initialize(configPath, registry)).rejects.toThrow(/initializing/);
        } finally {
            gate.resolve();
            await initializing;
        }
        expect(connect).toHaveBeenCalledTimes(1);
    });

    it('rejects close while initialization is in progress', async () => {
        const a = fakeClient();
        const gate = deferred();
        await config({ alpha: { command: 'node' } });
        connect.mockImplementationOnce(async () => {
            await gate.promise;
            return a.client;
        });
        const initializing = manager.initialize(configPath, registry);
        try {
            await expect(manager.close()).rejects.toThrow(/initializing/);
        } finally {
            gate.resolve();
            await initializing;
        }
        expect(a.close).not.toHaveBeenCalled();
    });

    it('returns to idle after initialization fails', async () => {
        const a = fakeClient();
        await expect(manager.initialize(configPath, registry)).rejects.toMatchObject({ code: 'ENOENT' });
        await config({ alpha: { command: 'node' } });
        connect.mockResolvedValueOnce(a.client);
        await expect(manager.initialize(configPath, registry)).resolves.toBeUndefined();
        expect(connect).toHaveBeenCalledTimes(1);
    });

    // Shutdown and ownership
    it('unregisters owned tools before closing clients', async () => {
        const a = fakeClient();
        const builtin = createTool('builtin');
        const owned = createTool('mcp_alpha_read');
        registry.register(builtin);
        await config({ alpha: { command: 'node', allowedTools: ['read'] } });
        connect.mockResolvedValueOnce(a.client);
        register.mockImplementationOnce(async (_, staging) => {
            staging.register(owned);
        });
        await manager.initialize(configPath, registry);
        expect(registry.get(owned.name)).toBe(owned);
        let toolAtClose: Tool | undefined;
        a.close.mockImplementationOnce(async () => {
            toolAtClose = registry.get(owned.name);
        });
        await manager.close();
        // Assert outside close(): allSettled deliberately absorbs client errors.
        expect(toolAtClose).toBeUndefined();
        expect(registry.getTools()).toEqual([builtin]);
        expect(a.close).toHaveBeenCalledTimes(1);
    });

    it('does not unregister a replacement owned by another module', async () => {
        const a = fakeClient();
        const original = createTool('mcp_alpha_read');
        const replacement = createTool('mcp_alpha_read');
        await config({ alpha: { command: 'node', allowedTools: ['read'] } });
        connect.mockResolvedValueOnce(a.client);
        register.mockImplementationOnce(async (_, staging) => {
            staging.register(original);
        });
        await manager.initialize(configPath, registry);
        registry.unregister(original.name);
        registry.register(replacement);
        await manager.close();
        expect(registry.get(replacement.name)).toBe(replacement);
        expect(a.close).toHaveBeenCalledTimes(1);
    });

    it('waits for the same cleanup operation during concurrent close', async () => {
        const a = fakeClient();
        const gate = deferred();
        const closeStarted = deferred();
        await config({ alpha: { command: 'node' } });
        connect.mockResolvedValueOnce(a.client);
        a.close.mockImplementationOnce(async () => {
            closeStarted.resolve();
            await gate.promise;
        });
        await manager.initialize(configPath, registry);
        let firstFinished = false;
        let secondFinished = false;
        const first = manager.close().then(() => { firstFinished = true; });
        const second = manager.close().then(() => { secondFinished = true; });
        try {
            await closeStarted.promise;
            // Flush microtasks so an erroneously early close resolution is observable.
            await new Promise<void>(resolve => setImmediate(resolve));
            expect(firstFinished).toBe(false);
            expect(secondFinished).toBe(false);
            expect(a.close).toHaveBeenCalledTimes(1);
        } finally {
            gate.resolve();
            await Promise.all([first, second]);
        }
        expect(firstFinished).toBe(true);
        expect(secondFinished).toBe(true);
        expect(a.close).toHaveBeenCalledTimes(1);
    });

    it('rejects initialization while closing', async () => {
        const a = fakeClient();
        const gate = deferred();
        await config({ alpha: { command: 'node' } });
        connect.mockResolvedValueOnce(a.client);
        a.close.mockImplementationOnce(async () => { await gate.promise; });
        await manager.initialize(configPath, registry);
        const closing = manager.close();
        try {
            await expect(manager.initialize(configPath, registry)).rejects.toThrow(/closing/);
        } finally {
            gate.resolve();
            await closing;
        }
        expect(connect).toHaveBeenCalledTimes(1);
    });

    it('supports reinitialization after closing', async () => {
        const a = fakeClient();
        const b = fakeClient();
        const firstTool = createTool('mcp_alpha_read');
        const secondTool = createTool('mcp_alpha_read');
        await config({ alpha: { command: 'node', allowedTools: ['read'] } });
        connect.mockResolvedValueOnce(a.client).mockResolvedValueOnce(b.client);
        register.mockImplementationOnce(async (_, staging) => {
            staging.register(firstTool);
        }).mockImplementationOnce(async (_, staging) => {
            staging.register(secondTool);
        });
        await manager.initialize(configPath, registry);
        expect(registry.get(firstTool.name)).toBe(firstTool);
        await manager.close();
        expect(registry.get(firstTool.name)).toBeUndefined();
        await manager.initialize(configPath, registry);
        expect(registry.get(secondTool.name)).toBe(secondTool);
        expect(a.close).toHaveBeenCalledTimes(1);
        expect(b.close).not.toHaveBeenCalled();
        await manager.close();
        expect(b.close).toHaveBeenCalledTimes(1);
        expect(registry.getTools()).toEqual([]);
    });
});
