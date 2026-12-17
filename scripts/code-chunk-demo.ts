
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { chunkDocument } from '../src/rag/chunker.js';
import { chunkCodeDocument } from '../src/rag/code-chunker.js';
import { TypeScriptParser } from '../src/rag/typescript-parser.js';

import type {
    CodeDocument,
    CodeSpan,
    Chunk,
    ChunkOptions,
} from '../src/rag/types.js';

const options: ChunkOptions = {
    chunkSize: Number(process.argv[3] ?? 800),
    overlap: Number(process.argv[4] ?? 100),
};

const parser = new TypeScriptParser();

const filePath =
    process.argv[2] ?? 'src/rag/code-chunker.ts';

const buffer = await readFile(filePath);
const content = buffer.toString('utf8');

const document: CodeDocument = {
    id: filePath,
    content,
    contentHash: createHash('sha256')
        .update(buffer)
        .digest('hex'),
    sizeBytes: buffer.byteLength,
};

const spans = await parser.parse(content, filePath);

function calculateStats(
    chunks: readonly Chunk[],
    spans: readonly CodeSpan[],
    duration: number,
) {
    const lengths = chunks.map(
        chunk => chunk.content.length,
    );

    const totalLength = lengths.reduce(
        (sum, length) => sum + length,
        0,
    );

    // 只统计理论上能够完整放进一个 Chunk 的节点
    const eligibleSpans = spans.filter(
        span => span.end - span.start <= options.chunkSize,
    );

    const preservedSpans = eligibleSpans.filter(
        span => chunks.some(
            chunk =>
                chunk.start <= span.start &&
                chunk.end >= span.end,
        ),
    );

    return {
        chunkCount: chunks.length,
        avgLength: chunks.length
            ? (totalLength / chunks.length).toFixed(2)
            : '0',
        maxLength: Math.max(0, ...lengths),
        totalLength,
        redundantChars: totalLength - content.length,
        redundancyRate: content.length
            ? (
                (totalLength - content.length) /
                content.length * 100
            ).toFixed(2) + '%'
            : '0%',
        preservedNodes:
            `${preservedSpans.length}/${eligibleSpans.length}`,
        nodeIntegrity: eligibleSpans.length
            ? (
                preservedSpans.length /
                eligibleSpans.length * 100
            ).toFixed(2) + '%'
            : 'N/A',
        durationMs: duration.toFixed(3),
    };
}

// Fixed-size Chunking
const fixedStart = performance.now();

const fixedChunks = chunkDocument(
    document,
    options,
);

const fixedDuration = performance.now() - fixedStart;

// Code-aware Chunking
const codeStart = performance.now();

const codeChunks = await chunkCodeDocument(
    document,
    parser,
    options,
);

const codeDuration = performance.now() - codeStart;

console.log('\n=== Source File ===');

console.table({
    filePath,
    contentLength: content.length,
    sizeBytes: document.sizeBytes,
    astNodes: spans.length,
    ...options,
});

console.log('\n=== Comparison ===');

console.table({
    fixed: calculateStats(
        fixedChunks,
        spans,
        fixedDuration,
    ),
    codeAware: calculateStats(
        codeChunks,
        spans,
        codeDuration,
    ),
});

function printChunks(
    title: string,
    chunks: readonly Chunk[],
) {
    console.log(`\n=== ${title} ===`);

    console.table(
        chunks.map(chunk => ({
            index: chunk.index,
            start: chunk.start,
            end: chunk.end,
            length: chunk.content.length,
            preview: chunk.content
                .slice(0, 60)
                .replace(/\n/g, '\\n'),
        })),
    );

    for (const chunk of chunks) {
        console.log(
            `\n--- Chunk ${chunk.index} ` +
            `[${chunk.start}, ${chunk.end}) ---`,
        );

        console.log(chunk.content);
    }
}

if (process.argv.includes('--verbose')) {
    printChunks('Fixed-size Chunks', fixedChunks);
    printChunks('Code-aware Chunks', codeChunks);
}
