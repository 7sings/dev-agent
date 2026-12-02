import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { connectMcp, mcpServerConfigSchema } from '../../src/mcp/client';

const mocks = vi.hoisted(() => ({
    connect: vi.fn(),
    close: vi.fn(),
}));
vi.mock('@modelcontextprotocol/client', () => ({
    Client: vi.fn(function () {
        return { connect: mocks.connect, close: mocks.close };
    }),
}));
vi.mock('@modelcontextprotocol/client/stdio', () => ({
    StdioClientTransport: vi.fn(function () {}),
}));

beforeEach(() => {
    vi.resetAllMocks();
    mocks.connect.mockResolvedValue(undefined);
    mocks.close.mockResolvedValue(undefined);
});

describe('mcpServerConfigSchema', () => {
    it('defaults args to an empty array', () => {
        expect(mcpServerConfigSchema.parse({ command: 'node' })).toEqual({
            command: 'node', args: [],
        });
    });
    it('preserves explicit args, env and cwd', () => {
        const config = { command: 'node', args: ['server.js'], env: { TEST: 'fake' }, cwd: '/test' };
        expect(mcpServerConfigSchema.parse(config)).toEqual(config);
    });
    it.each([
        {}, { command: '' }, { command: 1 }, { command: 'node', args: 'x' },
        { command: 'node', args: [1] }, { command: 'node', env: { X: 1 } },
        { command: 'node', cwd: 1 }, { command: 'node', extra: true },
    ])('rejects invalid config %j', config => {
        expect(() => mcpServerConfigSchema.parse(config)).toThrow();
    });
});

describe('connectMcp', () => {
    it('constructs the SDK client and transport and connects once', async () => {
        const config = { command: 'node', args: ['server.js'], env: { TEST: 'fake' }, cwd: '/test' };
        const client = await connectMcp(config);
        expect(Client).toHaveBeenCalledWith({ name: 'dev-agent', version: '1.0.0' });
        expect(StdioClientTransport).toHaveBeenCalledWith(config);
        expect(mocks.connect).toHaveBeenCalledExactlyOnceWith(
            vi.mocked(StdioClientTransport).mock.results[0]?.value
        );
        expect(client.connect).toBe(mocks.connect);
        expect(mocks.close).not.toHaveBeenCalled();
    });
    it('closes the client on connection failure and preserves the original error', async () => {
        const error = new Error('connect failed');
        mocks.connect.mockRejectedValueOnce(error);
        await expect(connectMcp({ command: 'node', args: [] })).rejects.toBe(error);
        expect(mocks.close).toHaveBeenCalledTimes(1);
    });
    it('preserves the connection error even when cleanup fails', async () => {
        const error = new Error('connect failed');
        mocks.connect.mockRejectedValueOnce(error);
        mocks.close.mockRejectedValueOnce(new Error('close failed'));
        await expect(connectMcp({ command: 'node', args: [] })).rejects.toBe(error);
        expect(mocks.close).toHaveBeenCalledTimes(1);
    });
});
