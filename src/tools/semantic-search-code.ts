import { z } from 'zod';

import { defineTool } from './define-tool.js';

import type { Tool } from './types.js';

import type {
    CodeChunk,
    EmbeddingProvider,
    VectorStore,
} from '../rag/types.js';

import {
    retrieveChunks,
} from '../rag/retriever.js';
import path from 'node:path';

const MAX_CONTENT_LENGTH = 1200;

export function createSemanticSearchCodeTool(
    embeddingProvider: EmbeddingProvider,
    vectorStore: VectorStore<CodeChunk>,
): Tool {
    return defineTool({
        name: 'semantic_search_code',

        description: 'Search source code by semantic meaning using natural language. ' +
            'Use when you do not know exact function names or keywords. ' +
            'Returns relevant code snippets, file paths, line ranges, and similarity scores. ' +
            'For exact identifiers or strings, prefer search_code.',

        parameters: z.strictObject({
            query: z.string().trim().min(1).max(500),
            topK: z.int().min(1).max(5).default(3),
        }),

        async execute(args, signal) {
            const { query, topK } = args;
            // TODO 1：调用 retrieveChunks
            const chunks = await retrieveChunks(
                embeddingProvider,
                vectorStore,
                query,
                topK,
                signal,
            );
            // TODO 2：转换检索结果
            const matches = chunks.map(entry => {
                const { chunk, score } = entry;
                const { content } = chunk;
                // TODO 3：限制输出正文长度

                const limitedContent = content.slice(
                    0,
                    MAX_CONTENT_LENGTH,
                );

                const truncated = content.length > MAX_CONTENT_LENGTH;

                return {
                    path: `src${path.sep}${chunk.documentId}`,
                    startLine: chunk.startLine,
                    endLine: chunk.endLine,
                    score,
                    content: limitedContent,
                    truncated,
                }
            });

            // TODO 4：返回 matches
            return { matches };
        },
    });
}