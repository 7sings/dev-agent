import {
    mkdtemp,
    open,
    rename,
    rm,
} from 'node:fs/promises';
import path, { dirname } from 'node:path';

export interface AtomicReplaceFileOptions {
    readonly mode: number;
    readonly signal?: AbortSignal;
    readonly beforeCommit: () => Promise<void>;
}

export async function atomicReplaceFile(
    targetPath: string,
    content: string | Buffer,
    options: AtomicReplaceFileOptions,
): Promise<void> {
    // 1. 检查取消信号
    const { signal, beforeCommit, mode } = options;
    signal?.throwIfAborted();
    // 2. 在目标文件所在目录创建独立临时目录
    const absolutePath = path.resolve(targetPath);
    const dir = dirname(absolutePath);
    const temp = await mkdtemp(path.join(dir, 'replace-file-'));
    const tempFile = path.join(temp, 'file-to-replace.tmp');
    try {
        signal?.throwIfAborted();
        // 3. 使用 open + wx 创建临时文件

        const handle = await open(tempFile, 'wx', 0o600);
        try {
            signal?.throwIfAborted();

            // 4. 写入内容
            await handle.writeFile(content, { signal, encoding: 'utf-8' });
            signal?.throwIfAborted();
            // 5. 使用 handle.chmod 恢复文件权限
            await handle.chmod(mode);
            signal?.throwIfAborted();
            // 6. 使用 handle.sync 刷新文件
            await handle.sync();
            signal?.throwIfAborted();
        } finally {
            // 7. 关闭文件句柄

            await handle.close();
        }
        // 8. 执行 beforeCommit
        signal?.throwIfAborted();

        await beforeCommit();
        // 9. 最后一次检查取消信号

        signal?.throwIfAborted();
        // 10. 使用 rename 原子替换目标文件
        await rename(tempFile, absolutePath);

    } finally {



        // 11. 清理临时目录
        try {
            await rm(temp, { recursive: true, force: true });
        } catch (error) {
            // 清理失败不能掩盖原始错误或已成功的提交。
            console.error(error);
        }

    }
}