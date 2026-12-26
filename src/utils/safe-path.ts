import { realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Workspace } from '../core/workspace.js';
import { assertWorkspaceAccess } from '../core/workspace-policy.js';

export function isPathInside(root: string, target: string): boolean {
    const relative = path.relative(root, target);
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function assertReadable(root: string, target: string): void {
    if (!isPathInside(root, target)) {
        throw new Error('Target path is outside the allowed root');
    }
    assertWorkspaceAccess(path.relative(root, target), 'read');
}

export async function resolveSafePath(
    workspace: Workspace,
    inputPath: string,
): Promise<string> {
    const { root } = workspace;
    if (!path.isAbsolute(root)) {
        throw new Error('Workspace root must be absolute');
    }
    if (!inputPath.trim()) {
        throw new Error('Path cannot be empty');
    }
    if (inputPath.includes('\0')) {
        throw new Error('Path cannot contain NUL');
    }
    if (path.isAbsolute(inputPath)) {
        throw new Error('Absolute paths are not allowed');
    }

    const target = path.resolve(root, inputPath);
    assertReadable(root, target);

    // 根目录被重定向时拒绝访问，不能把新的链接目标当成授权目录。
    if (await realpath(root) !== root) {
        throw new Error('Workspace root has changed');
    }

    const resolvedTarget = await realpath(target);
    assertReadable(root, resolvedTarget);
    return resolvedTarget;
}
