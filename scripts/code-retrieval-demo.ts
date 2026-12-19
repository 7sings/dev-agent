import {
    mkdir,
    realpath,
} from 'node:fs/promises';

import path from 'node:path';

import { OpenAIEmbeddingProvider }
    from '../src/rag/embedding-provider.js';

import { InMemoryVectorStore }
    from '../src/rag/vector-store.js';

import { IncrementalIndexer }
    from '../src/rag/incremental-indexer.js';

import { TypeScriptParser }
    from '../src/rag/typescript-parser.js';

import { retrieveChunks }
    from '../src/rag/retriever.js';

import {
    saveIndexSnapshot,
    loadIndexSnapshot,
} from '../src/rag/index-persistence.js';

import { scanRepository }
    from '../src/rag/repository-scanner.js';

import { loadDocuments }
    from '../src/rag/document-loader.js';

import type { CodeChunk }
    from '../src/rag/types.js';

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const root = await realpath(path.resolve('src'));

const model = 'bge-m3';

const modelId =
    process.env.RAG_MODEL_ID ?? 'ollama:bge-m3';

const options = {
    chunkSize: 1200,
    overlap: 100,
};

const cachePath = path.resolve(
    '.cache/code-retrieval-demo.json',
);

const rebuild = process.argv.includes('--rebuild');

const provider = new OpenAIEmbeddingProvider({
    apiKey: 'ollama',
    baseURL: 'http://127.0.0.1:11434/v1',
    model,
});

const store = new InMemoryVectorStore<CodeChunk>();

const indexer = new IncrementalIndexer(
    provider,
    store,
    new TypeScriptParser(),
    options,
);

await mkdir(path.dirname(cachePath), {
    recursive: true,
});

// 1. 尝试恢复历史索引
let restored = false;
const restoreStart = performance.now();

if (!rebuild) {
    try {
        const snapshot =
            await loadIndexSnapshot(cachePath);

        indexer.restoreSnapshot(
            snapshot,
            root,
            modelId,
        );

        restored = true;
    } catch (error) {
        if (
            !(error instanceof Error) ||
            !('code' in error) ||
            error.code !== 'ENOENT'
        ) {
            throw error;
        }
    }
}

console.log('\n=== Index Restore ===');

console.table({
    restored,
    chunks: store.size,
    durationMs: (
        performance.now() - restoreStart
    ).toFixed(2),
});

// 2. 获取真实仓库的完整文档快照
const indexStart = performance.now();

const files = await scanRepository(root);
const documents = await loadDocuments(root, files);

const documentsById = new Map(
    documents.map(doc => [doc.id, doc]),
);

// 3. 建立索引或执行增量更新
const updateResult = await indexer.update(documents);

console.log('\n=== Index Update ===');

console.table({
    files: files.length,
    ...updateResult,
    durationMs: (
        performance.now() - indexStart
    ).toFixed(2),
});

// 4. 保存索引快照
const saveStart = performance.now();

await saveIndexSnapshot(
    cachePath,
    indexer.createSnapshot(root, modelId),
);

console.log('\n=== Snapshot Saved ===');

console.table({
    path: cachePath,
    durationMs: (
        performance.now() - saveStart
    ).toFixed(2),
});

// 独立计算源码偏移量对应的行号
function lineAt(
    content: string,
    offset: number,
): number {
    let line = 1;

    for (const match of content.matchAll(/\r\n|\r|\n/g)) {
        const newlineEnd =
            (match.index ?? 0) + match[0].length;

        if (newlineEnd > offset) {
            break;
        }

        line++;
    }

    return line;
}

// 5. 真实查询
const queries = [
    '如何检测文件内容发生变化并增量更新索引？',
    'How does the agent handle tool execution timeout?',
    '如何避免读取仓库目录之外的文件？',
    'How are embedding vectors normalized and compared?',
];

let passed = 0;
let failed = 0;

const queryStart = performance.now();

for (const query of queries) {
    const start = performance.now();

    console.log(`\nQuery: ${query}`);

    try {
        const results = await retrieveChunks(
            provider,
            store,
            query,
            5,
        );

        if (results.length === 0) {
            throw new Error('No search results');
        }

        const rows = results.map((result, index) => {
            const { chunk, score } = result;

            const document = documentsById.get(
                chunk.documentId,
            );

            const locationValid =
                document !== undefined &&
                document.content.slice(
                    chunk.start,
                    chunk.end,
                ) === chunk.content &&
                lineAt(
                    document.content,
                    chunk.start,
                ) === chunk.startLine &&
                lineAt(
                    document.content,
                    chunk.end - 1,
                ) === chunk.endLine;

            return {
                rank: index + 1,
                file: chunk.documentId,
                lines: `${chunk.startLine}-${chunk.endLine}`,
                score: score.toFixed(4),
                locationValid,
                preview: chunk.content
                    .trim()
                    .replace(/\s+/g, ' ')
                    .slice(0, 90),
            };
        });

        console.table(rows);

        if (rows.some(row => !row.locationValid)) {
            throw new Error('Invalid source location');
        }

        passed++;

        console.log(
            `✅ ${(performance.now() - start).toFixed(2)}ms`,
        );
    } catch (error) {
        failed++;

        console.error('❌', error);
    }
}

console.log('\n=== Experiment Summary ===');

console.table({
    total: queries.length,
    passed,
    failed,
    durationMs: (
        performance.now() - queryStart
    ).toFixed(2),
});

if (failed > 0) {
    process.exitCode = 1;
}


const execFileAsync = promisify(execFile);

const evaluationCases = [
    {
        query: '如何判断哪些文件新增、修改或者删除？',
        keyword: 'computeIndexDiff',
        expected: 'rag/index-diff.ts',
    },
    {
        query: '如何给异步操作设置超时？',
        keyword: 'withTimeout',
        expected: 'utils/reliability.ts',
    },
    {
        query: '如何判断一个文件路径是否位于指定目录内部？',
        keyword: 'isPathInside',
        expected: 'utils/path-utils.ts',
    },
    {
        query: '如何将向量转换成单位向量？',
        keyword: 'normalize',
        expected: 'rag/similarity.ts',
    },
    {
        query: 'applyUpdate',
        keyword: 'applyUpdate',
        expected: 'rag/vector-store.ts',
    },
    {
        query: 'assertSnapshotConsistency',
        keyword: 'assertSnapshotConsistency',
        expected: 'rag/index-snapshot.ts',
    },
];

// 限定 ripgrep 搜索和向量索引相同的文件集合
const documentPaths = documents.map(doc => doc.id);

async function keywordSearch(
    query: string,
): Promise<string[]> {
    try {
        const { stdout } = await execFileAsync(
            'rg',
            [
                '--files-with-matches',
                '--sort',
                'path',
                '-F',
                '--',
                query,
                ...documentPaths,
            ],
            {
                cwd: root,
                maxBuffer: 4 * 1024 * 1024,
            },
        );

        return stdout
            .split(/\r?\n/)
            .filter(Boolean);
    } catch (error) {
        // ripgrep 退出码 1 表示没有匹配结果
        if (
            error instanceof Error &&
            'code' in error &&
            error.code === 1
        ) {
            return [];
        }

        throw error;
    }
}
interface EvaluationRow {
    query: string;
    expected: string;
    semanticTop1: string;
    semanticRank: number | string;
    semanticHit1: boolean;
    semanticHit5: boolean;
    rgLiteralHit: boolean;
    rgKeywordHit: boolean;
    rgKeywordCount: number;
}

const evaluationRows: EvaluationRow[] = [];
for (const { query, keyword, expected } of evaluationCases) {
    const results = await retrieveChunks(
        provider,
        store,
        query,
        5,
    );

    const semanticFiles = results.map(
        result => result.chunk.documentId,
    );

    const literalFiles = await keywordSearch(query);
    const keywordFiles = await keywordSearch(keyword);

    const rank = semanticFiles.indexOf(expected) + 1;

    evaluationRows.push({
        query,
        expected,
        semanticTop1: semanticFiles[0] ?? '-',
        semanticRank: rank || '-',
        semanticHit1: rank === 1,
        semanticHit5: rank > 0,
        rgLiteralHit: literalFiles.includes(expected),
        rgKeywordHit: keywordFiles.includes(expected),
        rgKeywordCount: keywordFiles.length,
    });
}

console.log('\n=== Retrieval Evaluation ===');

console.table(evaluationRows);

function hitRate(
    key:
        | 'semanticHit1'
        | 'semanticHit5'
        | 'rgLiteralHit'
        | 'rgKeywordHit',
): string {
    const hits = evaluationRows.filter(
        row => row[key],
    ).length;

    return `${hits}/${evaluationRows.length}`;
}

console.table({
    semanticHit1: hitRate('semanticHit1'),
    semanticHit5: hitRate('semanticHit5'),
    rgLiteralHit: hitRate('rgLiteralHit'),
    rgKeywordHit: hitRate('rgKeywordHit'),
});