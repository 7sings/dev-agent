import { basename, extname } from 'node:path';
import { isSensitiveFile, isWorkspaceAccessAllowed, READ_EXTENSIONS } from '../core/workspace-policy.js';

export { isSensitiveFile };

const INDEX_IGNORED_DIRECTORIES = new Set(['dist', 'build', 'coverage']);
const INDEX_EXTENSIONS = new Set([...READ_EXTENSIONS, 'mjs', 'cjs']);

export function shouldIgnoreDirectory(name: string): boolean {
    return name.startsWith('.')
        || INDEX_IGNORED_DIRECTORIES.has(name)
        || !isWorkspaceAccessAllowed(name, 'read');
}

export function isSupportedFile(filePath: string): boolean {
    return INDEX_EXTENSIONS.has(extname(filePath).slice(1).toLowerCase())
        && !isSensitiveFile(filePath)
        && !basename(filePath).startsWith('.');
}
