import path from 'node:path';

export type WorkspaceOperation = 'read' | 'create';

const BLOCKED_DIRECTORIES = new Set(['.git', 'node_modules']);
const BLOCKED_FILES = new Set([
    '.npmrc',
    '.netrc',
    '.git-credentials',
    'credentials.json',
    'secrets.json',
    'service-account.json',
    '.env',
    'dev-agent.jsonc',
]);
const BLOCKED_PREFIXES = ['.env.'];
const BLOCKED_SUFFIXES = ['.pem', '.key'];

const CREATE_BLOCKED_FILES = new Set([
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
    'eslint.config.js',
]);

// 读取和代码搜索共享文本类型。目录可见性与新建文件不受此白名单限制。
export const READ_EXTENSIONS = Object.freeze(['ts', 'tsx', 'js', 'jsx', 'json', 'md']);

export function isReadableTextFile(filePath: string): boolean {
    return READ_EXTENSIONS.includes(path.extname(filePath).slice(1).toLowerCase());
}

export function isSensitiveFile(filePath: string): boolean {
    const name = path.basename(filePath).toLowerCase();
    return BLOCKED_FILES.has(name)
        || BLOCKED_PREFIXES.some(prefix => name.startsWith(prefix))
        || BLOCKED_SUFFIXES.some(suffix => name.endsWith(suffix));
}

// 由同一组规则生成搜索排除项，避免向工具暴露可修改的 Set。
export function workspaceExclusionGlobs(): string[] {
    return [
        ...BLOCKED_DIRECTORIES,
        ...BLOCKED_FILES,
        ...BLOCKED_PREFIXES.map(prefix => prefix + '*'),
        ...BLOCKED_SUFFIXES.map(suffix => '*' + suffix),
    ];
}

export function isWorkspaceAccessAllowed(
    relativePath: string,
    operation: WorkspaceOperation,
): boolean {
    const segments = path.normalize(relativePath).split(path.sep);
    if (segments.some(segment => BLOCKED_DIRECTORIES.has(segment.toLowerCase()))) {
        return false;
    }
    if (isSensitiveFile(relativePath)) return false;
    return operation !== 'create' || !CREATE_BLOCKED_FILES.has(path.basename(relativePath).toLowerCase());
}

export function assertWorkspaceAccess(
    relativePath: string,
    operation: WorkspaceOperation,
): void {
    if (!isWorkspaceAccessAllowed(relativePath, operation)) {
        throw new Error(isSensitiveFile(relativePath)
            ? 'Access to sensitive files is not allowed'
            : 'Workspace access denied');
    }
}
