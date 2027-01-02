import type { Interface } from 'node:readline/promises';
import { stdout } from 'node:process';
import { rollbackEdit } from '../core/rollback.js';
import type { WorkspaceToolOptions } from '../tools/builtins.js';
import { escapeTerminalField, escapeTerminalText } from './terminal-text.js';

export async function runRollbackCommand(
    command: string, options: WorkspaceToolOptions, rl: Interface, signal: AbortSignal,
) {
    if (options.mode !== 'write' || !options.editHistory) {
        return '回滚需要 --allow-write 模式。';
    }
    const match = /^\/rollback\s+([1-9]\d*)$/.exec(command);
    const id = match ? Number(match[1]) : undefined;
    if (command !== '/undo' && !Number.isSafeInteger(id)) {
        return '用法：/undo 或 /rollback <正整数 ID>，用 /edits 查询记录。';
    }
    const result = await rollbackEdit(options.workspace, options.editHistory, options.snapshotStore,
        id, async preview => {
            const { id, filePath, diff, currentMode, restoredMode } = preview;
            stdout.write(`撤销 #${id}  ${escapeTerminalField(filePath)}  ` +
                `0o${currentMode.toString(8)} → 0o${restoredMode.toString(8)}\n`);
            stdout.write(escapeTerminalText(diff) + '\n');
            const answer = await rl.question('[y] 确认回滚  [n] 取消 > ', { signal });
            return answer.trim().toLowerCase() === 'y';
        }, signal);
    if (result.status === 'rejected') return '已取消回滚，文件未改动。';
    if (result.status === 'unrecorded') return '文件已恢复，但历史提交失败，请核对文件，勿重复操作。';
    return `已撤销 #${result.id}，文件已恢复到该次编辑之前。`;
}
