import type { Client } from '@modelcontextprotocol/client';

import type { Tool } from '../tools/types';
import type { ToolRegistry } from '../tools/registry';



import { z } from 'zod';

const argumentsSchema = z.record(
    z.string(),
    z.unknown()
);

export async function registerMcpTools(
    client: Client,
    registry: ToolRegistry,
    serverName: string

): Promise<void> {
    const { tools } = await client.listTools();

    for (const remoteTool of tools) {
        const name = `mcp_${serverName}_${remoteTool.name}`;

        const tool: Tool = {
            name,

            schema: {
                type: 'function',
                function: {
                    name,
                    description:
                        remoteTool.description ?? name,
                    parameters: remoteTool.inputSchema,
                },
            },

            async execute(args, signal) {
                signal?.throwIfAborted();

                const safeArgs =
                    argumentsSchema.parse(args);

                const result = await client.callTool({
                    name: remoteTool.name,
                    arguments: safeArgs,
                });

                signal?.throwIfAborted();

                if (result.isError) {
                    throw new Error(
                        JSON.stringify(result.content)
                    );
                }

                return result.content;
            },
        };

        registry.register(tool);
    }
}