import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Client } from '@modelcontextprotocol/client';
import { ToolRegistry } from '../tools/registry';


type McpManagerState =
    | 'idle'
    | 'initializing'
    | 'ready'
    | 'closing';
import {
    connectMcp,
    mcpServerConfigSchema,
} from './client';

import { registerMcpTools } from './adapter';
import type { Tool } from '../tools/types';

const configSchema = z.strictObject({
    mcpServers: z.record(
        z.string().regex(/^[a-zA-Z0-9_-]+$/),
        mcpServerConfigSchema
    ),
});

export class McpManager {
    constructor(private readonly agentRoot?: string) {}

    private readonly clients = new Map<string, Client>();
    private state: McpManagerState = 'idle';
    private registry?: ToolRegistry;
    private registeredTools: Tool[] = [];
    private closingPromise?: Promise<void>;
    async initialize(
        configPath: string,
        registry: ToolRegistry,
    ): Promise<void> {
        if (this.state !== 'idle') {
            throw new Error(`Cannot initialize in state: ${this.state}`);
        }

        this.state = 'initializing';


        try {
            const stagingRegistry = new ToolRegistry();

            const raw = await readFile(configPath, 'utf8');

            const { mcpServers } = configSchema.parse(
                JSON.parse(raw)
            );
            for (const [name, config] of Object.entries(
                mcpServers
            )) {
                const client = await connectMcp(this.agentRoot
                    ? { ...config, cwd: resolve(this.agentRoot, config.cwd ?? '.') }
                    : config);

                this.clients.set(name, client);
                await registerMcpTools(
                    client,
                    stagingRegistry,
                    name,
                    config.allowedTools
                );

                console.log(`[MCP] Connected: ${name}`);
            }
            const tools = stagingRegistry.getTools();

            registry.registerBatch(tools);
            this.registry = registry;
            this.registeredTools = tools;
            this.state = 'ready';

        } catch (error) {
            await this.closeClients();
            this.state = 'idle';
            throw error;
        }
    }

    private async performClose() {
        try {
            this.state = 'closing';
            for (const tool of this.registeredTools) {
                if (this.registry?.get(tool.name) === tool) {
                    this.registry.unregister(tool.name);
                }
            }
            await this.closeClients();
        } finally {
            this.registry = undefined;
            this.registeredTools = [];
            this.closingPromise = undefined;
            this.state = 'idle';

        }
    }

    async close() {
        if (this.state === 'idle') {
            return;
        }

        if (this.state === 'initializing') {
            throw new Error(`Cannot close in state: ${this.state}`);

        }

        if (this.state === 'closing') {
            return this.closingPromise;
        }
        this.state = 'closing'
        this.closingPromise = Promise.resolve().then(
            () => this.performClose()
        );
        return this.closingPromise;
    }

    private async closeClients(): Promise<void> {
        const clients = [...this.clients.values()];

        this.clients.clear();

        await Promise.allSettled(
            clients.map(async client => client.close())
        );
    }
}