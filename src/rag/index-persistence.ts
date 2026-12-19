import { INDEX_SNAPSHOT_VERSION, type IndexSnapshot } from './index-snapshot.js';
import {
    mkdtemp,
    writeFile,
    rename,
    rm,
    readFile,
} from 'node:fs/promises';

import path from 'node:path';
import { z } from 'zod';

import { ChunkOptionsSchema } from './types.js';


export async function saveIndexSnapshot(
    filePath: string,
    snapshot: IndexSnapshot,
    signal?: AbortSignal,
): Promise<void> {
    signal?.throwIfAborted();
    const actualPath = path.resolve(filePath);
    const parentDir = path.dirname(actualPath);

    const serializedSnapshot = JSON.stringify(snapshot);

    const tempDir = await mkdtemp(path.join(parentDir, '.index-'))
    // TODO
    try {
        signal?.throwIfAborted();

        const tempFilePath = path.join(tempDir, 'snapshot.json');
        await writeFile(tempFilePath, serializedSnapshot, { signal })
        signal?.throwIfAborted();
        await rename(tempFilePath, actualPath);
    } finally {
        try {
            await rm(tempDir, {
                recursive: true,
                force: true,
            });
        } catch {
            // 尽力清理，避免覆盖主操作的结果
        }
    }





}



export const IndexSnapshotSchema = z.object({
    version: z.literal(INDEX_SNAPSHOT_VERSION),

    repositoryRoot: z.string().min(1),

    createdAt: z.string().datetime(),

    fingerprint: z.object({
        embeddingModelId: z.string().min(1),
        chunkOptions: ChunkOptionsSchema,
    }),

    manifest: z.array(
        z.object({
            id: z.string().min(1),
            contentHash: z.string(),
        }),
    ),

    chunks: z.array(
        z.object({
            chunk: z.object({
                id: z.string().min(1),
                documentId: z.string().min(1),
                content: z.string(),
                index: z.number().int().nonnegative(),
                start: z.number().int().nonnegative(),
                end: z.number().int().nonnegative(),
                startLine: z.number().int().positive(),
                endLine: z.number().int().positive(),
            }),

            embedding: z.array(
                z.number().finite(),
            ).nonempty(),
        }),
    ),
}) satisfies z.ZodType<IndexSnapshot>;


/** 1. 检查取消状态。
2. 使用 readFile() 读取 JSON 文件。
3. 检查取消状态。
4. 解析 JSON。
5. 使用 Schema 校验并返回结果。 */
export async function loadIndexSnapshot(
    filePath: string,
    signal?: AbortSignal,
): Promise<IndexSnapshot> {
    // TODO
    signal?.throwIfAborted();
    const raw = await readFile(path.resolve(filePath), {
        encoding: 'utf-8',
        signal,
    });
    signal?.throwIfAborted();

    const result: unknown = JSON.parse(raw);

    return IndexSnapshotSchema.parse(result);
}