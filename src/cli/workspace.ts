import { parseArgs } from 'node:util';
import { createWorkspace } from '../core/workspace.js';
import type { WorkspaceToolOptions } from '../tools/builtins.js';

export async function resolveFileToolOptions(args: string[]): Promise<WorkspaceToolOptions> {
    const { values } = parseArgs({
        args,
        options: {
            workspace: { type: 'string', multiple: true },
            'allow-create-file': { type: 'boolean', default: false },
        },
    });
    if (values.workspace && values.workspace.length > 1) {
        throw new Error('Specify --workspace only once');
    }
    const workspace = await createWorkspace(values.workspace?.[0] ?? process.cwd());
    return { workspace, allowCreateFile: values['allow-create-file'] };
}
