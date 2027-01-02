import type { Workspace } from '../core/workspace.js';
import { isWorkspaceAccessAllowed } from '../core/workspace-policy.js';
import { z } from 'zod';

import { resolveSourcePath } from "./source-path.js";
import { defineTool } from "./define-tool";
import { readdir } from 'node:fs/promises';

export function createListDirectoryTool(workspace?: Workspace) {
    return defineTool({
        name: 'list_directory',
        description: workspace
            ? 'List a workspace-relative directory. Use . for the root.'
            : 'List files and directories in a project directory.',
        parameters: z.strictObject({
            path: z.string().regex(/\S/).describe('Relative path within the project')
        }),
        permission: 'allow',
    readOnly: true,
        async execute(args, { signal } = {}) {

            const { path } = args;
            signal?.throwIfAborted();
            try {
                    const safePath = await resolveSourcePath(path, workspace);
                signal?.throwIfAborted();

                const entries = await readdir(safePath, {
                    withFileTypes: true,
                });
                signal?.throwIfAborted();

                    const visible = entries.filter(entry => isWorkspaceAccessAllowed(entry.name, 'read'));
            return visible.map(entry => ({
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
                throw new Error(`Failed to list directory: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
            }
        },
    });
}

export const listDirectoryTool = createListDirectoryTool();
