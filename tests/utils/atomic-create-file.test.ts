import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { atomicCreateFile } from '../../src/utils/atomic-create-file.js';

vi.mock('node:fs/promises', async importOriginal => {
    const actual = await importOriginal<typeof import('node:fs/promises')>();
    return {
        ...actual,
        rm: vi.fn(actual.rm),
        writeFile: vi.fn(actual.writeFile),
    };
});

describe('atomicCreateFile', () => {
    let root = '';

    async function setup() {
        root = await mkdtemp(path.join(tmpdir(), 'atomic-create-file-'));
        return path.join(root, 'report.txt');
    }

    afterEach(async () => {
        vi.restoreAllMocks();
        if (root) await rm(root, { recursive: true, force: true });
        root = '';
    });

    it('publishes the complete file and removes its temporary directory', async () => {
        const target = await setup();
        await atomicCreateFile(target, 'hello 世界');
        await expect(readFile(target, 'utf8')).resolves.toBe('hello 世界');
        await expect(readdir(root)).resolves.toEqual(['report.txt']);
    });

    it('does not overwrite an existing target', async () => {
        const target = await setup();
        await writeFile(target, 'original');
        await expect(atomicCreateFile(target, 'replacement')).rejects.toMatchObject({ code: 'EEXIST' });
        await expect(readFile(target, 'utf8')).resolves.toBe('original');
        await expect(readdir(root)).resolves.toEqual(['report.txt']);
    });

    it('allows only one of two concurrent writers to publish the target', async () => {
        const target = await setup();
        const results = await Promise.allSettled([
            atomicCreateFile(target, 'writer A'),
            atomicCreateFile(target, 'writer B'),
        ]);
        expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
        const content = await readFile(target, 'utf8');
        expect(['writer A', 'writer B']).toContain(content);
        await expect(readdir(root)).resolves.toEqual(['report.txt']);
    });

    it('does not create a temporary directory when already cancelled', async () => {
        const target = await setup();
        const controller = new AbortController();
        const reason = new Error('cancel before start');
        controller.abort(reason);
        await expect(atomicCreateFile(target, 'content', { signal: controller.signal })).rejects.toBe(reason);
        await expect(readdir(root)).resolves.toEqual([]);
    });

    it('does not mask a successful commit when temporary cleanup fails', async () => {
        const target = await setup();
        const cleanupError = new Error('cleanup failed');
        vi.mocked(rm).mockRejectedValueOnce(cleanupError);
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        await expect(atomicCreateFile(target, 'committed')).resolves.toBeUndefined();
        await expect(readFile(target, 'utf8')).resolves.toBe('committed');
        expect(rm).toHaveBeenCalled();
        expect(consoleSpy).toHaveBeenCalledWith(cleanupError);
    });

    it('cleans the staged file when cancelled after writing but before publication', async () => {
        const target = await setup();
        const controller = new AbortController();
        const reason = new Error('cancel before publish');
        const originalWriteFile = vi.mocked(writeFile).getMockImplementation()!;
        vi.mocked(writeFile).mockImplementationOnce(async (...args) => {
            await originalWriteFile(...args);
            controller.abort(reason);
        });

        await expect(atomicCreateFile(target, 'staged content', { signal: controller.signal })).rejects.toBe(reason);
        await expect(readdir(root)).resolves.toEqual([]);
    });
});
