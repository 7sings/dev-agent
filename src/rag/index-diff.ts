import type {
    IndexedDocument,
    CodeDocument,
    IndexDiff,
} from './types.js';

export function computeIndexDiff(
    previous: readonly IndexedDocument[],
    current: readonly CodeDocument[],
): IndexDiff {

    // TODO 1: 构建旧索引映射
    const previousMap = new Map<string, string>();
    for (const doc of previous) {
        if (previousMap.has(doc.id)) {
            throw new Error(`Duplicate previous document ID: ${doc.id}`);
        }
        previousMap.set(doc.id, doc.contentHash);
    }
    const diff: IndexDiff = {
        added: [],
        modified: [],
        unchanged: [],
        deleted: []
    }
    // TODO 2: 遍历当前文档，判断新增、修改、不变
    const seenIds = new Set<string>();
    for (const doc of current) {
        if (seenIds.has(doc.id)) {
            throw new Error(`Duplicate current document ID: ${doc.id}`);
        }
        seenIds.add(doc.id);
        const hash = previousMap.get(doc.id);
        // 新增
        if (hash === undefined) {
            diff.added.push(doc);
            continue;
        }
        // 修改
        if (hash !== doc.contentHash) {
            diff.modified.push(doc)
        } else {
            diff.unchanged.push(doc.id);
        }
        previousMap.delete(doc.id);
    }
    // TODO 3: 找出已删除的文档
    for (const id of previousMap.keys()) {
        diff.deleted.push(id);
    }

    // TODO 4: 返回 Diff
    return diff;
}