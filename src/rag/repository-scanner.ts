import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import {
    shouldIgnoreDirectory,
    isSupportedFile,
} from './file-filter.js';

import { isPathInside } from '../utils/path-utils.js';
import { isPositiveInteger } from '../utils/reliability.js';

export interface ScannedFile {
    absolutePath: string;
    relativePath: string;
}

export interface ScanOptions {
    maxFiles?: number;
}

export async function scanRepository(
    root: string,
    options: ScanOptions = {},
    signal?: AbortSignal,
): Promise<ScannedFile[]> {
    // TODO
    signal?.throwIfAborted();
    const { maxFiles = 1000 } = options;

    if (!isPositiveInteger(maxFiles)) {
        throw new Error(`Invalid max num of files: ${maxFiles}`);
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
    const result: ScannedFile[] = [];

    await walk(realRoot);
    signal?.throwIfAborted();

    async function walk(directory: string): Promise<void> {
        signal?.throwIfAborted();

        const entries = await readdir(directory, {
            withFileTypes: true
        });
        signal?.throwIfAborted();
        for (const entry of entries) {
            signal?.throwIfAborted();
            if (!entry.isDirectory() && !entry.isFile()) {
                continue;
            }

            if (entry.isDirectory() && shouldIgnoreDirectory(entry.name)) {
                continue;
            }

            if (entry.isFile() && !isSupportedFile(entry.name)) {
                continue;
            }
            const entryPath = path.resolve(directory, entry.name);
            const realEntryPath = await realpath(entryPath);
            signal?.throwIfAborted();
            if (!isPathInside(realRoot, realEntryPath)) {
                throw new Error('Path is outside repository root');

            }
            if (entry.isDirectory()) {
                await walk(realEntryPath);
                signal?.throwIfAborted();
            } else {

                result.push({
                    absolutePath: realEntryPath,
                    relativePath: path.relative(realRoot, realEntryPath)
                        .split(path.sep)
                        .join('/')
                });
                if (result.length > maxFiles) {
                    throw new Error('Repository exceeds maxFiles');
                }
            }


        }
    }

    result.sort((a, b) => {
        if (a.relativePath < b.relativePath) return -1;
        if (a.relativePath > b.relativePath) return 1;
        return 0;
    });
    return result;
}