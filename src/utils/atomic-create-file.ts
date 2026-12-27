import {
    mkdtemp,
    writeFile,
    link,
    rm,
} from 'node:fs/promises';

import path from 'node:path';
/**
1. 检查取消信号。
2. 使用 mkdtemp 在目标文件所在目录下创建独立临时目录。
3. 在临时目录中通过 wx 写入临时文件。
4. 再次检查取消信号。
5. 使用 link 发布目标文件。
6. 在 finally 中清理临时目录。
7. 如果清理失败，记录警告，避免掩盖原始错误或已成功的提交结果。
 * @param targetPath 
 * @param content 
 * @param signal 
 */
export async function atomicCreateFile(
    targetPath: string,
    content: string | Buffer,
    signal?: AbortSignal,
    mode?: number,
): Promise<void> {
    signal?.throwIfAborted();
    const actualPath = path.resolve(targetPath);
    const parentDir = path.dirname(actualPath);
    const fileName = path.basename(actualPath);
    const tempDir = await mkdtemp(
        path.join(parentDir, '.create-file-')
    );
    const tempFilePath = path.join(tempDir, fileName);
    try {
        signal?.throwIfAborted();


        await writeFile(tempFilePath, content, { signal, flag: 'wx', mode })
        signal?.throwIfAborted();
        await link(tempFilePath, actualPath);


    } finally {
        try {
            await rm(tempDir, {
                recursive: true,
                force: true
            })
        } catch (error) {
            // 尽力清理，避免覆盖主操作的结果
            console.error(error);
        }
    }

}