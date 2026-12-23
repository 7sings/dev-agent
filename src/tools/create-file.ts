import { z } from "zod";
import { defineTool } from "./define-tool";
import type { Tool } from "./types";
import { resolveSafeCreatePath } from "../utils/safe-create-path";
import { atomicCreateFile } from "../utils/atomic-create-file.js";

export function createFileTool(
    artifactRoot: string
): Tool {
    // 由你实现

    return defineTool({
        name: 'create_file',

        description:
            'Create a new Markdown file in the authorized artifacts directory. Existing files cannot be overwritten.',

        parameters: z.strictObject({
            fileName: z.string()
                .regex(/\S/)
                .refine(value => !value.includes('\0')).describe('The name of file to create'),
            content: z.string().refine(content => Buffer.byteLength(content, 'utf8') <= 64 * 1024)
        }),

        async execute(args, signal) {
            signal?.throwIfAborted();
            const { fileName, content } = args;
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