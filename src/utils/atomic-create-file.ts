import { link, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface AtomicCreateFileOptions {
    readonly signal?: AbortSignal;
    readonly mode?: number;
}

/** 在目标目录内暂存内容，再通过硬链接发布，避免覆盖已有文件。 */
export async function atomicCreateFile(
    targetPath: string,
    content: string | Buffer,
    { signal, mode }: AtomicCreateFileOptions = {},
): Promise<void> {
    signal?.throwIfAborted();
    const actualPath = path.resolve(targetPath);
    const tempDir = await mkdtemp(path.join(path.dirname(actualPath), '.create-file-'));
    const tempFilePath = path.join(tempDir, path.basename(actualPath));

    try {
        signal?.throwIfAborted();
        await writeFile(tempFilePath, content, { signal, flag: 'wx', mode });
        signal?.throwIfAborted();
        await link(tempFilePath, actualPath);
    } finally {
        try {
            await rm(tempDir, { recursive: true, force: true });
        } catch (error) {
            // 清理失败不能掩盖原始错误或已成功的提交。
            console.error(error);
        }
    }
}
