import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileSnapshotStore } from '../../src/core/snapshot-store.js';

const data = Buffer.from([0xff, 0, 0x81, 0x41]);
const id = createHash('sha256').update(data).digest('hex');

describe('FileSnapshotStore', () => {
    let base: string;
    let root: string;
    let shard: string;
    let file: string;
    let store: FileSnapshotStore;

    beforeEach(async () => {
        base = await realpath(await mkdtemp(join(tmpdir(), 'agent-snapshot-')));
        root = join(base, 'store');
        shard = join(root, id.slice(0, 2));
        file = join(shard, id.slice(2));
        store = await FileSnapshotStore.create(root);
    });

    afterEach(async () => {
        await rm(base, { recursive: true, force: true });
    });

    it.each(['', 'relative', '/bad\0name'])('rejects invalid root %j', async input => {
        await expect(FileSnapshotStore.create(input)).rejects.toThrow();
    });

    it('rejects a root symlink with a trailing slash', async () => {
        const alias = join(base, 'alias');
        await symlink(root, alias, 'dir');
        await expect(FileSnapshotStore.create(alias + '/')).rejects.toThrow();
    });

    it.each(['../outside', '0'.repeat(63), 'a'.repeat(65), 'G'.repeat(64)])('rejects invalid ID %j', async value => {
        await expect(store.has(value)).rejects.toThrow();
        await expect(store.load(value)).rejects.toThrow();
    });

    it('copies bytes before yielding and preserves the original binary content', async () => {
        const input = Buffer.from(data);
        const saving = store.save(input);
        input.fill(0);
        expect(await saving).toBe(id);
        expect(await store.load(id)).toEqual(data);
        expect(await store.has(id)).toBe(true);
    });

    it('publishes one complete object under concurrent identical saves', async () => {
        const ids = await Promise.all(Array.from({ length: 16 }, () => store.save(data)));
        expect(new Set(ids)).toEqual(new Set([id]));
        expect(await readdir(shard)).toEqual([id.slice(2)]);
        expect(await readFile(file)).toEqual(data);
    });

    it.skipIf(process.platform === 'win32')('creates private directories and file', async () => {
        await store.save(data);
        for (const dir of [root, shard]) expect((await stat(dir)).mode & 0o777).toBe(0o700);
        expect((await stat(file)).mode & 0o777).toBe(0o600);
    });

    it('returns false for missing shard or file without creating either', async () => {
        expect(await store.has(id)).toBe(false);
        expect(await readdir(root)).toEqual([]);
        await mkdir(shard);
        expect(await store.has(id)).toBe(false);
    });

    it('distinguishes existence from integrity and preserves corrupt data', async () => {
        await store.save(data);
        await writeFile(file, 'changed');
        expect(await store.has(id)).toBe(true);
        await expect(store.load(id)).rejects.toThrow();
        await expect(store.save(data)).rejects.toThrow();
        expect(await readFile(file, 'utf8')).toBe('changed');
    });

    it('does not recreate a missing root during save', async () => {
        await rm(root, { recursive: true });
        await expect(store.has(id)).rejects.toThrow();
        await expect(store.save(data)).rejects.toThrow();
        expect(await readdir(base)).toEqual([]);
    });

    it('does not create a shard through a redirected root', async () => {
        const outside = join(base, 'outside');
        await mkdir(outside);
        await rm(root, { recursive: true });
        await symlink(outside, root, 'dir');
        await expect(store.save(data)).rejects.toThrow();
        expect(await readdir(outside)).toEqual([]);
    });

    it.each(['has', 'load', 'save'] as const)('rejects a matching file symlink in %s', async method => {
        const outside = join(base, 'outside');
        await writeFile(outside, data);
        await mkdir(shard);
        await symlink(outside, file);
        const result = method === 'save' ? store.save(data) : store[method](id);
        await expect(result).rejects.toThrow();
    });

    it('rejects a shard symlink even if the file is missing', async () => {
        await symlink(base, shard, 'dir');
        await expect(store.has(id)).rejects.toThrow();
    });

    it('rejects a directory in the object slot', async () => {
        await mkdir(file, { recursive: true });
        await expect(store.has(id)).rejects.toThrow();
    });

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('propagates permission errors', async () => {
        await store.save(data);
        await chmod(shard, 0);
        try {
            await expect(store.has(id)).rejects.toMatchObject({ code: 'EACCES' });
        } finally {
            await chmod(shard, 0o700);
        }
    });
});
