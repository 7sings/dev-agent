export type WorkspaceOperation = 'read' | 'create';

import path, { basename, extname } from 'node:path';

const BLOCKED_DIRECTORIES = new Set([
    '.git',
    'node_modules',
]);

const BLOCKED_FILES = new Set([
    '.npmrc',
    '.netrc',
    '.git-credentials',
    'credentials.json',
    'secrets.json',
]);

const CREATE_BLOCKED_FILES = new Set([
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
    'eslint.config.js',
]);

export function isWorkspaceAccessAllowed(
    relativePath: string,
    operation: WorkspaceOperation,
): boolean {
    // 统一的权限判断逻辑
    // 1. 拆分路径并统一小写
    const segments = relativePath.split(path.sep).map(item => item.toLowerCase());
    const fileName = segments.at(-1) ?? '';
    // 2. 检查禁止访问的目录
    if (segments.some(segment => BLOCKED_DIRECTORIES.has(segment))) {
        return false;
    }
    // 3. 检查禁止访问的文件
    if (BLOCKED_FILES.has(fileName)) {
        return false;
    }
    // 4. 检查 .env、.env.*、.pem、.key 等敏感文件
    if (
        fileName === '.env' ||
        fileName.startsWith('.env.') ||
        fileName.endsWith('.pem') ||
        fileName.endsWith('.key')
    ) {
        return false;
    }

    // 5. 检查仅禁止创建的文件
    if (operation === 'create' && CREATE_BLOCKED_FILES.has(fileName)) {
        return false;
    }

    return true;
}

export function assertWorkspaceAccess(
    relativePath: string,
    operation: WorkspaceOperation,
): void {
    if (!isWorkspaceAccessAllowed(relativePath, operation)) {
        throw new Error(
            `Workspace access denied: ${relativePath}`
        );
    }
}