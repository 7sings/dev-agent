import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Client } from '@modelcontextprotocol/client';
import type { ToolRegistry } from '../tools/registry';

import {
    connectMcp,
    mcpServerConfigSchema,
} from './client';

import { registerMcpTools } from './adapter';

const configSchema = z.strictObject({
    mcpServers: z.record(
        z.string().regex(/^[a-zA-Z0-9_-]+$/),
        mcpServerConfigSchema
    ),
});

export class McpManager {
    private readonly clients = new Map<string, Client>();

    async initialize(
        configPath: string,
        registry: ToolRegistry
    ): Promise<void> {
        const raw = await readFile(configPath, 'utf8');

        const { mcpServers } = configSchema.parse(
            JSON.parse(raw)
        );

        try {
            for (const [name, config] of Object.entries(
                mcpServers
            )) {
                const client = await connectMcp(config);

                this.clients.set(name, client);

                await registerMcpTools(
                    client,
                    registry,
                    name
                );

                console.log(`[MCP] Connected: ${name}`);
            }
        } catch (error) {
            await this.close();
            throw error;
        }
    }

    async close(): Promise<void> {
        const clients = [...this.clients.values()];

        this.clients.clear();

        await Promise.allSettled(
            clients.map(client => client.close())
        );
    }
}