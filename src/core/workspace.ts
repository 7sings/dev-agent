import { lstat, realpath } from "fs/promises";
import path from 'node:path';

export interface Workspace {
    /** 经过 realpath 规范化的工作区绝对路径 */
    readonly root: string;
}

export type FileAccessMode =
    | 'read'
    | 'create'
    | 'write';

export async function createWorkspace(
    root: string,
): Promise<Workspace> {
    // 1. 检查 root 是否为空、是否包含 NUL 字符
    if (!/\S+/.test(root) || root.includes('\0')) {
        throw new Error(`Invalid root path: ${root}`);
    }
    // 2. 将相对路径转换为绝对路径
    const absolutePath = path.resolve(root);
    // 3. 使用 lstat 检查根目录
    const info = await lstat(absolutePath);
    // 4. 拒绝符号链接
    if (info.isSymbolicLink()) {
        throw new Error(`Workspace root must not be a symbolic link: "${absolutePath}"`);
    }
    // 5. 确认是目录
    if (!info.isDirectory()) {
        throw new Error(`Workspace root must be a directory: "${absolutePath}"`);
    }

    // 6. 使用 realpath 规范化
    const realRoot = await realpath(absolutePath);

    // 7. 返回 Workspace
    return Object.freeze({
        root: realRoot
    })
}