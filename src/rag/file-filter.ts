import { extname, basename } from 'node:path';

const DEFAULT_IGNORED_DIRECTORIES = new Set([
    'node_modules',
    '.git',
    'dist',
    'build',
    'coverage',
    '.next',
    '.cache',
]);

const DEFAULT_ALLOWED_EXTENSIONS = new Set([
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.json',
    '.md',
]);

const SENSITIVE_FILE_NAMES = new Set([
    'credentials.json',
    'secrets.json',
    'service-account.json',
]);

export function shouldIgnoreDirectory(
    name: string,
): boolean {
    // TODO

    return DEFAULT_IGNORED_DIRECTORIES.has(name) || name.startsWith('.');
}

export function isSensitiveFile(
    filePath: string,
): boolean {
    // TODO
    const baseName = basename(filePath).toLowerCase();
    return SENSITIVE_FILE_NAMES.has(baseName) || baseName === '.env' || baseName.startsWith('.env.');
}

export function isSupportedFile(
    filePath: string,
): boolean {
    // TODO
    const extName = extname(filePath).toLowerCase();
    return DEFAULT_ALLOWED_EXTENSIONS.has(extName) && !isSensitiveFile(filePath) && !basename(filePath).startsWith('.');
}