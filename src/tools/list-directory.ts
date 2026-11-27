import { resolveSafePath } from "../utils/safe-path";
import type { Tool } from "./types";
import { readdir } from 'node:fs/promises';

export const listDirectoryTool: Tool = {
    name: 'list_directory',

    schema: {
        type: 'function',
        function: {
            name: 'list_directory',
            description: 'List files and directories in a project directory.',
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
        // TODO 1: 校验 args
        if (typeof args !== 'object' || args === null || !('path' in args)) {
            throw new Error('Invalid arguments: expected an object with a "path" property');
        }
        if (typeof args.path !== 'string') {
            throw new Error('Invalid path argument');
        }

        const { path } = args;

        try {
            // TODO 3: 读取目录
            const safePath = await resolveSafePath(path);

            const entries = await readdir(safePath, {
                withFileTypes: true,
            });
            // TODO 4: 返回结构化数据
            return entries.map(entry => ({
                name: entry.name,
                type: entry.isDirectory()
                    ? 'directory'
                    : entry.isFile()
                        ? 'file'
                        : entry.isSymbolicLink()
                            ? 'symlink'
                            : 'other',
            }));
        } catch (error) {
            throw new Error(`Failed to list directory: ${error instanceof Error ? error.message : String(error)}`);
        }
    },
};