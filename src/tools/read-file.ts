import type { Workspace } from '../core/workspace.js';
import { stat, readFile } from 'node:fs/promises';
import { relative, extname } from 'node:path';
import { isReadableTextFile } from '../core/workspace-policy.js';

import { z } from "zod";

import { resolveSourcePath } from "./source-path.js";

import { defineTool } from "./define-tool";
import { sliceLineRange } from '../utils/line-range.js';

export const MAX_READ_FILE_SIZE = 2 * 1024 * 1024;
export function createReadFileTool(workspace?: Workspace) {
    return defineTool({
        name: 'read_file',
        description: (workspace
            ? 'Read UTF-8 text within the workspace using a relative file path. '
            : 'Read a line range from a UTF-8 file within the project src directory. ') +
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
        readOnly: true,

        async execute(args, { signal } = {}) {

            const { path, startLine, limit } = args;
            const safePath = await resolveSourcePath(path, workspace);
            signal?.throwIfAborted();
            if (!isReadableTextFile(safePath)) {
                throw new Error(`Unsupported file type: ${extname(safePath).toLowerCase()}`);
            }

            const stats = await stat(safePath);
            signal?.throwIfAborted();
            if (!stats.isFile()) {
                throw new Error(`Path is not a file: ${path}`);
            }
            // 大于 2MB 的文件不去读
            if (stats.size > MAX_READ_FILE_SIZE) {
                throw new Error('The file is over 2MB, not allowed!');
            }


            try {
                const content = await readFile(safePath, { encoding: 'utf-8', signal: signal });
                signal?.throwIfAborted();
                const result = sliceLineRange(content, startLine, limit)
                return {
                    ...result,
                    path: relative(workspace?.root ?? process.cwd(), safePath),
                };

            } catch (error) {
                signal?.throwIfAborted();
                throw new Error(`Failed to read file: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
            }
        }
    });
}

export const readFileTool = createReadFileTool();
