import type { Client } from '@modelcontextprotocol/client';

import type { Tool, ToolPermission } from '../tools/types';
import type { ToolRegistry } from '../tools/registry';



import { z } from 'zod';

const argumentsSchema = z.record(
    z.string(),
    z.unknown()
);

export async function registerMcpTools(
    client: Client,
    registry: ToolRegistry,
    serverName: string,
    allowedTools: readonly string[],
    permission: ToolPermission = 'allow',
): Promise<void> {
    if (allowedTools.length === 0) {
        return;
    }
    const { tools } = await client.listTools();
    const availableTools = new Set(tools.map(tool => tool.name));



    // 校验白名单中的工具是否全部存在
    for (const tool of allowedTools) {
        if (!availableTools.has(tool)) {
            throw new Error(`AllowedTools contains invalid tool: mcp_${serverName}_${tool}!`);
        }
    }
    const preparedTools: Tool[] = [];
    const allowedToolsUnique = new Set(allowedTools);
    for (const remoteTool of tools) {
        if (!allowedToolsUnique.has(remoteTool.name)) {
            continue;
        }

        const name = `mcp_${serverName}_${remoteTool.name}`;
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) {
            throw new Error(`tool name ${name} is unavailable!`);
        }
        const tool: Tool = {
            name,
            permission,

            schema: {
                type: 'function',
                function: {
                    name,
                    description:
                        remoteTool.description ?? name,
                    parameters: remoteTool.inputSchema,
                },
            },

            async execute(args, { signal } = {}) {
                signal?.throwIfAborted();

                const safeArgs = argumentsSchema.parse(args);

                try {
                    const result = await client.callTool(
                        {
                            name: remoteTool.name,
                            arguments: safeArgs,
                        },
                        { signal }
                    );

                    signal?.throwIfAborted();

                    if (result.isError) {
                        throw new Error(
                            JSON.stringify(result.content)
                        );
                    }

                    return result.content;
                } catch (error) {
                    signal?.throwIfAborted();
                    throw error;
                }
            }
        };

        preparedTools.push(tool);
    }

    registry.registerBatch(preparedTools);
}