import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { setTimeout } from 'node:timers/promises';


function createServer() {
    const server = new McpServer({
        name: 'mcp-cancel-server',
        version: '1.0.0',
    });

    const status = {
        started: 0,
        completed: 0,
        cancelled: 0,
    };

    server.registerTool(
        'slow_task',
        {
            description:
                'test slow task cancelled',

            inputSchema: z.object({
            }),
        },
        async (_, ctx) => {
            status.started++;
            const { signal } = ctx.mcpReq
            try {
                await setTimeout(10000, undefined, {
                    signal,
                });

                status.completed++;
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: 'Task completed successfully',
                        },
                    ],
                };
                // 返回正常结果
            } catch (error) {
                // TODO：判断是否发生取消
                // TODO：更新 cancelled
                if (signal.aborted) {
                    status.cancelled++;

                }
                throw error;
            }


        }
    );

    server.registerTool(
        'get_status',
        {
            description:
                'get the status of slow task',

            inputSchema: z.object({
            }),
        },
        async (_, ctx) => {
            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify(status),
                    },
                ],
            };


        }
    );

    return server;
}

void serveStdio(createServer);