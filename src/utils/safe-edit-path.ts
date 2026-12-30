import path, { dirname, isAbsolute } from "node:path";
import type { Workspace } from "../core/workspace";
import { assertWorkspaceAccess, isReadableTextFile } from "../core/workspace-policy";
import { assertSafeDirectory, isPathInside } from "./path-utils";

// isPathInside()
// assertWorkspaceAccess()
// isReadableTextFile()
// assertSafeDirectory()

export async function resolveSafeEditPath(
    workspace: Workspace,
    fileName: string,
): Promise<string> {
    // 1. 拒绝空路径、绝对路径、NUL 字符
    if (!/\S+/.test(fileName) || fileName.includes('\0') || isAbsolute(fileName)) {
        throw new Error(`Invalid file name: ${fileName}`);
    }
    // 2. 计算目标绝对路径
    const absolutePath = path.join(workspace.root, fileName);
    // 3. 使用 isPathInside 检查工作区边界
    if (!isPathInside(workspace.root, absolutePath)) {
        throw new Error('Invalid file path!');
    }
    // 4. 检查工作区编辑权限

    assertWorkspaceAccess(
        path.relative(workspace.root, absolutePath),
        'read',
    );

    // 5. 检查文件扩展名
    if (!isReadableTextFile(absolutePath)) {
        throw new Error('The file is not editable!');
    }
    // 6. 使用 assertSafeDirectory 复核根目录和父目录
    await assertSafeDirectory(workspace.root);
    await assertSafeDirectory(dirname(absolutePath));
    // 7. 返回保留原始文件名的绝对路径
    return absolutePath;
}