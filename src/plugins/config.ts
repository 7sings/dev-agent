import { readFile } from 'node:fs/promises';

import { z } from 'zod';
import { pluginNameSchema } from './manifest';

export const pluginConfigSchema = z.strictObject({
    // TODO: enabledPlugins
    enabledPlugins: z.array(pluginNameSchema).default([])
        .refine((plugins => (new Set(plugins)).size === plugins.length), { message: 'Duplicate plugin names are not allowed' })
});

export type PluginConfig = z.output<
    typeof pluginConfigSchema
>;

export async function loadPluginConfig(
    configPath: string
): Promise<PluginConfig> {
    let raw: string;

    try {
        raw = await readFile(configPath, 'utf8');
    } catch (error) {
        if (
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            error.code === 'ENOENT'
        ) {
            return pluginConfigSchema.parse({});
        }

        throw error;
    }

    const data: unknown = JSON.parse(raw);

    return pluginConfigSchema.parse(data);
}