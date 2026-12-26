import { assertWorkspaceAccess } from '../core/workspace-policy.js';
import path from 'node:path';
import { realpath } from 'node:fs/promises';

function isPathInside(
    root: string,
    target: string
): boolean {
    const relative = path.relative(root, target);


    // 判断 relative 是否指向 root 外部
    return !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) && relative !== '..';
}

export async function resolveSafePath(
    inputPath: string
): Promise<string> {
    const projectRoot = process.cwd();

    const allowedRoot = path.resolve(
        projectRoot,
        'src'
    );

    if (inputPath.trim().length === 0) {
        throw new Error('Path cannot be empty');
    }

    // 拒绝绝对路径
    if (path.isAbsolute(inputPath)) {
        throw new Error('Absolute paths are not allowed');
    }

    // 将 inputPath 转换为绝对路径
    const target = path.resolve(projectRoot, inputPath);

    // 使用 isPathInside 进行第一次校验
    if (!isPathInside(allowedRoot, target)) {
        throw new Error('Target path is outside the allowed root');
    }

    assertWorkspaceAccess(path.relative(projectRoot, target), 'read');

    // 获取 allowedRoot 和 target 的真实路径
    const resolvedAllowedRoot = await realpath(allowedRoot);
    const resolvedTarget = await realpath(target);

    // 使用 isPathInside 进行第二次校验
    if (!isPathInside(resolvedAllowedRoot, resolvedTarget)) {
        throw new Error('Target path is outside the allowed root');
    }

    assertWorkspaceAccess(path.relative(resolvedAllowedRoot, resolvedTarget), 'read');
    return resolvedTarget;
}