import { createTwoFilesPatch } from 'diff';

export function createEditDiff(
    relativePath: string,
    original: string,
    modified: string,
): string {
    return createTwoFilesPatch(
        'a/' + relativePath,
        'b/' + relativePath,
        original,
        modified,
        undefined,
        undefined,
        { context: 3 },
    );

}