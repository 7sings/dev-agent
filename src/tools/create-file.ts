import { z } from "zod";
import { defineTool } from "./define-tool";
import type { Tool } from "./types";
import { resolveSafeCreatePath } from "../utils/safe-create-path";
import { atomicCreateFile } from "../utils/atomic-create-file.js";

export const createFileParamsSchema = z.strictObject({
    fileName: z.string()
        .describe('Name of the file to create, including its extension.'),
    content: z.string()
        .describe('Text content to write into the new file. Maximum size: 64 KiB in UTF-8.'),
});

export const MAX_CREATE_FILE_SIZE = 64 * 1024;

export function createFileTool(
    artifactRoot: string
): Tool {
    // 由你实现

    return defineTool({
        name: 'create_file',

        description:
            'Create a new file in the authorized artifacts directory with the specified name and content. Supports arbitrary text-based file formats. Existing files cannot be overwritten.',
        parameters: createFileParamsSchema,
        permission: 'ask',

        async execute(args, signal) {
            signal?.throwIfAborted();
            const { fileName, content } = args;
            if (Buffer.byteLength(content, 'utf8') > MAX_CREATE_FILE_SIZE) {
                throw new RangeError('Content must not exceed 64 KiB in UTF-8.');
            }
            const filePath = await resolveSafeCreatePath(artifactRoot, fileName);
            signal?.throwIfAborted();

            await atomicCreateFile(filePath, content, signal);


            return {
                fileName,
                bytesWritten: Buffer.byteLength(content, 'utf8')
            }


        },
    });
}