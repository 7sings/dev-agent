
import {
    OpenAIEmbeddingProvider,
} from '../src/rag/embedding-provider.js';

import {
    InMemoryVectorStore,
} from '../src/rag/vector-store.js';

import { Retriever } from '../src/rag/retriever.js';
import type { Document } from '../src/rag/types.js';

const provider = new OpenAIEmbeddingProvider({
    apiKey: 'ollama',
    baseURL: 'http://127.0.0.1:11434/v1',
    model: 'bge-m3',
});

const store = new InMemoryVectorStore();
const retriever = new Retriever(provider, store);

const documents: Document[] = [
    {
        id: 'list_pages',
        content: 'list_pages: Get a list of open browser pages',
    },
    {
        id: 'read_file',
        content: 'read_file: Read the contents of a local file',
    },
    {
        id: 'search_code',
        content: 'search_code: Search source code for matching text',
    },
    {
        id: 'get_current_time',
        content: 'get_current_time: Get the current date and time',
    },
    {
        id: 'take_screenshot',
        content: 'take_screenshot: Capture a screenshot of the browser page',
    },
    {
        id: 'load_skill',
        content: 'load_skill: Load instructions from a registered skill',
    },
];

interface EvaluationCase {
    query: string;
    expected: string;
}

const cases: EvaluationCase[] = [
    {
        query: 'list_pages',
        expected: 'list_pages',
    },
    {
        query: 'browser tabs',
        expected: 'list_pages',
    },
    {
        query: '浏览器打开了哪些网页',
        expected: 'list_pages',
    },
    {
        query: '帮我看看本地文件的内容',
        expected: 'read_file',
    },
    {
        query: '在项目源码中查找字符串',
        expected: 'search_code',
    },
    {
        query: '现在几点了',
        expected: 'get_current_time',
    },
    {
        query: '给当前网页截个图',
        expected: 'take_screenshot',
    },
    {
        query: '加载技能的操作指南',
        expected: 'load_skill',
    },
];

// 简化的 Day17 字符串匹配基线
function keywordSearch(query: string, topK: number): string[] {
    const normalized = query.toLowerCase().trim();

    return documents
        .filter(doc =>
            doc.content.toLowerCase().includes(normalized),
        )
        .slice(0, topK)
        .map(doc => doc.id);
}

const indexStart = performance.now();

const count = await retriever.indexDocuments(documents, {
    chunkSize: 1000,
    overlap: 0,
});

console.log(`Indexed chunks: ${count}`);
console.log(
    `Index latency: ${(performance.now() - indexStart).toFixed(2)}ms`,
);

const stats = {
    keywordHit1: 0,
    keywordHit3: 0,
    keywordLatency: 0,
    semanticHit1: 0,
    semanticHit3: 0,
    semanticLatency: 0,
};

const rows = [];

for (const { query, expected } of cases) {
    const keywordStart = performance.now();
    const keywordResults = keywordSearch(query, 3);

    stats.keywordLatency += performance.now() - keywordStart;

    const semanticStart = performance.now();
    const semanticResults = await retriever.retrieve(query, 3);
    const latency = performance.now() - semanticStart;

    stats.semanticLatency += latency;

    const semanticIds = semanticResults.map(
        result => result.chunk.documentId,
    );

    const keywordHit1 = keywordResults[0] === expected;
    const keywordHit3 = keywordResults.includes(expected);

    const semanticHit1 = semanticIds[0] === expected;
    const semanticHit3 = semanticIds.includes(expected);

    stats.keywordHit1 += Number(keywordHit1);
    stats.keywordHit3 += Number(keywordHit3);
    stats.semanticHit1 += Number(semanticHit1);
    stats.semanticHit3 += Number(semanticHit3);

    rows.push({
        query,
        expected,
        keywordTop1: keywordResults[0] ?? '-',
        semanticTop1: semanticIds[0] ?? '-',
        hit1: semanticHit1 ? '✅' : '❌',
        hit3: semanticHit3 ? '✅' : '❌',
        latency: `${latency.toFixed(2)}ms`,
    });

    console.log(`\nQuery: ${query}`);
    console.log(`Expected: ${expected}`);

    console.table(
        semanticResults.map((result, index) => ({
            rank: index + 1,
            tool: result.chunk.documentId,
            score: result.score.toFixed(4),
        })),
    );
}

console.log('\n========== Evaluation Details ==========');
console.table(rows);

function percentage(count: number): string {
    return `${(count / cases.length * 100).toFixed(1)}%`;
}

console.log('\n========== Evaluation Summary ==========');

console.table([
    {
        method: 'Keyword',
        'Hit@1': percentage(stats.keywordHit1),
        'Hit@3': percentage(stats.keywordHit3),
        avgLatency: `${(
            stats.keywordLatency / cases.length
        ).toFixed(4)}ms`,
    },
    {
        method: 'Semantic',
        'Hit@1': percentage(stats.semanticHit1),
        'Hit@3': percentage(stats.semanticHit3),
        avgLatency: `${(
            stats.semanticLatency / cases.length
        ).toFixed(2)}ms`,
    },
]);

console.log('\n========== Special Cases ==========');

for (const query of [
    '今天晚饭吃什么',
    '读取浏览器网页内容',
]) {
    console.log(`\nQuery: ${query}`);

    const results = await retriever.retrieve(query, 3);

    console.table(
        results.map(result => ({
            tool: result.chunk.documentId,
            score: result.score.toFixed(4),
        })),
    );
}
