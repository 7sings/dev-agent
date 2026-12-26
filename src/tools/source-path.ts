import path from 'node:path';
import { resolveSafePath } from '../utils/safe-path.js';

// 兼容现有工具的项目相对路径。显式注入 Workspace 前，只开放 src。
export async function resolveSourcePath(inputPath: string): Promise<string> {
    const root = path.resolve(process.cwd(), 'src');
    if (!inputPath.trim() || path.isAbsolute(inputPath)) {
        return resolveSafePath({ root }, inputPath);
    }
    const relative = path.relative(root, path.resolve(inputPath));
    return resolveSafePath({ root }, relative || '.');
}
