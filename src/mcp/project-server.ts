import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';

function createServer() {
    const server = new McpServer({
        name: 'project-info',
        version: '1.0.0',
    });

    server.registerTool(
        'get_project_info',
        {
            description:
                'Get package.json information for dev-agent.',

            inputSchema: z.object({
                section: z.enum([
                    'basic',
                    'dependencies',
                    'scripts',
                ]),
            }),
        },
        async ({ section }) => {
            const content = await readFile(
                resolve('package.json'),
                'utf8'
            );

            const pkg = JSON.parse(content);

            let result: unknown;

            switch (section) {
                case 'basic':
                    result = {
                        name: pkg.name,
                        version: pkg.version,
                        type: pkg.type,
                    };
                    break;

                case 'dependencies':
                    result = {
                        dependencies: pkg.dependencies ?? {},
                        devDependencies: pkg.devDependencies ?? {},
                    };
                    break;

                case 'scripts':
                    result = pkg.scripts ?? {};
                    break;
            }

            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify(result),
                    },
                ],
            };
        }
    );

    return server;
}

void serveStdio(createServer);