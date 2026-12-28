import { describe, expect, it } from 'vitest';

import {
    assertSnapshotCompatibility,
    assertSnapshotConsistency,
    INDEX_SNAPSHOT_VERSION,
    type IndexSnapshot,
    isSameFingerprint,
    type IndexFingerprint,
} from '../../src/rag/index-snapshot.js';
import type { CodeChunk } from '../../src/rag/types.js';

describe('isSameFingerprint', () => {
    const previous: IndexFingerprint = {
        embeddingModelId: 'bge-m3:v1',
        chunkOptions: {
            chunkSize: 500,
            overlap: 50,
        },
    };

    it('配置相同但属性顺序不同时仍然兼容', () => {
        const current: IndexFingerprint = {
            chunkOptions: {
                overlap: 50,
                chunkSize: 500,
            },
            embeddingModelId: 'bge-m3:v1',
        };

        expect(isSameFingerprint(previous, current)).toBe(true);
    });

    it('Embedding 模型变化时不兼容', () => {
        const current: IndexFingerprint = {
            ...previous,
            embeddingModelId: 'bge-m3:v2',
        };

        expect(isSameFingerprint(previous, current)).toBe(false);
    });

    it('chunkSize 变化时不兼容', () => {
        const current: IndexFingerprint = {
            ...previous,
            chunkOptions: {
                ...previous.chunkOptions,
                chunkSize: 800,
            },
        };

        expect(isSameFingerprint(previous, current)).toBe(false);
    });

    it('overlap 变化时不兼容', () => {
        const current: IndexFingerprint = {
            ...previous,
            chunkOptions: {
                ...previous.chunkOptions,
                overlap: 100,
            },
        };

        expect(isSameFingerprint(previous, current)).toBe(false);
    });
});

describe('IndexSnapshot validation', () => {
    function createEntry(
        overrides: Partial<CodeChunk> = {},
        embedding = [0.6, 0.8],
    ) {
        const chunk: CodeChunk = {
            id: 'a.ts:0',
            documentId: 'a.ts',
            content: 'abc',
            index: 0,
            start: 0,
            end: 3,
            startLine: 1,
            endLine: 1,
            ...overrides,
        };

        return { chunk, embedding };
    }

    function createSnapshot(): IndexSnapshot {
        return {
            version: INDEX_SNAPSHOT_VERSION,
            repositoryRoot: '/repo/dev-agent',
            createdAt: '2026-12-19T00:00:00.000Z',
            fingerprint: {
                embeddingModelId: 'bge-m3:v1',
                chunkOptions: {
                    chunkSize: 500,
                    overlap: 50,
                },
            },
            manifest: [
                { id: 'a.ts', contentHash: 'h1' },
                { id: 'b.ts', contentHash: 'h2' },
            ],
            chunks: [createEntry()],
        };
    }

    describe('assertSnapshotCompatibility', () => {
        it('接受兼容配置，拒绝不同的仓库或指纹', () => {
            const snapshot = createSnapshot();

            expect(() =>
                assertSnapshotCompatibility(
                    snapshot,
                    snapshot.repositoryRoot,
                    snapshot.fingerprint,
                ),
            ).not.toThrow();

            expect(() =>
                assertSnapshotCompatibility(
                    snapshot,
                    '/repo/other-agent',
                    snapshot.fingerprint,
                ),
            ).toThrow();

            expect(() =>
                assertSnapshotCompatibility(
                    snapshot,
                    snapshot.repositoryRoot,
                    {
                        ...snapshot.fingerprint,
                        embeddingModelId: 'other-model',
                    },
                ),
            ).toThrow();
        });
    });

    describe('assertSnapshotConsistency', () => {
        it('接受合法快照、零 Chunk 文档及空索引', () => {
            const snapshot = createSnapshot();

            // b.ts 没有任何 Chunk，仍然合法
            expect(() =>
                assertSnapshotConsistency(snapshot),
            ).not.toThrow();

            expect(() =>
                assertSnapshotConsistency({
                    ...snapshot,
                    manifest: [],
                    chunks: [],
                }),
            ).not.toThrow();
        });

        const cases: {
            name: string;
            mutate: (snapshot: IndexSnapshot) => void;
            error: RegExp;
        }[] = [
                {
                    name: '重复文档 ID',
                    mutate: (s) => {
                        s.manifest.push({
                            id: 'a.ts',
                            contentHash: 'h3',
                        });
                    },
                    error: /Repeated documentId/,
                },
                {
                    name: '重复 Chunk ID',
                    mutate: (s) => {
                        s.chunks.push(createEntry());
                    },
                    error: /Repeated chunkId/,
                },
                {
                    name: 'Chunk 所属文档不存在',
                    mutate: (s) => {
                        s.chunks = [
                            createEntry({
                                documentId: 'missing.ts',
                            }),
                        ];
                    },
                    error: /does not exist in manifest/,
                },
                {
                    name: '非法字符区间',
                    mutate: (s) => {
                        s.chunks = [
                            createEntry({
                                start: 3,
                                end: 3,
                                content: '',
                            }),
                        ];
                    },
                    error: /start and end/,
                },
                {
                    name: '内容长度与区间不一致',
                    mutate: (s) => {
                        s.chunks = [
                            createEntry({ end: 4 }),
                        ];
                    },
                    error: /content length/,
                },
                {
                    name: '非法行号区间',
                    mutate: (s) => {
                        s.chunks = [
                            createEntry({
                                startLine: 2,
                                endLine: 1,
                            }),
                        ];
                    },
                    error: /Illegal line/,
                },
                {
                    name: '零向量',
                    mutate: (s) => {
                        s.chunks = [createEntry({}, [0, 0])];
                    },
                    error: /Invalid embedding magnitude/,
                },
                {
                    name: '向量维度不一致',
                    mutate: (s) => {
                        s.chunks.push(
                            createEntry(
                                {
                                    id: 'a.ts:1',
                                    index: 1,
                                },
                                [1, 0, 0],
                            ),
                        );
                    },
                    error: /different dimension/,
                },
            ];

        it.each(cases)('拒绝 $name', ({ mutate, error }) => {
            const snapshot = createSnapshot();

            mutate(snapshot);

            expect(() =>
                assertSnapshotConsistency(snapshot),
            ).toThrow(error);
        });
    });
});