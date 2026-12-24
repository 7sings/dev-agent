import { stat, readFile } from 'node:fs/promises';
import { relative, extname, basename } from 'node:path';

import { z } from "zod";

import { resolveSafePath } from "../utils/safe-path";

import { defineTool } from "./define-tool";
import { sliceLineRange } from '../utils/line-range.js';

const MAX_FILE_SIZE = 64 * 1024;
const ALLOWED_EXTENSIONS = new Set([
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.json',
    '.md',
]);


const SENSITIVE_NAMES = new Set([
    'credentials.json',
    'secrets.json',
    'service-account.json',
]);

export const readFileTool = defineTool({
    name: 'read_file',
    description: 'Read a line range from a UTF-8 file within the project src directory. ' +
        'Prefer reading relevant lines instead of the entire file. ' +
        'Use search results to locate the target lines before reading.',
    parameters: z.strictObject({
        path: z.string().regex(/\S/).describe('Relative path within the project'),
        startLine: z.int().min(1).default(1)
            .describe('1-based starting line number'),

        limit: z.int().min(1).max(500).default(200)
            .describe('Maximum number of lines to read'),
    }),
    permission: 'allow',

    async execute(args, signal) {

        const { path, startLine, limit } = args;
        const safePath = await resolveSafePath(path);
        signal?.throwIfAborted();
        const fileName = basename(safePath).toLowerCase();

        if (
            fileName === '.env' ||
            fileName.startsWith('.env.') ||
            SENSITIVE_NAMES.has(fileName)
        ) {
            throw new Error('Access to sensitive files is not allowed');
        }
        const extension = extname(safePath).toLowerCase();

        if (!ALLOWED_EXTENSIONS.has(extension)) {
            throw new Error(`Unsupported file type: ${extension}`);
        }


        const stats = await stat(safePath);
        signal?.throwIfAborted();
        if (!stats.isFile()) {
            throw new Error(`Path is not a file: ${path}`);
        }
        // 大于64kb的文件不去读
        if (stats.size > MAX_FILE_SIZE) {
            throw new Error('The file is over 64kb, not allowed!');
        }


        try {
            const content = await readFile(safePath, { encoding: 'utf-8', signal: signal });
            signal?.throwIfAborted();
            const result = sliceLineRange(content, startLine, limit)
            return {
                ...result,
                path: relative(process.cwd(), safePath),
            };

        } catch (error) {
            signal?.throwIfAborted();
            throw new Error(`Failed to read file: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
});