import { z } from 'zod';

import { defineTool } from './define-tool';

import type { SkillRegistry } from '../../skills/loader';

export function createLoadSkillTool(
    skills: SkillRegistry
) {
    return defineTool({
        name: 'load_skill',

        description:
            'Load detailed instructions for a skill. ' +
            'Call this before performing a task matching ' +
            'one of the available skills.',

        parameters: z.strictObject({
            name: z.string().min(1),
        }),

        permission: 'allow',
        readOnly: true,


        async execute(args, { signal } = {}) {
            signal?.throwIfAborted();

            const instructions = await skills.load(
                args.name
            );

            signal?.throwIfAborted();

            return {
                name: args.name,
                instructions,
            };
        },
    });
}