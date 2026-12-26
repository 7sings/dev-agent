import { isWorkspaceAccessAllowed } from '../core/workspace-policy.js';
import { z } from 'zod';

import { resolveSourcePath } from "./source-path.js";
import { defineTool } from "./define-tool";
import { readdir } from 'node:fs/promises';

export const listDirectoryTool = defineTool({
    name: 'list_directory',
    description: 'List files and directories in a project directory.',
    parameters: z.strictObject({
        path: z.string().regex(/\S/).describe('Relative path within the project')
    }),
    permission: 'allow',
    async execute(args, signal) {

        const { path } = args;
        signal?.throwIfAborted();
        try {
            // 读取目录
            const safePath = await resolveSourcePath(path);
            signal?.throwIfAborted();

            const entries = await readdir(safePath, {
                withFileTypes: true,
            });
            signal?.throwIfAborted();

            // 返回结构化数据
            return entries.filter(entry => isWorkspaceAccessAllowed(entry.name, 'read')).map(entry => ({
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
            signal?.throwIfAborted();
            throw new Error(`Failed to list directory: ${error instanceof Error ? error.message : String(error)}`);
        }
    },
});