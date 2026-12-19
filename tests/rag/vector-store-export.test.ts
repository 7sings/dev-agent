import { describe, expect, it } from 'vitest';

import { InMemoryVectorStore } from '../../src/rag/vector-store.js';
import type { CodeChunk } from '../../src/rag/types.js';

describe('InMemoryVectorStore.exportChunks', () => {
    function createChunk(index = 0): CodeChunk {
        return {
            id: `a.ts:${index}`,
            documentId: 'a.ts',
            content: `const a${index} = 1;`,
            index,
            start: 0,
            end: 13,
            startLine: 1,
            endLine: 1,
        };
    }

    it('空 Store 返回空数组', () => {
        const store = new InMemoryVectorStore<CodeChunk>();

        expect(store.exportChunks()).toEqual([]);
    });

    it('导出全部 Chunk、代码元数据及归一化向量', () => {
        const store = new InMemoryVectorStore<CodeChunk>();

        const first = createChunk(0);
        const second = createChunk(1);

        store.add([
            {
                chunk: first,
                embedding: [3, 4],
            },
            {
                chunk: second,
                embedding: [0, 2],
            },
        ]);

        expect(store.exportChunks()).toEqual([
            {
                chunk: first,
                embedding: [0.6, 0.8],
            },
            {
                chunk: second,
                embedding: [0, 1],
            },
        ]);

        expect(store.size).toBe(2);
    });

    it('修改导出数据不影响内部 Store', () => {
        const store = new InMemoryVectorStore<CodeChunk>();
        const chunk = createChunk();

        store.add([
            {
                chunk,
                embedding: [3, 4],
            },
        ]);

        const exported = store.exportChunks();
        const entry = exported[0];

        if (!entry) {
            throw new Error('Expected an exported chunk');
        }

        // 修改 Chunk 对象
        entry.chunk.content = 'modified';
        entry.chunk.startLine = 100;

        // 模拟绕过 TypeScript readonly 的运行时修改
        (entry.embedding as number[])[0] = 999;

        // 修改外层数组
        exported.length = 0;

        expect(store.size).toBe(1);

        expect(store.exportChunks()).toEqual([
            {
                chunk,
                embedding: [0.6, 0.8],
            },
        ]);
    });
});