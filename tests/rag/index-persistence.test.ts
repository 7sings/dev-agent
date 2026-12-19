import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import {
    mkdtemp,
    readFile,
    readdir,
    rename,
    rm,
    writeFile,
} from 'node:fs/promises';

import os from 'node:os';
import path from 'node:path';

import { loadIndexSnapshot, saveIndexSnapshot } from '../../src/rag/index-persistence.js';

import {
    INDEX_SNAPSHOT_VERSION,
    type IndexSnapshot,
} from '../../src/rag/index-snapshot.js';

vi.mock('node:fs/promises', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('node:fs/promises')>();

    return {
        ...actual,
        rename: vi.fn(actual.rename),
        writeFile: vi.fn(actual.writeFile),
    };
});

describe('saveIndexSnapshot', () => {
    let directory: string;
    let filePath: string;

    function createSnapshot(hash = 'hash-v1'): IndexSnapshot {
        return {
            version: INDEX_SNAPSHOT_VERSION,
            repositoryRoot: directory,
            createdAt: '2026-12-19T00:00:00.000Z',
            fingerprint: {
                embeddingModelId: 'bge-m3:v1',
                chunkOptions: {
                    chunkSize: 500,
                    overlap: 50,
                },
            },
            manifest: [
                {
                    id: 'a.ts',
                    contentHash: hash,
                },
            ],
            chunks: [],
        };
    }

    beforeEach(async () => {
        vi.clearAllMocks();

        directory = await mkdtemp(
            path.join(os.tmpdir(), 'index-test-'),
        );

        filePath = path.join(directory, 'index.json');
    });

    afterEach(async () => {
        await rm(directory, {
            recursive: true,
            force: true,
        });
    });

    it('首次保存及后续覆盖均写入完整快照', async () => {
        const first = createSnapshot('hash-v1');
        const second = createSnapshot('hash-v2');

        await saveIndexSnapshot(filePath, first);

        expect(
            JSON.parse(await readFile(filePath, 'utf-8')),
        ).toEqual(first);

        await saveIndexSnapshot(filePath, second);

        expect(
            JSON.parse(await readFile(filePath, 'utf-8')),
        ).toEqual(second);

        expect(await readdir(directory)).toEqual([
            'index.json',
        ]);
    });

    it('rename 失败时保留旧快照并清理临时目录', async () => {
        const first = createSnapshot('hash-v1');
        const second = createSnapshot('hash-v2');

        await saveIndexSnapshot(filePath, first);

        vi.mocked(rename).mockRejectedValueOnce(
            new Error('Rename failed'),
        );

        await expect(
            saveIndexSnapshot(filePath, second),
        ).rejects.toThrow('Rename failed');

        expect(
            JSON.parse(await readFile(filePath, 'utf-8')),
        ).toEqual(first);

        expect(await readdir(directory)).toEqual([
            'index.json',
        ]);
    });

    it('调用前已取消时不修改旧快照', async () => {
        const first = createSnapshot('hash-v1');

        await saveIndexSnapshot(filePath, first);

        const controller = new AbortController();
        controller.abort();

        await expect(
            saveIndexSnapshot(
                filePath,
                createSnapshot('hash-v2'),
                controller.signal,
            ),
        ).rejects.toMatchObject({
            name: 'AbortError',
        });

        expect(
            JSON.parse(await readFile(filePath, 'utf-8')),
        ).toEqual(first);

        expect(await readdir(directory)).toEqual([
            'index.json',
        ]);
    });

    it('临时文件写入成功但提交前取消时保留旧快照', async () => {
        const first = createSnapshot('hash-v1');

        await saveIndexSnapshot(filePath, first);

        const controller = new AbortController();

        const actualFs =
            await vi.importActual<typeof import('node:fs/promises')>(
                'node:fs/promises',
            );

        vi.mocked(writeFile).mockImplementationOnce(
            async (file, data, options) => {
                await actualFs.writeFile(file, data, options);

                controller.abort();
            },
        );

        await expect(
            saveIndexSnapshot(
                filePath,
                createSnapshot('hash-v2'),
                controller.signal,
            ),
        ).rejects.toMatchObject({
            name: 'AbortError',
        });

        expect(
            JSON.parse(await readFile(filePath, 'utf-8')),
        ).toEqual(first);

        expect(await readdir(directory)).toEqual([
            'index.json',
        ]);
    });
    it('读取合法快照并恢复全部数据', async () => {
        const snapshot = createSnapshot();

        snapshot.chunks.push({
            chunk: {
                id: 'a.ts:0',
                documentId: 'a.ts',
                content: 'const a = 1;',
                index: 0,
                start: 0,
                end: 12,
                startLine: 1,
                endLine: 1,
            },
            embedding: [0.6, 0.8],
        });

        await saveIndexSnapshot(filePath, snapshot);

        const loaded = await loadIndexSnapshot(filePath);

        expect(loaded).toEqual(snapshot);
    });

    it('拒绝损坏的 JSON 文件', async () => {
        await writeFile(filePath, '{"version":');

        await expect(
            loadIndexSnapshot(filePath),
        ).rejects.toThrow(SyntaxError);
    });

    it('拒绝不兼容的版本和无效的数据结构', async () => {
        const snapshot = createSnapshot();

        await writeFile(
            filePath,
            JSON.stringify({
                ...snapshot,
                version: INDEX_SNAPSHOT_VERSION + 1,
            }),
        );

        await expect(
            loadIndexSnapshot(filePath),
        ).rejects.toThrow();

        await writeFile(
            filePath,
            JSON.stringify({
                ...snapshot,
                chunks: null,
            }),
        );

        await expect(
            loadIndexSnapshot(filePath),
        ).rejects.toThrow();
    });

    it('调用前已取消时拒绝读取', async () => {
        await saveIndexSnapshot(filePath, createSnapshot());

        const controller = new AbortController();
        controller.abort();

        await expect(
            loadIndexSnapshot(filePath, controller.signal),
        ).rejects.toMatchObject({
            name: 'AbortError',
        });
    });
});