import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import type { z } from 'zod';

const mocks = vi.hoisted(() => ({
    registerTool: vi.fn<(
        name: string,
        options: { description: string; inputSchema: z.ZodType },
        handler: (args: { section: 'basic' | 'dependencies' | 'scripts' }) => Promise<unknown>
    ) => void>(),
}));

vi.mock('@modelcontextprotocol/server', () => ({
    McpServer: vi.fn(function () {
        return { registerTool: mocks.registerTool };
    }),
}));
vi.mock('@modelcontextprotocol/server/stdio', () => ({
    serveStdio: vi.fn(async (factory: () => unknown) => { factory(); }),
}));
vi.mock('node:fs/promises', () => ({ readFile: vi.fn() }));

// Importing the entry point registers the tool against the mocked server.
// No real stdio transport or subprocess is started.
import '../../src/mcp/project-server';

// Capture registration at module evaluation, before Vitest can reset mock history.
const registrations = [...mocks.registerTool.mock.calls];
const registration = registrations[0];
if (!registration) throw new Error('project tool was not registered');
const [name, options, handler] = registration;
const read = vi.mocked(readFile);

beforeEach(() => {
    read.mockReset();
    read.mockRejectedValue(new Error('unexpected package.json read'));
});

function pkg(value: unknown) {
    read.mockResolvedValueOnce(JSON.stringify(value));
}

function expected(value: unknown) {
    return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

describe('project-info MCP server', () => {
    it('registers the project info tool and its supported sections', () => {
        expect(registrations).toHaveLength(1);
        expect(name).toBe('get_project_info');
        for (const section of ['basic', 'dependencies', 'scripts']) {
            expect(options.inputSchema.safeParse({ section }).success).toBe(true);
        }
        expect(options.inputSchema.safeParse({ section: 'unknown' }).success).toBe(false);
        expect(options.inputSchema.safeParse({}).success).toBe(false);
    });

    it('returns basic package metadata from the working directory', async () => {
        pkg({ name: 'demo', version: '1.0.0', type: 'module', private: true });
        await expect(handler({ section: 'basic' })).resolves.toEqual(
            expected({ name: 'demo', version: '1.0.0', type: 'module' })
        );
        expect(read).toHaveBeenCalledExactlyOnceWith(resolve('package.json'), 'utf8');
    });

    it('returns runtime and development dependencies', async () => {
        const dependencies = { zod: '4.0.0' };
        const devDependencies = { vitest: '5.0.0' };
        pkg({ dependencies, devDependencies });
        await expect(handler({ section: 'dependencies' })).resolves.toEqual(
            expected({ dependencies, devDependencies })
        );
    });

    it('defaults missing dependency maps to empty objects', async () => {
        pkg({});
        await expect(handler({ section: 'dependencies' })).resolves.toEqual(
            expected({ dependencies: {}, devDependencies: {} })
        );
    });

    it('returns npm scripts', async () => {
        pkg({ scripts: { test: 'vitest run' } });
        await expect(handler({ section: 'scripts' })).resolves.toEqual(expected({ test: 'vitest run' }));
    });

    it('defaults missing scripts to an empty object', async () => {
        pkg({});
        await expect(handler({ section: 'scripts' })).resolves.toEqual(expected({}));
    });

    it('propagates read failures', async () => {
        const error = new Error('read failed');
        read.mockRejectedValueOnce(error);
        await expect(handler({ section: 'basic' })).rejects.toBe(error);
    });

    it('rejects malformed package JSON', async () => {
        read.mockResolvedValueOnce('{bad json');
        await expect(handler({ section: 'basic' })).rejects.toBeInstanceOf(SyntaxError);
    });
});
