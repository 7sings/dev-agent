import { parseArgs } from 'node:util';
import {
    createWorkspace,
    type Workspace,
    type FileAccessMode,
} from '../core/workspace.js';
import type { WorkspaceToolOptions } from '../tools/builtins.js';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { FileSnapshotStore } from '../core/snapshot-store.js';

export interface FileToolOptions {
    readonly workspace: Workspace;
    readonly mode: FileAccessMode;
}

export async function resolveFileToolOptions(
    args: string[],
): Promise<FileToolOptions> {
    const { values } = parseArgs({
        args,
        options: {
            workspace: { type: 'string', multiple: true },
            'allow-create-file': { type: 'boolean', default: false },
            'allow-write': { type: 'boolean', default: false },
        },
    });

    if (values.workspace && values.workspace.length > 1) {
        throw new Error('Specify --workspace only once');
    }

    const workspace = await createWorkspace(
        values.workspace?.[0] ?? process.cwd()
    );

    let mode: FileAccessMode = 'read';

    if (values['allow-write']) {
        mode = 'write';
    } else if (values['allow-create-file']) {
        mode = 'create';
    }

    return { workspace, mode };
}

export async function createWorkspaceToolOptions(
    options: FileToolOptions,
): Promise<WorkspaceToolOptions> {
    // 1. 非 write 模式直接返回
    if (options.mode !== 'write') {
        return {
            mode: options.mode,
            workspace: options.workspace
        };
    }
    // 2. 使用 workspace.root 计算 workspaceId
    const workspaceId = createHash('sha256').update(options.workspace.root).digest('hex');
    // 3. 构造快照存储路径
    // ~/.dev-agent/workspaces/<workspaceId>/snapshots
    const storePath = path.join(homedir(), '.dev-agent', 'workspaces', workspaceId, 'snapshots');
    // 4. 初始化 FileSnapshotStore
    const snapshotStore = await FileSnapshotStore.create(storePath);
    // 5. 返回完整的工具配置
    return {
        mode: options.mode,
        snapshotStore,
        workspace: options.workspace
    }
}