import assert from 'node:assert/strict';
import {
    mkdtemp,
    mkdir,
    writeFile,
    rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { PluginManager } from '../plugins/manager';
import {
    discoverPlugins,
    selectEnabledPlugins,
} from '../plugins/discovery';
import { loadPluginConfig } from '../plugins/config';
import { ToolRegistry } from '../tools/registry';
import { SkillRegistry } from '../../skills/loader';
import { getCurrentTimeTool } from '../tools/get-current-time';

const root = await mkdtemp(
    join(tmpdir(), 'dev-agent-plugin-')
);

const pluginsDir = join(root, 'plugins');
const configPath = join(root, 'plugins.json');
const hostSkills = join(root, 'host-skills');

const manager = new PluginManager();
const registry = new ToolRegistry();
const skills = new SkillRegistry();

let passed = 0;
let failed = 0;

async function test(
    name: string,
    fn: () => Promise<void>
) {
    const start = performance.now();

    try {
        await fn();
        passed++;

        console.log(
            `✅ ${name} (${(performance.now() - start).toFixed(1)}ms)`
        );
    } catch (error) {
        failed++;
        console.error(`❌ ${name}`, error);
    }
}

async function createSkill(
    parent: string,
    name: string,
    description: string
) {
    const dir = join(parent, name);

    await mkdir(dir, { recursive: true });

    await writeFile(
        join(dir, 'SKILL.md'),
        `---
name: ${name}
description: ${description}
---
Follow the ${name} workflow.
`
    );
}

async function createFixtures() {
    const pluginDir = join(pluginsDir, 'demo');
    const pluginSkills = join(pluginDir, 'skills');

    await mkdir(pluginDir, { recursive: true });

    // 本地最小 MCP Server，使用 stdio JSON-RPC。
    const serverPath = join(pluginDir, 'server.cjs');

    await writeFile(serverPath, `
const readline = require('node:readline');

const rl = readline.createInterface({
    input: process.stdin
});

rl.on('line', line => {
    const req = JSON.parse(line);

    if (req.id === undefined) return;

    let result;

    switch (req.method) {
        case 'initialize':
            result = {
                protocolVersion: req.params.protocolVersion,
                capabilities: { tools: {} },
                serverInfo: {
                    name: 'plugin-test-server',
                    version: '1.0.0'
                }
            };
            break;

        case 'tools/list':
            result = {
                tools: [{
                    name: 'echo',
                    description: 'Echo test input',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            text: { type: 'string' }
                        },
                        required: ['text']
                    }
                }]
            };
            break;

        case 'tools/call':
            result = {
                content: [{
                    type: 'text',
                    text: req.params.arguments.text
                }]
            };
            break;

        default:
            result = {};
    }

    process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: req.id,
        result
    }) + '\\n');
});
`);

    await writeFile(
        join(pluginDir, 'plugin.json'),
        JSON.stringify({
            name: 'demo',
            version: '1.0.0',
            description: 'Integration test plugin',
            mcp: 'mcp.json',
            skills: 'skills',
        })
    );

    await writeFile(
        join(pluginDir, 'mcp.json'),
        JSON.stringify({
            mcpServers: {
                demo: {
                    command: process.execPath,
                    args: [serverPath],
                    allowedTools: ['echo'],
                },
            },
        })
    );

    await createSkill(
        pluginSkills,
        'plugin-only',
        'Plugin exclusive skill'
    );

    await createSkill(
        pluginSkills,
        'shared-review',
        'Plugin review skill'
    );

    await createSkill(
        hostSkills,
        'shared-review',
        'Host review skill'
    );

    await writeFile(
        configPath,
        JSON.stringify({
            enabledPlugins: ['demo'],
        })
    );
}

async function getEnabledPlugins() {
    const config = await loadPluginConfig(configPath);
    const discovered = await discoverPlugins(pluginsDir);

    return selectEnabledPlugins(
        discovered,
        config.enabledPlugins
    );
}

const hostRoots = [{ path: hostSkills }];

try {
    await createFixtures();

    registry.register(getCurrentTimeTool);

    const initialTools = registry.getTools()
        .map(tool => tool.name);

    await test('01 - Default disabled config', async () => {
        const config = await loadPluginConfig(
            join(root, 'missing.json')
        );

        assert.deepEqual(config.enabledPlugins, []);
    });

    await test('02 - Discovery and selection', async () => {
        const plugins = await getEnabledPlugins();

        assert.equal(plugins.length, 1);
        assert.equal(plugins[0]?.manifest.name, 'demo');
        assert.ok(plugins[0]?.mcpConfigPath);
        assert.ok(plugins[0]?.skillsPath);
    });

    await test('03 - Real MCP registration and execution', async () => {
        await manager.initialize(
            await getEnabledPlugins(),
            registry,
            skills,
            hostRoots
        );

        try {
            const addedTools = registry.getTools()
                .filter(tool =>
                    !initialTools.includes(tool.name)
                );

            assert.equal(addedTools.length, 1);

            const tool = addedTools[0]!;

            const result = await registry.execute(
                tool.name,
                { text: 'plugin-integration-ok' }
            );

            assert.ok(
                JSON.stringify(result)
                    .includes('plugin-integration-ok')
            );
        } finally {
            await manager.close();
        }

        assert.deepEqual(
            registry.getTools().map(tool => tool.name),
            initialTools
        );
    });

    await test('04 - Skill loading and host priority', async () => {
        await manager.initialize(
            await getEnabledPlugins(),
            registry,
            skills,
            hostRoots
        );

        try {
            const list = skills.list();

            assert.ok(
                list.some(skill =>
                    skill.name === 'plugin-only'
                )
            );

            const shared = list.find(
                skill => skill.name === 'shared-review'
            );

            assert.equal(
                shared?.description,
                'Host review skill'
            );
        } finally {
            await manager.close();
        }
    });

    await test('05 - Refresh retains plugin roots', async () => {
        await manager.initialize(
            await getEnabledPlugins(),
            registry,
            skills,
            hostRoots
        );

        try {
            await createSkill(
                join(pluginsDir, 'demo', 'skills'),
                'new-plugin-skill',
                'New plugin skill'
            );

            await skills.refresh();

            assert.ok(
                skills.list().some(skill =>
                    skill.name === 'new-plugin-skill'
                )
            );
        } finally {
            await manager.close();
        }
    });

    await test('06 - Real rollback on skill discovery failure', async () => {
        const previousSkills = skills.list();

        await assert.rejects(
            manager.initialize(
                await getEnabledPlugins(),
                registry,
                skills,
                [{
                    path: join(root, 'missing-required-root'),
                }]
            )
        );

        assert.deepEqual(
            registry.getTools().map(tool => tool.name),
            initialTools
        );

        assert.deepEqual(skills.list(), previousSkills);
    });

    await test('07 - Retry after rollback', async () => {
        await manager.initialize(
            await getEnabledPlugins(),
            registry,
            skills,
            hostRoots
        );

        try {
            assert.equal(
                registry.getTools().length,
                initialTools.length + 1
            );
        } finally {
            await manager.close();
        }

        assert.deepEqual(
            registry.getTools().map(tool => tool.name),
            initialTools
        );
    });

    await test('08 - Disabled plugins stay inactive', async () => {
        await manager.initialize(
            [],
            registry,
            skills,
            hostRoots
        );

        try {
            assert.deepEqual(
                registry.getTools().map(tool => tool.name),
                initialTools
            );

            assert.ok(
                !skills.list().some(skill =>
                    skill.name === 'plugin-only'
                )
            );

            assert.ok(
                skills.list().some(skill =>
                    skill.name === 'shared-review'
                )
            );
        } finally {
            await manager.close();
        }
    });
} finally {
    await manager.close();
    await rm(root, { recursive: true, force: true });
}

console.log('\n==============================');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log('==============================');

process.exitCode = failed > 0 ? 1 : 0;