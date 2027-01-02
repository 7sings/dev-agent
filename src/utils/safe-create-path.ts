import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { assertWorkspaceAccess } from '../core/workspace-policy.js';

// 使用 / 分段，逐段限制字符和 UTF-8 字节数，拒绝绝对路径、隐藏路径和 ..。
const SAFE_SEGMENT = /^[A-Za-z0-9\p{Unified_Ideograph}][A-Za-z0-9\p{Unified_Ideograph}._-]{0,254}$/u;

export async function resolveSafeCreatePath(
    artifactRoot: string,
    fileName: string,
): Promise<string> {
    if (!artifactRoot || !path.isAbsolute(artifactRoot) || artifactRoot.includes('\0')) {
        throw new Error('artifactRoot must be a valid absolute path');
    }

    const root = path.resolve(artifactRoot);
    let info;
    try {
        info = await lstat(root);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            throw new Error('artifactRoot does not exist', { cause: error });
        }
        throw error;
    }
    if (info.isSymbolicLink()) throw new Error('artifactRoot must not be a symbolic link');
    if (!info.isDirectory()) throw new Error('artifactRoot must be a directory');

    const parts = typeof fileName === 'string' ? fileName.split('/') : [];
    if (!parts.length || parts.some(part => !SAFE_SEGMENT.test(part) || Buffer.byteLength(part, 'utf8') > 255)) {
        throw new Error('Invalid fileName');
    }
    const relative = parts.join(path.sep);
    assertWorkspaceAccess(relative, 'create');

    // 仅允许在已有目录创建文件，审批前不创建任何目录或文件。
    const realRoot = await realpath(root);
    const target = path.join(realRoot, relative);
    const parent = path.dirname(target);
    const realParent = await realpath(parent);
    if (parent !== realParent || !(await lstat(parent)).isDirectory()) {
        throw new Error('Target parent must be a directory without symbolic links');
    }
    return target;
}
