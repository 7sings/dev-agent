import { lstat, mkdir, realpath } from "node:fs/promises";
import path from "node:path";

export function isPathInside(
    root: string,
    target: string
): boolean {
    const relative = path.relative(root, target);

    return relative !== '' &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative);
}

/**
 * 
 * @param string dirPath 规范化后的路径
 */
export async function assertSafeDirectory(
    dirPath: string,
): Promise<void> {
    // 使用 lstat 拒绝软链接、非目录对象
    const normalizedPath = path.resolve(dirPath);
    const info = await lstat(normalizedPath);
    if (info.isSymbolicLink()) {
        throw new Error(`root can not be a symbolic link!`);
    }
    if (!info.isDirectory()) {
        throw new Error(`root is not a directory!`);
    }
    const actualPath = await realpath(normalizedPath);
    // 使用 realpath 检查真实路径是否发生变化

    if (actualPath !== normalizedPath) {
        throw new Error(`the dir path has changed!`);
    }
}

/** 父目录须已校验。并发创建时也要检查实际存在的对象。 */
export async function ensureSafeDirectory(directory: string): Promise<void> {
    try {
        await mkdir(directory, { mode: 0o700 });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    await assertSafeDirectory(directory);
}
