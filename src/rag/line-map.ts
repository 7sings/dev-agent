export function buildLineStarts(
    content: string,
): number[] {
    // TODO: 构建每一行的起始偏移量
    const lineStarts: number[] = [0];

    let i = 0;
    while (i < content.length) {
        const char = content[i];
        if (char === '\r') {
            if (content[i + 1] === '\n') {
                i++;
            }

            lineStarts.push(i + 1);
        } else if (char === '\n') {
            lineStarts.push(i + 1);
        }


        i++;
    }

    return lineStarts;

}

export function offsetToLine(
    lineStarts: readonly number[],
    offset: number,
): number {
    if (lineStarts.length === 0) {
        throw new Error('Line starts cannot be empty');
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new Error('Invalid offset');
    }
    const n = lineStarts.length;

    let left = 0, right = n - 1;

    while (left <= right) {
        const mid = left + Math.floor((right - left) / 2);
        if (lineStarts[mid]! <= offset) {
            left = mid + 1;
        } else {
            right = mid - 1;
        }
    }
    return left;

}