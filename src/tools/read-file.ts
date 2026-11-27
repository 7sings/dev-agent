import { resolveSafePath } from "../utils/safe-path";
import type { Tool } from "./types";
import { relative, extname, basename } from 'node:path';

import { stat, readFile } from 'node:fs/promises';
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
export const readFileTool: Tool = {
    name: 'read_file',
    schema: {
        type: 'function',
        function: {
            name: 'read_file',
            description: 'Path relative to the project root. Must be inside src/, e.g. src/core/agent.ts.',
            parameters: {
                type: 'object',
                properties: {
                    path: {
                        type: 'string',
                        description: 'Relative path within the project',
                    },
                },
                required: ['path'],
                additionalProperties: false,
            },
        },
    },
    async execute(args: unknown): Promise<unknown> {
        // / 解析参数
        if (typeof args !== 'object' || args === null || !('path' in args)) {
            throw new Error('Invalid arguments: expected an object with a "path" property');
        }


        const { path } = args;

        if (typeof path !== 'string' || path.trim() === '') {
            throw new Error('Invalid path argument');
        }



        const safePath = await resolveSafePath(path);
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
        if (!stats.isFile()) {
            throw new Error(`Path is not a file: ${path}`);
        }
        // 大于64kb的文件不去读
        if (stats.size > MAX_FILE_SIZE) {
            throw new Error('The file is over 64kb, not allowed!');
        }


        try {
            const content = await readFile(safePath, 'utf-8');
            return {
                path: relative(process.cwd(), safePath),
                content,
            };

        } catch (error) {
            throw new Error(`Failed to read file: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}