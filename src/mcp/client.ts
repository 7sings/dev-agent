import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { z } from 'zod';

export const mcpServerConfigSchema = z.strictObject({
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).optional(),
    cwd: z.string().optional(),
    allowedTools: z.array(z.string().regex(/\S+/)).default([]).refine(items => new Set(items).size === items.length, {
        message: 'repeated tool name is not allowed!'
    })
});

export type McpServerConfig = z.output<
    typeof mcpServerConfigSchema
>;

export async function connectMcp(
    config: McpServerConfig
): Promise<Client> {
    const client = new Client({
        name: 'dev-agent',
        version: '1.0.0',
    });

    const transport = new StdioClientTransport({
        command: config.command,
        args: config.args,
        env: config.env,
        cwd: config.cwd,
    });

    try {
        await client.connect(transport);
        return client;
    } catch (error) {
        await client.close().catch(() => { });
        throw error;
    }
}