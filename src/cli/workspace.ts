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
    readonly rag?: boolean;
    readonly rebuild?: boolean;
}

export async function resolveFileToolOptions(
    args: string[],
    defaults?: { workspace: string; fileAccess: FileAccessMode },
): Promise<FileToolOptions> {
    const { values } = parseArgs({
        args,
        options: {
            'read-only': { type: 'boolean' },
            rag: { type: 'boolean' },
            'no-rag': { type: 'boolean' },
            rebuild: { type: 'boolean' },
            workspace: { type: 'string', multiple: true },
            'allow-create-file': { type: 'boolean', default: false },
            'allow-write': { type: 'boolean', default: false },
        },
    });

    if (values.workspace && values.workspace.length > 1) {
        throw new Error('Specify --workspace only once');
    }

    const workspace = await createWorkspace(
        values.workspace?.[0] ?? defaults?.workspace ?? process.cwd()
    );

    let mode: FileAccessMode = defaults?.fileAccess ?? 'read';

    if (values['read-only']) {
        mode = 'read';
    } else if (values['allow-write']) {
        mode = 'write';
    } else if (values['allow-create-file']) {
        mode = 'create';
    }

    if (values['no-rag'] && (values.rag || values.rebuild)) throw new Error('Conflicting RAG flags');
    return { workspace, mode,
        ...(values['no-rag'] ? { rag: false } : values.rag || values.rebuild ? { rag: true } : {}),
        ...(values.rebuild ? { rebuild: true } : {}),
    };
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
