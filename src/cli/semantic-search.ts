import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { ensureSafeDirectory, assertSafeDirectory, isPathInside } from '../utils/path-utils.js';
import { shouldIgnoreDirectory } from '../rag/file-filter.js';
import { OpenAIEmbeddingProvider } from '../rag/embedding-provider.js';
import { IncrementalIndexer } from '../rag/incremental-indexer.js';
import { loadIndexSnapshot, saveIndexSnapshot } from '../rag/index-persistence.js';
import { retrieveChunks } from '../rag/retriever.js';
import { TypeScriptParser } from '../rag/typescript-parser.js';
import { InMemoryVectorStore } from '../rag/vector-store.js';
import type { CodeChunk, EmbeddingProvider } from '../rag/types.js';
import { defineTool } from '../tools/define-tool.js';
import { resolveApiKey, type RagSettings } from './config.js';

function createProvider(settings: RagSettings) {
    const apiKey = resolveApiKey(settings);
    if (!apiKey) throw new Error('Missing embedding API key');
    return new OpenAIEmbeddingProvider({ apiKey, model: settings.model, baseURL: settings.baseURL });
}

export async function prepareSemanticSearch(workspace: string, settings: RagSettings,
    provider: EmbeddingProvider = createProvider(settings), home = homedir()) {
    const signal = AbortSignal.timeout(settings.timeoutMs);
    const root = resolve(workspace, settings.directory);
    const prefix = relative(workspace, root);
    if (isAbsolute(settings.directory) || (prefix && (!isPathInside(workspace, root)
        || prefix.split(sep).some(shouldIgnoreDirectory)))) throw new Error('Invalid rag.directory');
    await assertSafeDirectory(root);

    const store = new InMemoryVectorStore<CodeChunk>();
    const { chunkSize, overlap, maxFiles, maxFileSize, maxTotalBytes } = settings;
    const indexer = new IncrementalIndexer(provider, store, new TypeScriptParser(), { chunkSize, overlap });
    const identity = JSON.stringify([settings.baseURL, settings.model, settings.modelId]);
    let cache: string | undefined;
    let restored = false;
    if (settings.cache) {
        const base = join(await realpath(home), '.dev-agent');
        const directory = join(base, 'indexes');
        await ensureSafeDirectory(base);
        await ensureSafeDirectory(directory);
        const id = createHash('sha256').update(JSON.stringify([workspace, root, identity, chunkSize, overlap])).digest('hex');
        cache = join(directory, id + '.snapshot');
        if (!settings.rebuild) {
            try {
                indexer.restoreSnapshot(await loadIndexSnapshot(cache, signal), root, identity);
                restored = true;
            } catch (error) {
                signal.throwIfAborted();
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                    console.warn('[RAG] 缓存不可用，将重新索引。');
                }
            }
        }
    }

    async function refresh(cancel?: AbortSignal) {
        await assertSafeDirectory(root);
        const result = await indexer.updateRepository(root, { scan: { maxFiles },
            load: { maxFileSize, maxTotalBytes } }, cancel);
        if (cache && (!restored || result.added || result.modified || result.deleted)) {
            await saveIndexSnapshot(cache, indexer.createSnapshot(root, identity), cancel);
            restored = true;
        }
        return result;
    }

    const stats = await refresh(signal);
    const tool = defineTool({
        name: 'semantic_search_code',
        description: '用自然语言查找功能相关的源码片段。精确标识符优先使用 search_code。',
        permission: 'allow',
        // 刷新索引会修改缓存，避免同一批工具并行更新。
        parameters: z.strictObject({ query: z.string().trim().min(1).max(500) }),
        async execute({ query }, context) {
            const cancel = context?.signal;
            try {
                await refresh(cancel);
                const results = await retrieveChunks(provider, store, query, settings.topK, cancel);
                return { matches: results.map(({ chunk, score }) => ({
                    path: join(prefix, chunk.documentId).split(sep).join('/'),
                    startLine: chunk.startLine, endLine: chunk.endLine, score,
                    content: chunk.content.slice(0, 1200), truncated: chunk.content.length > 1200,
                })) };
            } catch {
                cancel?.throwIfAborted();
                throw new Error('向量检索失败，请使用 search_code。');
            }
        },
    });
    return { tool, stats };
}
