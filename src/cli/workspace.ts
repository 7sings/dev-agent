import { parseArgs } from 'node:util';
import {
    createWorkspace,
    type Workspace,
    type FileAccessMode,
} from '../core/workspace.js';
import type { WorkspaceToolOptions } from '../tools/builtins.js';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { EditHistory } from '../core/edit-history.js';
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
    const { workspace, mode } = options;
    if (mode !== 'write') return { workspace, mode };

    const home = homedir();
    if (!isAbsolute(home)) throw new Error('Expected an absolute home directory.');
    const workspaceId = createHash('sha256').update(workspace.root).digest('hex');
    const storageRoot = join(await realpath(home), '.dev-agent', 'workspaces', workspaceId);
    const snapshotStore = await FileSnapshotStore.create(join(storageRoot, 'snapshots'));
    const editHistory = new EditHistory(join(storageRoot, 'edits.sqlite'));
    return { workspace, mode, snapshotStore, editHistory };
}
