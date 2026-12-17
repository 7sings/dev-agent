import { createHash } from 'node:crypto';

import { lstat, realpath, stat, readFile, } from 'node:fs/promises';
import path, { dirname } from 'node:path';

import type { CodeDocument } from './types.js';
import type { ScannedFile } from './repository-scanner.js';

import { isPathInside } from '../utils/path-utils.js';
import { isPositiveInteger } from '../utils/reliability.js';
import {
    isSupportedFile,
    shouldIgnoreDirectory,
} from './file-filter.js';

export function decodeText(
    buffer: Uint8Array,
): string {
    // TODO 1: 检查 NUL 字节
    // TODO 2: 严格 UTF-8 解码
    if (buffer.includes(0)) {
        throw new Error(`The Buffer has NUL byte!`);
    }
    if (buffer.byteLength === 0) {
        return '';
    }

    const decoder = new TextDecoder('utf-8', {
        fatal: true,
    });
    const content = decoder.decode(buffer);
    return content;
}

export function computeContentHash(
    buffer: Uint8Array,
): string {
    // TODO: 计算 SHA-256

    const contentHash = createHash('sha256')
        .update(buffer)
        .digest('hex');
    return contentHash;
}

export interface LoadOptions {
    maxFileSize?: number;
    maxTotalBytes?: number;
}

const MAX_FILE_SIZE = 64 * 1024;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
export async function loadDocuments(
    root: string,
    files: readonly ScannedFile[],
    options: LoadOptions = {},
    signal?: AbortSignal,
): Promise<CodeDocument[]> {
    // TODO
    signal?.throwIfAborted();
    const { maxFileSize = MAX_FILE_SIZE, maxTotalBytes = MAX_TOTAL_BYTES } = options;

    if (!isPositiveInteger(maxFileSize)) {
        throw new Error(`Invalid max file size: ${maxFileSize}`);
    }

    if (!isPositiveInteger(maxTotalBytes)) {
        throw new Error(`Invalid max total bytes: ${maxTotalBytes}`);
    }

    if (typeof root !== 'string' || root.trim().length === 0) {
        throw new Error('Repository root cannot be empty');
    }

    // 转换为绝对路径
    const absoluteRoot = path.resolve(root);

    // 获取真实路径
    const realRoot = await realpath(absoluteRoot);
    signal?.throwIfAborted();

    // 确认是目录
    const stats = await stat(realRoot);
    signal?.throwIfAborted();

    if (!stats.isDirectory()) {
        throw new Error('Repository root must be a directory');
    }

    const addedDoc = new Set<string>();

    let totalSize = 0;
    const result: CodeDocument[] = [];
    for (const file of files) {
        signal?.throwIfAborted();

        const { absolutePath, relativePath } = file;

        if (!path.isAbsolute(absolutePath)) {
            throw new Error(`The file's absolute path is invalid: ${absolutePath}!`);
        }
        if (path.join(realRoot, relativePath) !== absolutePath) {
            throw new Error(`The file's absolute path does not match its relative path!`);
        }
        if (!isPathInside(realRoot, absolutePath)) {
            throw new Error(`The file's path is out of range!`);
        }
        const info = await lstat(absolutePath);
        signal?.throwIfAborted();

        if (info.isSymbolicLink()) {
            throw new Error('Symbolic links are not allowed');
        }

        if (!info.isFile()) {
            throw new Error('Not a regular file');
        }


        const filePath = await realpath(absolutePath);
        signal?.throwIfAborted();

        if (!isPathInside(realRoot, filePath)) {
            throw new Error('Path is outside repository root');
        }

        if (filePath !== path.resolve(absolutePath)) {
            throw new Error('Unexpected resolved file path');
        }
        const actualRelativePath = path.relative(realRoot, filePath)
            .split(path.sep)
            .join('/');
        if (actualRelativePath !== relativePath) {
            throw new Error('Invalid relative path');
        }

        const docId = actualRelativePath;
        if (addedDoc.has(docId)) {
            throw new Error(`The docId: ${docId} has already be added!`);
        }
        const parentDirectories = actualRelativePath
            .split('/')
            .slice(0, -1);
        if (!isSupportedFile(filePath) || parentDirectories.some(shouldIgnoreDirectory)) {
            throw new Error(`Invalid file or directory!`);
        }

        if (info.size > maxFileSize) {
            throw new Error(`Sing file max size: ${maxFileSize} is exceed!`);
        }

        if (totalSize + info.size > maxTotalBytes) {
            throw new Error(`Total size: ${maxTotalBytes} is exceed!`);
        }


        const buffer = await readFile(filePath, { signal })
        signal?.throwIfAborted();
        if (buffer.byteLength > maxFileSize) {
            throw new Error(`Max single file size is exceed!`);
        }
        if (totalSize + buffer.byteLength > maxTotalBytes) {
            throw new Error(`Max total byte size is exceed!`);
        }
        const content = decodeText(buffer);
        const contentHash = computeContentHash(buffer);

        result.push({
            content,
            contentHash,
            id: docId,
            sizeBytes: buffer.byteLength
        });
        addedDoc.add(docId);
        totalSize += buffer.byteLength;


    }

    return result;


}