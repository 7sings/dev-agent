import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createFileTool } from '../../src/tools/create-file.js';

describe('create_file tool', () => {
    let root = '';
    let artifacts = '';

    async function setup() {
        root = await mkdtemp(path.join(tmpdir(), 'create-file-tool-'));
        artifacts = path.join(root, 'artifacts');
        await mkdir(artifacts);
        return createFileTool(artifacts);
    }

    afterEach(async () => {
        if (root) await rm(root, { recursive: true, force: true });
        root = '';
        artifacts = '';
    });

    it('creates a text file with an arbitrary safe extension', async () => {
        const tool = await setup();
        const result = await tool.execute({ fileName: 'notes.txt', content: 'hello 世界' });
        expect(result).toEqual({ fileName: 'notes.txt', bytesWritten: Buffer.byteLength('hello 世界', 'utf8') });
        await expect(readFile(path.join(artifacts, 'notes.txt'), 'utf8')).resolves.toBe('hello 世界');
    });

    it('accepts exactly 64 KiB of UTF-8 content', async () => {
        const tool = await setup();
        const content = 'a'.repeat(64 * 1024);
        await expect(tool.execute({ fileName: 'limit.txt', content })).resolves.toMatchObject({
            fileName: 'limit.txt',
            bytesWritten: 64 * 1024,
        });
    });

    it('rejects content larger than 64 KiB before creating a file', async () => {
        const tool = await setup();
        const content = 'a'.repeat(64 * 1024 + 1);
        await expect(tool.execute({ fileName: 'too-large.txt', content })).rejects.toThrow();
        await expect(readFile(path.join(artifacts, 'too-large.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('does not overwrite an existing file', async () => {
        const tool = await setup();
        const target = path.join(artifacts, 'existing.txt');
        await writeFile(target, 'original');
        await expect(tool.execute({ fileName: 'existing.txt', content: 'replacement' }))
            .rejects.toMatchObject({ code: 'EEXIST' });
        await expect(readFile(target, 'utf8')).resolves.toBe('original');
    });

    it.each(['../escape.txt', 'subdir/file.txt', '/tmp/escape.txt', '.env'])(
        'rejects an unsafe filename: %s',
        async fileName => {
            const tool = await setup();
            await expect(tool.execute({ fileName, content: 'x' })).rejects.toThrow();
        },
    );

    it('rejects unknown input properties because the schema is strict', async () => {
        const tool = await setup();
        await expect(tool.execute({ fileName: 'valid.txt', content: 'x', overwrite: true })).rejects.toThrow();
    });

    it('does not start when the operation is already cancelled', async () => {
        const tool = await setup();
        const controller = new AbortController();
        const reason = new Error('cancelled');
        controller.abort(reason);
        await expect(tool.execute({ fileName: 'cancelled.txt', content: 'x' }, { signal: controller.signal })).rejects.toBe(reason);
        await expect(readFile(path.join(artifacts, 'cancelled.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    });
});
