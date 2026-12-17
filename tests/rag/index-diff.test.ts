
import { describe, it, expect } from 'vitest';

import {
    computeIndexDiff,
} from '../../src/rag/index-diff.js';

import type {
    IndexedDocument,
    CodeDocument,
    IndexDiff,
} from '../../src/rag/types.js';

// ==================== Test Helpers ====================

function indexed(
    id: string,
    contentHash = `hash-${id}`,
): IndexedDocument {
    return {
        id,
        contentHash,
    };
}

function document(
    id: string,
    contentHash = `hash-${id}`,
    content = `content of ${id}`,
): CodeDocument {
    return {
        id,
        contentHash,
        content,
        sizeBytes: Buffer.byteLength(content, 'utf8'),
    };
}

function expectEmptyDiff(diff: IndexDiff): void {
    expect(diff).toEqual({
        added: [],
        modified: [],
        deleted: [],
        unchanged: [],
    });
}

// ==================== Tests ====================

describe('computeIndexDiff', () => {
    describe('基础场景', () => {
        it('新旧快照均为空', () => {
            expectEmptyDiff(
                computeIndexDiff([], []),
            );
        });

        it('首次索引单个文件', () => {
            const current = [
                document('a.ts'),
            ];

            expect(
                computeIndexDiff([], current),
            ).toEqual({
                added: current,
                modified: [],
                deleted: [],
                unchanged: [],
            });
        });

        it('首次索引多个文件', () => {
            const current = [
                document('a.ts'),
                document('b.ts'),
                document('c.ts'),
            ];

            const diff = computeIndexDiff([], current);

            expect(diff.added).toEqual(current);
            expect(diff.modified).toEqual([]);
            expect(diff.deleted).toEqual([]);
            expect(diff.unchanged).toEqual([]);
        });

        it('所有文件均未发生变化', () => {
            const previous = [
                indexed('a.ts'),
                indexed('b.ts'),
            ];

            const current = [
                document('a.ts'),
                document('b.ts'),
            ];

            expect(
                computeIndexDiff(previous, current),
            ).toEqual({
                added: [],
                modified: [],
                deleted: [],
                unchanged: ['a.ts', 'b.ts'],
            });
        });

        it('当前仓库为空时删除所有旧文件', () => {
            const previous = [
                indexed('a.ts'),
                indexed('b.ts'),
            ];

            expect(
                computeIndexDiff(previous, []),
            ).toEqual({
                added: [],
                modified: [],
                deleted: ['a.ts', 'b.ts'],
                unchanged: [],
            });
        });
    });

    describe('文件变化分类', () => {
        it('识别新增文件', () => {
            const added = document('b.ts');

            const diff = computeIndexDiff(
                [indexed('a.ts')],
                [document('a.ts'), added],
            );

            expect(diff.added).toEqual([added]);
            expect(diff.unchanged).toEqual(['a.ts']);
            expect(diff.modified).toEqual([]);
            expect(diff.deleted).toEqual([]);
        });

        it('识别修改文件', () => {
            const modified = document(
                'a.ts',
                'hash-v2',
                'new content',
            );

            const diff = computeIndexDiff(
                [indexed('a.ts', 'hash-v1')],
                [modified],
            );

            expect(diff.modified).toEqual([modified]);
            expect(diff.added).toEqual([]);
            expect(diff.deleted).toEqual([]);
            expect(diff.unchanged).toEqual([]);
        });

        it('识别删除文件', () => {
            const diff = computeIndexDiff(
                [indexed('a.ts'), indexed('b.ts')],
                [document('a.ts')],
            );

            expect(diff.deleted).toEqual(['b.ts']);
            expect(diff.unchanged).toEqual(['a.ts']);
            expect(diff.added).toEqual([]);
            expect(diff.modified).toEqual([]);
        });

        it('同时识别四种文件状态', () => {
            const previous = [
                indexed('a.ts'),
                indexed('b.ts', 'hash-v1'),
                indexed('c.ts'),
                indexed('d.ts'),
            ];

            const modified = document('b.ts', 'hash-v2');
            const added = document('e.ts');

            const current = [
                document('a.ts'),
                modified,
                document('d.ts'),
                added,
            ];

            expect(
                computeIndexDiff(previous, current),
            ).toEqual({
                added: [added],
                modified: [modified],
                deleted: ['c.ts'],
                unchanged: ['a.ts', 'd.ts'],
            });
        });

        it('所有旧文件均发生修改', () => {
            const previous = [
                indexed('a.ts', 'old-a'),
                indexed('b.ts', 'old-b'),
            ];

            const current = [
                document('a.ts', 'new-a'),
                document('b.ts', 'new-b'),
            ];

            const diff = computeIndexDiff(
                previous,
                current,
            );

            expect(diff.modified).toEqual(current);
            expect(diff.added).toEqual([]);
            expect(diff.deleted).toEqual([]);
            expect(diff.unchanged).toEqual([]);
        });

        it('新旧快照完全没有交集', () => {
            const previous = [
                indexed('a.ts'),
                indexed('b.ts'),
            ];

            const current = [
                document('c.ts'),
                document('d.ts'),
            ];

            expect(
                computeIndexDiff(previous, current),
            ).toEqual({
                added: current,
                modified: [],
                deleted: ['a.ts', 'b.ts'],
                unchanged: [],
            });
        });

        it('修改分类中包含最新文档内容', () => {
            const current = document(
                'a.ts',
                'new-hash',
                'new source code',
            );

            const diff = computeIndexDiff(
                [indexed('a.ts', 'old-hash')],
                [current],
            );

            expect(diff.modified[0]).toMatchObject({
                id: 'a.ts',
                contentHash: 'new-hash',
                content: 'new source code',
                sizeBytes: 15,
            });
        });
    });

    describe('文件 ID 与 Hash 语义', () => {
        it('文件重命名视为删除旧文件并新增新文件', () => {
            const renamed = document(
                'new-name.ts',
                'same-hash',
            );

            const diff = computeIndexDiff(
                [indexed('old-name.ts', 'same-hash')],
                [renamed],
            );

            expect(diff.added).toEqual([renamed]);
            expect(diff.deleted).toEqual(['old-name.ts']);
            expect(diff.modified).toEqual([]);
            expect(diff.unchanged).toEqual([]);
        });

        it('文件移动到新目录视为删除和新增', () => {
            const moved = document(
                'src/utils/a.ts',
                'same-hash',
            );

            const diff = computeIndexDiff(
                [indexed('src/a.ts', 'same-hash')],
                [moved],
            );

            expect(diff.added).toEqual([moved]);
            expect(diff.deleted).toEqual(['src/a.ts']);
        });

        it('不同目录下同名文件独立处理', () => {
            const previous = [
                indexed('src/a.ts', 'hash-a'),
                indexed('tests/a.ts', 'hash-b'),
            ];

            const current = [
                document('src/a.ts', 'hash-a2'),
                document('tests/a.ts', 'hash-b'),
            ];

            const diff = computeIndexDiff(
                previous,
                current,
            );

            expect(diff.modified.map(doc => doc.id))
                .toEqual(['src/a.ts']);

            expect(diff.unchanged)
                .toEqual(['tests/a.ts']);
        });

        it('不同 ID 即使 Hash 相同也独立存在', () => {
            const current = [
                document('a.ts', 'same-hash'),
                document('b.ts', 'same-hash'),
            ];

            const diff = computeIndexDiff([], current);

            expect(diff.added).toEqual(current);
        });

        it('新增文件不会因 Hash 已存在而被误判为不变', () => {
            const diff = computeIndexDiff(
                [indexed('a.ts', 'same-hash')],
                [
                    document('a.ts', 'same-hash'),
                    document('b.ts', 'same-hash'),
                ],
            );

            expect(diff.added.map(doc => doc.id))
                .toEqual(['b.ts']);

            expect(diff.unchanged).toEqual(['a.ts']);
        });

        it('严格比较文件 ID 的大小写', () => {
            const diff = computeIndexDiff(
                [indexed('A.ts', 'same-hash')],
                [document('a.ts', 'same-hash')],
            );

            expect(diff.added.map(doc => doc.id))
                .toEqual(['a.ts']);

            expect(diff.deleted).toEqual(['A.ts']);
        });

        it('严格比较 Hash 的大小写', () => {
            const diff = computeIndexDiff(
                [indexed('a.ts', 'ABC')],
                [document('a.ts', 'abc')],
            );

            expect(diff.modified.map(doc => doc.id))
                .toEqual(['a.ts']);
        });

        it('两个空 Hash 不会被误判为新增', () => {
            const diff = computeIndexDiff(
                [indexed('a.ts', '')],
                [document('a.ts', '')],
            );

            expect(diff).toEqual({
                added: [],
                modified: [],
                deleted: [],
                unchanged: ['a.ts'],
            });
        });

        it('旧 Hash 为空时仍正确识别修改', () => {
            const modified = document(
                'a.ts',
                'new-hash',
            );

            const diff = computeIndexDiff(
                [indexed('a.ts', '')],
                [modified],
            );

            expect(diff.modified).toEqual([modified]);
            expect(diff.added).toEqual([]);
            expect(diff.deleted).toEqual([]);
        });

        it('新 Hash 为空时仍正确识别修改', () => {
            const modified = document('a.ts', '');

            const diff = computeIndexDiff(
                [indexed('a.ts', 'old-hash')],
                [modified],
            );

            expect(diff.modified).toEqual([modified]);
            expect(diff.deleted).toEqual([]);
        });

        it('首次出现空 Hash 文档仍属于新增', () => {
            const current = [
                document('a.ts', ''),
            ];

            expect(
                computeIndexDiff([], current).added,
            ).toEqual(current);
        });

        it('空内容文件不会被 Diff 丢弃', () => {
            const current = [
                document('empty.ts', 'empty-hash', ''),
            ];

            expect(
                computeIndexDiff([], current).added,
            ).toEqual(current);
        });

        it('文件内容被清空时属于修改而不是删除', () => {
            const emptied = document(
                'a.ts',
                'empty-hash',
                '',
            );

            const diff = computeIndexDiff(
                [indexed('a.ts', 'old-hash')],
                [emptied],
            );

            expect(diff.modified).toEqual([emptied]);
            expect(diff.deleted).toEqual([]);
        });

        it('Diff 仅依赖 ID 和 Hash 判断变化', () => {
            const diff = computeIndexDiff(
                [indexed('a.ts', 'same-hash')],
                [
                    document(
                        'a.ts',
                        'same-hash',
                        'arbitrary content',
                    ),
                ],
            );

            expect(diff.unchanged).toEqual(['a.ts']);
            expect(diff.modified).toEqual([]);
        });
    });

    describe('重复 ID 校验', () => {
        it('拒绝 previous 中 Hash 相同的重复 ID', () => {
            expect(() =>
                computeIndexDiff([
                    indexed('a.ts'),
                    indexed('a.ts'),
                ], []),
            ).toThrow(/duplicate previous document id/i);
        });

        it('拒绝 previous 中 Hash 不同的重复 ID', () => {
            expect(() =>
                computeIndexDiff([
                    indexed('a.ts', 'hash-v1'),
                    indexed('a.ts', 'hash-v2'),
                ], []),
            ).toThrow(/duplicate previous document id/i);
        });

        it('拒绝 current 中 Hash 相同的重复 ID', () => {
            expect(() =>
                computeIndexDiff([], [
                    document('a.ts'),
                    document('a.ts'),
                ]),
            ).toThrow(/duplicate current document id/i);
        });

        it('拒绝 current 中 Hash 不同的重复 ID', () => {
            expect(() =>
                computeIndexDiff([], [
                    document('a.ts', 'hash-v1'),
                    document('a.ts', 'hash-v2'),
                ]),
            ).toThrow(/duplicate current document id/i);
        });

        it('已匹配旧文档的 ID 再次出现时抛出异常', () => {
            expect(() =>
                computeIndexDiff(
                    [indexed('a.ts')],
                    [
                        document('a.ts'),
                        document('a.ts'),
                    ],
                ),
            ).toThrow(/duplicate current document id/i);
        });

        it('非相邻的重复 ID 也会被检测', () => {
            expect(() =>
                computeIndexDiff([], [
                    document('a.ts'),
                    document('b.ts'),
                    document('c.ts'),
                    document('a.ts'),
                ]),
            ).toThrow(/duplicate current document id/i);
        });

        it('previous 中非相邻的重复 ID 也会被检测', () => {
            expect(() =>
                computeIndexDiff([
                    indexed('a.ts'),
                    indexed('b.ts'),
                    indexed('c.ts'),
                    indexed('a.ts'),
                ], []),
            ).toThrow(/duplicate previous document id/i);
        });

        it('异常信息包含重复文件 ID', () => {
            expect(() =>
                computeIndexDiff([], [
                    document('src/utils/a.ts'),
                    document('src/utils/a.ts'),
                ]),
            ).toThrow('src/utils/a.ts');
        });

        it('空 Hash 不影响重复 ID 检测', () => {
            expect(() =>
                computeIndexDiff([
                    indexed('a.ts', ''),
                    indexed('a.ts', ''),
                ], []),
            ).toThrow(/duplicate previous document id/i);
        });
    });

    describe('输出顺序', () => {
        it('added 遵循 current 顺序', () => {
            const current = [
                document('c.ts'),
                document('a.ts'),
                document('b.ts'),
            ];

            expect(
                computeIndexDiff([], current)
                    .added.map(doc => doc.id),
            ).toEqual(['c.ts', 'a.ts', 'b.ts']);
        });

        it('modified 遵循 current 顺序', () => {
            const previous = [
                indexed('a.ts', 'old'),
                indexed('b.ts', 'old'),
                indexed('c.ts', 'old'),
            ];

            const current = [
                document('c.ts', 'new'),
                document('a.ts', 'new'),
                document('b.ts', 'new'),
            ];

            expect(
                computeIndexDiff(previous, current)
                    .modified.map(doc => doc.id),
            ).toEqual(['c.ts', 'a.ts', 'b.ts']);
        });

        it('unchanged 遵循 current 顺序', () => {
            const previous = [
                indexed('a.ts'),
                indexed('b.ts'),
                indexed('c.ts'),
            ];

            const current = [
                document('c.ts'),
                document('a.ts'),
                document('b.ts'),
            ];

            expect(
                computeIndexDiff(previous, current)
                    .unchanged,
            ).toEqual(['c.ts', 'a.ts', 'b.ts']);
        });

        it('deleted 遵循 previous 顺序', () => {
            const previous = [
                indexed('c.ts'),
                indexed('a.ts'),
                indexed('b.ts'),
            ];

            expect(
                computeIndexDiff(previous, [])
                    .deleted,
            ).toEqual(['c.ts', 'a.ts', 'b.ts']);
        });

        it('删除 Map 中的匹配项不影响剩余 ID 顺序', () => {
            const previous = [
                indexed('d.ts'),
                indexed('a.ts'),
                indexed('c.ts'),
                indexed('b.ts'),
            ];

            const current = [
                document('b.ts'),
                document('a.ts'),
            ];

            const diff = computeIndexDiff(
                previous,
                current,
            );

            expect(diff.deleted)
                .toEqual(['d.ts', 'c.ts']);

            expect(diff.unchanged)
                .toEqual(['b.ts', 'a.ts']);
        });

        it('混合变化时各分类仍保持约定顺序', () => {
            const previous = [
                indexed('d1.ts'),
                indexed('m1.ts', 'old'),
                indexed('u1.ts'),
                indexed('d2.ts'),
                indexed('m2.ts', 'old'),
                indexed('u2.ts'),
            ];

            const current = [
                document('u2.ts'),
                document('a2.ts'),
                document('m2.ts', 'new'),
                document('u1.ts'),
                document('m1.ts', 'new'),
                document('a1.ts'),
            ];

            const diff = computeIndexDiff(
                previous,
                current,
            );

            expect(diff.added.map(doc => doc.id))
                .toEqual(['a2.ts', 'a1.ts']);

            expect(diff.modified.map(doc => doc.id))
                .toEqual(['m2.ts', 'm1.ts']);

            expect(diff.unchanged)
                .toEqual(['u2.ts', 'u1.ts']);

            expect(diff.deleted)
                .toEqual(['d1.ts', 'd2.ts']);
        });
    });

    describe('输入不变性与状态隔离', () => {
        it('不修改 previous 数组及其对象', () => {
            const previous = Object.freeze([
                Object.freeze(indexed('a.ts')),
                Object.freeze(indexed('b.ts')),
            ]);

            computeIndexDiff(previous, [
                document('a.ts'),
            ]);

            expect(previous).toEqual([
                indexed('a.ts'),
                indexed('b.ts'),
            ]);
        });

        it('不修改 current 数组及其对象', () => {
            const current = Object.freeze([
                Object.freeze(document('a.ts', 'new')),
                Object.freeze(document('b.ts')),
            ]);

            computeIndexDiff(
                [indexed('a.ts', 'old')],
                current,
            );

            expect(current).toEqual([
                document('a.ts', 'new'),
                document('b.ts'),
            ]);
        });

        it('异常发生时也不修改输入', () => {
            const previous = [
                indexed('a.ts'),
            ];

            const current = [
                document('a.ts'),
                document('b.ts'),
                document('b.ts'),
            ];

            const previousSnapshot = previous.map(
                doc => ({ ...doc }),
            );

            const currentSnapshot = current.map(
                doc => ({ ...doc }),
            );

            expect(() =>
                computeIndexDiff(previous, current),
            ).toThrow();

            expect(previous).toEqual(previousSnapshot);
            expect(current).toEqual(currentSnapshot);
        });

        it('相同输入产生相同结果', () => {
            const previous = [
                indexed('a.ts'),
                indexed('b.ts'),
            ];

            const current = [
                document('a.ts', 'new'),
                document('c.ts'),
            ];

            expect(
                computeIndexDiff(previous, current),
            ).toEqual(
                computeIndexDiff(previous, current),
            );
        });

        it('多次调用返回独立的结果数组', () => {
            const previous = [
                indexed('a.ts'),
            ];

            const current = [
                document('b.ts'),
            ];

            const first = computeIndexDiff(
                previous,
                current,
            );

            const second = computeIndexDiff(
                previous,
                current,
            );

            expect(first.added).not.toBe(second.added);
            expect(first.modified).not.toBe(second.modified);
            expect(first.deleted).not.toBe(second.deleted);
            expect(first.unchanged).not.toBe(second.unchanged);
        });

        it('修改结果数组不影响输入数组', () => {
            const current = [
                document('a.ts'),
            ];

            const diff = computeIndexDiff([], current);

            diff.added.pop();

            expect(current).toHaveLength(1);
        });

        it('不同调用之间不存在状态污染', () => {
            computeIndexDiff(
                [indexed('a.ts')],
                [document('b.ts')],
            );

            expectEmptyDiff(
                computeIndexDiff([], []),
            );
        });
    });

    describe('算法不变量与数据一致性', () => {
        const previous = [
            indexed('a.ts'),
            indexed('b.ts', 'old'),
            indexed('c.ts'),
            indexed('d.ts'),
        ];

        const current = [
            document('a.ts'),
            document('b.ts', 'new'),
            document('d.ts'),
            document('e.ts'),
            document('f.ts'),
        ];

        it('current 中每个文件均有对应分类', () => {
            const diff = computeIndexDiff(
                previous,
                current,
            );

            expect(
                diff.added.length +
                diff.modified.length +
                diff.unchanged.length,
            ).toBe(current.length);
        });

        it('previous 中每个文件均有对应分类', () => {
            const diff = computeIndexDiff(
                previous,
                current,
            );

            expect(
                diff.deleted.length +
                diff.modified.length +
                diff.unchanged.length,
            ).toBe(previous.length);
        });

        it('四种分类之间不存在重复 ID', () => {
            const diff = computeIndexDiff(
                previous,
                current,
            );

            const ids = [
                ...diff.added.map(doc => doc.id),
                ...diff.modified.map(doc => doc.id),
                ...diff.deleted,
                ...diff.unchanged,
            ];

            expect(new Set(ids).size)
                .toBe(ids.length);
        });

        it('四种分类覆盖所有新旧文件 ID', () => {
            const diff = computeIndexDiff(
                previous,
                current,
            );

            const actual = new Set([
                ...diff.added.map(doc => doc.id),
                ...diff.modified.map(doc => doc.id),
                ...diff.deleted,
                ...diff.unchanged,
            ]);

            const expected = new Set([
                ...previous.map(doc => doc.id),
                ...current.map(doc => doc.id),
            ]);

            expect(actual).toEqual(expected);
        });

        it('根据 Diff 可以重建当前 Manifest', () => {
            const diff = computeIndexDiff(
                previous,
                current,
            );

            const manifest = new Map(
                previous.map(doc => [
                    doc.id,
                    doc.contentHash,
                ]),
            );

            for (const id of diff.deleted) {
                manifest.delete(id);
            }

            for (const doc of [
                ...diff.added,
                ...diff.modified,
            ]) {
                manifest.set(
                    doc.id,
                    doc.contentHash,
                );
            }

            const expected = new Map(
                current.map(doc => [
                    doc.id,
                    doc.contentHash,
                ]),
            );

            expect(manifest).toEqual(expected);
        });

        it('更新 Manifest 后再次 Diff 不会产生变更', () => {
            const nextManifest = current.map(doc => ({
                id: doc.id,
                contentHash: doc.contentHash,
            }));

            const diff = computeIndexDiff(
                nextManifest,
                current,
            );

            expect(diff.added).toEqual([]);
            expect(diff.modified).toEqual([]);
            expect(diff.deleted).toEqual([]);

            expect(diff.unchanged)
                .toEqual(current.map(doc => doc.id));
        });

        it('支持大量文档的混合变化', () => {
            const count = 10_000;

            const previous = Array.from(
                { length: count },
                (_, i) => indexed(
                    `file-${i}.ts`,
                    `hash-${i}`,
                ),
            );

            const current: CodeDocument[] = [];

            for (let i = 0; i < count; i++) {
                // 前 1000 个文件被删除
                if (i < 1000) {
                    continue;
                }

                // 接下来 2000 个文件被修改
                const hash = i < 3000
                    ? `new-hash-${i}`
                    : `hash-${i}`;

                current.push(
                    document(`file-${i}.ts`, hash),
                );
            }

            // 新增 500 个文件
            for (let i = 0; i < 500; i++) {
                current.push(
                    document(`new-file-${i}.ts`),
                );
            }

            const diff = computeIndexDiff(
                previous,
                current,
            );

            expect(diff.deleted).toHaveLength(1000);
            expect(diff.modified).toHaveLength(2000);
            expect(diff.unchanged).toHaveLength(7000);
            expect(diff.added).toHaveLength(500);

            expect(current).toHaveLength(9500);

            expect(diff.deleted[0])
                .toBe('file-0.ts');

            expect(diff.modified[0]?.id)
                .toBe('file-1000.ts');

            expect(diff.unchanged[0])
                .toBe('file-3000.ts');

            expect(diff.added[0]?.id)
                .toBe('new-file-0.ts');
        });
    });
});
