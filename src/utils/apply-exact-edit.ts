/**
- 拒绝空 oldString。
- 拒绝新旧内容完全相同。
- 拒绝找不到匹配内容。
- 拒绝多处匹配，包括重叠匹配。
- 允许 newString 为空，即删除指定内容。
- 保留原始文件其他部分的换行符和空白字符。
- 不产生任何文件系统副作用。
 * @param original 
 * @param oldString 
 * @param newString 
 */
export function applyExactEdit(
    original: string,
    oldString: string,
    newString: string,
): string {
    // 由你实现
    if (!oldString) {
        throw new Error('The old string is empty!');
    }

    if (oldString === newString) {
        throw new Error('No changes: oldString and newString are identical.');
    }
    const index = original.indexOf(oldString);

    if (index === -1) {
        throw new Error(`The target string: ${oldString} is not found!`);
    }
    const lastIndex = original.lastIndexOf(oldString);
    if (index !== lastIndex) {
        throw new Error(`Multiple target string is found in original file!`);
    }
    return original.slice(0, index)
        + newString
        + original.slice(index + oldString.length);
}