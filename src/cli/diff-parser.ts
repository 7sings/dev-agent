import { parsePatch } from 'diff';

export interface DiffRow {
    readonly kind: 'add' | 'remove' | 'context' | 'meta';
    readonly oldLine?: number;
    readonly newLine?: number;
    readonly content: string;
}

export function parseDiff(diff: string) {
    const patches = parsePatch(diff);
    const patch = patches[0];
    if (patches.length !== 1 || !patch?.hunks.length) throw new Error('Expected one file patch');

    let added = 0;
    let removed = 0;
    const hunks = patch.hunks.map(hunk => {
        let oldLine = hunk.oldStart;
        let newLine = hunk.newStart;
        const rows = hunk.lines.map((line): DiffRow => {
            const content = line.slice(1);
            switch (line[0]) {
                case '+':
                    added++;
                    return { kind: 'add', newLine: newLine++, content };
                case '-':
                    removed++;
                    return { kind: 'remove', oldLine: oldLine++, content };
                case ' ':
                    return { kind: 'context', oldLine: oldLine++, newLine: newLine++, content };
                case '\\':
                    return { kind: 'meta', content: line };
                default:
                    throw new Error('Unrecognized diff row');
            }
        });
        if (oldLine !== hunk.oldStart + hunk.oldLines || newLine !== hunk.newStart + hunk.newLines) {
            throw new Error('Incomplete diff hunk');
        }
        return rows;
    });
    return { hunks, added, removed };
}
