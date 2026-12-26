import { assertWorkspaceAccess } from '../core/workspace-policy.js';
import path from 'node:path';
import { lstat, realpath } from 'node:fs/promises';

// 允许常见文本文件名；路径分隔符和隐藏文件名不在允许范围内
const SAFE_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_FILENAME_LENGTH = 255;

export async function resolveSafeCreatePath(
    artifactRoot: string,
    fileName: string,
): Promise<string> {
    // 1. 校验可信配置 artifactRoot：必须为非空绝对路径
    if (!artifactRoot || !path.isAbsolute(artifactRoot) || artifactRoot.includes('\0')) {
        throw new Error(`artifactRoot must be a valid absolute path: "${artifactRoot}"`);
    }

    // 去除末尾斜杠（如 "/path/to/link/" -> "/path/to/link"），
    // 防止 POSIX 下 lstat 因末尾斜杠而自动穿透符号链接
    const normalizedRoot = path.resolve(artifactRoot);

    // 2. 使用 lstat 检查根目录是否存在，拒绝符号链接和非目录对象
    let rootStat;
    try {
        rootStat = await lstat(normalizedRoot);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            throw new Error(`artifactRoot does not exist: "${normalizedRoot}"`);
        }
        throw err;
    }

    if (rootStat.isSymbolicLink()) {
        throw new Error(`artifactRoot must not be a symbolic link: "${normalizedRoot}"`);
    }
    if (!rootStat.isDirectory()) {
        throw new Error(`artifactRoot must be a directory: "${normalizedRoot}"`);
    }

    // 3. 解析根目录的规范真实路径（处理祖先目录包含软链接的情况，如 macOS /var -> /private/var）
    const realRoot = await realpath(normalizedRoot);

    // 4. 严格校验不可信输入 fileName
    if (
        typeof fileName !== 'string' ||
        fileName.length === 0 ||
        fileName.length > MAX_FILENAME_LENGTH ||
        !SAFE_FILENAME_RE.test(fileName)
    ) {
        throw new Error(`Invalid fileName: "${fileName}"`);
    }

    assertWorkspaceAccess(fileName, 'create');

    // 5. 拼接目标路径，并做纵深防御边界校验（不触碰/不创建目标文件）
    const targetPath = path.join(realRoot, fileName);
    if (path.dirname(targetPath) !== realRoot) {
        throw new Error(`Resolved path escapes artifactRoot: "${targetPath}"`);
    }

    return targetPath;
}