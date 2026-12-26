import type { Workspace } from '../core/workspace.js';
import path from 'node:path';
import { resolveSafePath } from '../utils/safe-path.js';

// 未指定工作区时，保留旧工具的 src 访问边界。
export async function resolveSourcePath(inputPath: string, workspace?: Workspace): Promise<string> {
    if (workspace) return resolveSafePath(workspace, inputPath);
    const root = path.resolve(process.cwd(), 'src');
    if (!inputPath.trim() || path.isAbsolute(inputPath)) {
        return resolveSafePath({ root }, inputPath);
    }
    const relative = path.relative(root, path.resolve(inputPath));
    return resolveSafePath({ root }, relative || '.');
}
