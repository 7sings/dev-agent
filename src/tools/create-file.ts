import { join } from 'node:path';
import type { Workspace } from '../core/workspace.js';
import { z } from 'zod';
import { defineTool } from './define-tool.js';
import type { Tool } from './types.js';
import { resolveSafeCreatePath } from '../utils/safe-create-path.js';
import { atomicCreateFile } from '../utils/atomic-create-file.js';

export const createFileParamsSchema = z.strictObject({
    fileName: z.string().describe('Relative file path using /, e.g. src/utils/add.ts. Use an existing parent directory. Each segment starts with an ASCII letter, digit or Han character and may also contain . _ - (max 255 UTF-8 bytes).'),
    content: z.string().describe('Text content to write into the new file. Maximum size: 64 KiB in UTF-8.'),
});

export const MAX_CREATE_FILE_SIZE = 64 * 1024;

// 仅供宿主核对工具闭包绑定的写入目录，不加入给模型的参数。
const boundRoot = Symbol('create_file root');

export function hasCreateFileRoot(tool: Tool, root: string): boolean {
    return boundRoot in tool && tool[boundRoot] === root;
}

export function createFileTool(target: string | Workspace): Tool {
    const artifactRoot = typeof target === 'string' ? target : target.root;
    const tool = defineTool({
        name: 'create_file',
        description: 'Create a new UTF-8 file in an existing directory under the authorized root. Never overwrites files.',
        parameters: createFileParamsSchema,
        permission: 'ask',
        async execute({ fileName, content }, { signal } = {}) {
            signal?.throwIfAborted();
            const bytesWritten = Buffer.byteLength(content, 'utf8');
            if (bytesWritten > MAX_CREATE_FILE_SIZE) {
                throw new RangeError('Content must not exceed 64 KiB in UTF-8.');
            }
            const filePath = await resolveSafeCreatePath(artifactRoot, fileName);
            signal?.throwIfAborted();
            if (typeof target !== 'string' && filePath !== join(artifactRoot, fileName)) {
                throw new Error('Workspace root has changed');
            }
            await atomicCreateFile(filePath, content, { signal });
            return { fileName, bytesWritten };
        },
    });
    return Object.assign(tool, { [boundRoot]: artifactRoot });
}
