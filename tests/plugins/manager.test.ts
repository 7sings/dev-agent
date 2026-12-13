import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import { PluginManager } from '../../src/plugins/manager';
import { McpManager } from '../../src/mcp/manager';
import { ToolRegistry } from '../../src/tools/registry';
import { SkillRegistry } from '../../skills/loader';

import type { PluginInfo } from '../../src/plugins/manifest';
import type { SkillRoot } from '../../skills/loader';

function createPlugin(
    name: string,
    capabilities = {
        mcp: true,
        skills: true,
    }
): PluginInfo {
    return {
        manifest: {
            name,
            version: '1.0.0',
            description: `${name} plugin`,
            mcp: capabilities.mcp
                ? 'mcp.json'
                : undefined,
            skills: capabilities.skills
                ? 'skills'
                : undefined,
        },
        rootPath: `/plugins/${name}`,
        mcpConfigPath: capabilities.mcp
            ? `/plugins/${name}/mcp.json`
            : undefined,
        skillsPath: capabilities.skills
            ? `/plugins/${name}/skills`
            : undefined,
    };
}

function deferred() {
    let resolve!: () => void;
    let reject!: (reason: unknown) => void;

    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

describe('PluginManager', () => {
    let manager: PluginManager;
    let registry: ToolRegistry;
    let skills: SkillRegistry;
    let hostRoots: SkillRoot[];

    beforeEach(() => {
        manager = new PluginManager();
        registry = new ToolRegistry();
        skills = new SkillRegistry();

        hostRoots = [
            { path: '/user/skills', optional: true },
            { path: '/project/skills' },
        ];

        vi.spyOn(McpManager.prototype, 'initialize')
            .mockResolvedValue(undefined);

        vi.spyOn(McpManager.prototype, 'close')
            .mockResolvedValue(undefined);

        vi.spyOn(skills, 'discover')
            .mockResolvedValue(undefined);
    });

    afterEach(async () => {
        try {
            await manager.close();
        } finally {
            vi.restoreAllMocks();
        }
    });

    describe('initialization', () => {
        it('initializes an MCP-only plugin', async () => {
            const plugin = createPlugin('browser', {
                mcp: true,
                skills: false,
            });

            await manager.initialize(
                [plugin], registry, skills, hostRoots
            );

            expect(McpManager.prototype.initialize)
                .toHaveBeenCalledExactlyOnceWith(
                    '/plugins/browser/mcp.json',
                    registry
                );

            expect(skills.discover)
                .toHaveBeenCalledExactlyOnceWith(hostRoots);
        });

        it('initializes a skills-only plugin', async () => {
            const plugin = createPlugin('frontend', {
                mcp: false,
                skills: true,
            });

            await manager.initialize(
                [plugin], registry, skills, hostRoots
            );

            expect(McpManager.prototype.initialize)
                .not.toHaveBeenCalled();

            expect(skills.discover)
                .toHaveBeenCalledExactlyOnceWith([
                    { path: '/plugins/frontend/skills' },
                    ...hostRoots,
                ]);
        });

        it('initializes a plugin with both capabilities', async () => {
            await manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            expect(McpManager.prototype.initialize)
                .toHaveBeenCalledTimes(1);

            expect(skills.discover)
                .toHaveBeenCalledExactlyOnceWith([
                    { path: '/plugins/browser/skills' },
                    ...hostRoots,
                ]);
        });

        it('uses independent MCP managers', async () => {
            await manager.initialize(
                [
                    createPlugin('browser'),
                    createPlugin('github'),
                ],
                registry,
                skills,
                hostRoots
            );

            const contexts = vi.mocked(
                McpManager.prototype.initialize
            ).mock.contexts;

            expect(contexts).toHaveLength(2);
            expect(contexts[0]).not.toBe(contexts[1]);
        });

        it('preserves enabled plugin order', async () => {
            await manager.initialize(
                [
                    createPlugin('github'),
                    createPlugin('browser'),
                ],
                registry,
                skills,
                hostRoots
            );

            expect(McpManager.prototype.initialize)
                .toHaveBeenNthCalledWith(
                    1,
                    '/plugins/github/mcp.json',
                    registry
                );

            expect(McpManager.prototype.initialize)
                .toHaveBeenNthCalledWith(
                    2,
                    '/plugins/browser/mcp.json',
                    registry
                );

            expect(skills.discover)
                .toHaveBeenCalledExactlyOnceWith([
                    { path: '/plugins/github/skills' },
                    { path: '/plugins/browser/skills' },
                    ...hostRoots,
                ]);
        });

        it('loads host skills without enabled plugins', async () => {
            await manager.initialize(
                [], registry, skills, hostRoots
            );

            expect(McpManager.prototype.initialize)
                .not.toHaveBeenCalled();

            expect(skills.discover)
                .toHaveBeenCalledExactlyOnceWith(hostRoots);
        });

        it('discovers skills only after MCP initialization', async () => {
            const gate = deferred();

            vi.mocked(McpManager.prototype.initialize)
                .mockReturnValueOnce(gate.promise);

            const pending = manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            expect(skills.discover).not.toHaveBeenCalled();

            gate.resolve();
            await pending;

            expect(skills.discover)
                .toHaveBeenCalledTimes(1);
        });
    });

    describe('rollback', () => {
        it('propagates the first MCP initialization failure', async () => {
            const error = new Error('MCP failed');

            vi.mocked(McpManager.prototype.initialize)
                .mockRejectedValueOnce(error);

            await expect(
                manager.initialize(
                    [createPlugin('browser')],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toBe(error);

            expect(McpManager.prototype.close)
                .not.toHaveBeenCalled();

            expect(skills.discover).not.toHaveBeenCalled();
        });

        it('rolls back previously initialized managers', async () => {
            const error = new Error('Second MCP failed');

            vi.mocked(McpManager.prototype.initialize)
                .mockResolvedValueOnce(undefined)
                .mockRejectedValueOnce(error);

            await expect(
                manager.initialize(
                    [
                        createPlugin('browser'),
                        createPlugin('github'),
                    ],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toBe(error);

            expect(McpManager.prototype.close)
                .toHaveBeenCalledTimes(1);

            const initialized = vi.mocked(
                McpManager.prototype.initialize
            ).mock.contexts;

            const closed = vi.mocked(
                McpManager.prototype.close
            ).mock.contexts;

            expect(closed[0]).toBe(initialized[0]);
            expect(skills.discover).not.toHaveBeenCalled();
        });

        it('stops initialization after a plugin fails', async () => {
            vi.mocked(McpManager.prototype.initialize)
                .mockRejectedValueOnce(new Error('Failed'));

            await expect(
                manager.initialize(
                    [
                        createPlugin('browser'),
                        createPlugin('github'),
                        createPlugin('frontend'),
                    ],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toThrow('Failed');

            expect(McpManager.prototype.initialize)
                .toHaveBeenCalledTimes(1);
        });

        it('rolls back all MCP managers if skill discovery fails', async () => {
            const error = new Error('Skill discovery failed');

            vi.mocked(skills.discover)
                .mockRejectedValueOnce(error);

            await expect(
                manager.initialize(
                    [
                        createPlugin('browser'),
                        createPlugin('github'),
                    ],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toBe(error);

            expect(McpManager.prototype.close)
                .toHaveBeenCalledTimes(2);
        });

        it('preserves the original error if cleanup fails', async () => {
            const error = new Error('Discovery failed');

            vi.mocked(skills.discover)
                .mockRejectedValueOnce(error);

            vi.mocked(McpManager.prototype.close)
                .mockRejectedValueOnce(
                    new Error('Cleanup failed')
                );

            await expect(
                manager.initialize(
                    [
                        createPlugin('browser'),
                        createPlugin('github'),
                    ],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toBe(error);

            expect(McpManager.prototype.close)
                .toHaveBeenCalledTimes(2);
        });

        it('waits for rollback before allowing initialization', async () => {
            const cleanupStarted = deferred();
            const cleanupGate = deferred();

            vi.mocked(skills.discover)
                .mockRejectedValueOnce(
                    new Error('Discovery failed')
                );

            vi.mocked(McpManager.prototype.close)
                .mockImplementationOnce(() => {
                    cleanupStarted.resolve();
                    return cleanupGate.promise;
                });

            const pending = manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            const rejection = expect(pending)
                .rejects.toThrow('Discovery failed');

            await cleanupStarted.promise;

            try {
                await expect(
                    manager.initialize(
                        [], registry, skills, hostRoots
                    )
                ).rejects.toThrow(
                    'Cannot initialize in state: initializing'
                );
            } finally {
                cleanupGate.resolve();
                await rejection;
            }

            await manager.initialize(
                [], registry, skills, hostRoots
            );
        });

        it('allows retry after failed initialization', async () => {
            vi.mocked(McpManager.prototype.initialize)
                .mockRejectedValueOnce(new Error('Failed'));

            await expect(
                manager.initialize(
                    [createPlugin('browser')],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toThrow('Failed');

            await manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            expect(McpManager.prototype.initialize)
                .toHaveBeenCalledTimes(2);
        });

        it('does not close rolled back managers again', async () => {
            vi.mocked(skills.discover)
                .mockRejectedValueOnce(new Error('Failed'));

            await expect(
                manager.initialize(
                    [createPlugin('browser')],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toThrow('Failed');

            await manager.close();

            expect(McpManager.prototype.close)
                .toHaveBeenCalledTimes(1);
        });
    });

    describe('lifecycle protection', () => {
        it('rejects initialization in ready state', async () => {
            await manager.initialize(
                [], registry, skills, hostRoots
            );

            await expect(
                manager.initialize(
                    [], registry, skills, hostRoots
                )
            ).rejects.toThrow(
                'Cannot initialize in state: ready'
            );

            expect(skills.discover)
                .toHaveBeenCalledTimes(1);
        });

        it('rejects concurrent initialization', async () => {
            const gate = deferred();

            vi.mocked(McpManager.prototype.initialize)
                .mockReturnValueOnce(gate.promise);

            const pending = manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            try {
                await expect(
                    manager.initialize(
                        [], registry, skills, hostRoots
                    )
                ).rejects.toThrow(
                    'Cannot initialize in state: initializing'
                );

                expect(McpManager.prototype.close)
                    .not.toHaveBeenCalled();
            } finally {
                gate.resolve();
                await pending;
            }
        });

        it('rejects close during initialization', async () => {
            const gate = deferred();

            vi.mocked(McpManager.prototype.initialize)
                .mockReturnValueOnce(gate.promise);

            const pending = manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            try {
                await expect(manager.close())
                    .rejects.toThrow(
                        'Cannot close in state: initializing'
                    );
            } finally {
                gate.resolve();
                await pending;
            }
        });

        it('supports closing an idle manager', async () => {
            await manager.close();

            expect(McpManager.prototype.close)
                .not.toHaveBeenCalled();
        });

        it('closes all initialized MCP managers', async () => {
            await manager.initialize(
                [
                    createPlugin('browser'),
                    createPlugin('github'),
                ],
                registry,
                skills,
                hostRoots
            );

            await manager.close();

            expect(McpManager.prototype.close)
                .toHaveBeenCalledTimes(2);
        });

        it('supports repeated close calls', async () => {
            await manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            await manager.close();
            await manager.close();

            expect(McpManager.prototype.close)
                .toHaveBeenCalledTimes(1);
        });

        it('shares concurrent cleanup work', async () => {
            const cleanupStarted = deferred();
            const gate = deferred();

            await manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            vi.mocked(McpManager.prototype.close)
                .mockImplementationOnce(() => {
                    cleanupStarted.resolve();
                    return gate.promise;
                });

            let firstDone = false;
            let secondDone = false;

            const first = manager.close().then(() => {
                firstDone = true;
            });

            const second = manager.close().then(() => {
                secondDone = true;
            });

            await cleanupStarted.promise;

            try {
                expect(firstDone).toBe(false);
                expect(secondDone).toBe(false);

                expect(McpManager.prototype.close)
                    .toHaveBeenCalledTimes(1);
            } finally {
                gate.resolve();
                await Promise.all([first, second]);
            }

            expect(firstDone).toBe(true);
            expect(secondDone).toBe(true);
        });

        it('rejects initialization while closing', async () => {
            const gate = deferred();

            await manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            vi.mocked(McpManager.prototype.close)
                .mockReturnValueOnce(gate.promise);

            const pending = manager.close();

            try {
                await expect(
                    manager.initialize(
                        [], registry, skills, hostRoots
                    )
                ).rejects.toThrow(
                    'Cannot initialize in state: closing'
                );
            } finally {
                gate.resolve();
                await pending;
            }
        });

        it('allows initialization after closing', async () => {
            await manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            await manager.close();

            await manager.initialize(
                [createPlugin('github')],
                registry,
                skills,
                hostRoots
            );

            expect(McpManager.prototype.initialize)
                .toHaveBeenCalledTimes(2);
        });

        it('continues cleanup when one manager rejects', async () => {
            await manager.initialize(
                [
                    createPlugin('browser'),
                    createPlugin('github'),
                ],
                registry,
                skills,
                hostRoots
            );

            vi.mocked(McpManager.prototype.close)
                .mockRejectedValueOnce(
                    new Error('Cleanup failed')
                );

            await expect(manager.close())
                .resolves.toBeUndefined();

            expect(McpManager.prototype.close)
                .toHaveBeenCalledTimes(2);

            await manager.initialize(
                [], registry, skills, hostRoots
            );
        });

        it('does not rediscover skills on close', async () => {
            await manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            await manager.close();

            expect(skills.discover)
                .toHaveBeenCalledTimes(1);
        });
    });

    describe('input isolation', () => {
        it('rejects duplicate names before starting MCP', async () => {
            await expect(
                manager.initialize(
                    [
                        createPlugin('browser'),
                        createPlugin('browser'),
                    ],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toThrow('Duplicate plugin: browser');

            expect(McpManager.prototype.initialize)
                .not.toHaveBeenCalled();

            expect(skills.discover).not.toHaveBeenCalled();
        });

        it('allows retry after duplicate name validation fails', async () => {
            await expect(
                manager.initialize(
                    [
                        createPlugin('browser'),
                        createPlugin('browser'),
                    ],
                    registry,
                    skills,
                    hostRoots
                )
            ).rejects.toThrow('Duplicate plugin: browser');

            await manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );
        });

        it('isolates input array mutations during initialization', async () => {
            const gate = deferred();

            const plugins = [
                createPlugin('browser'),
                createPlugin('github'),
            ];

            vi.mocked(McpManager.prototype.initialize)
                .mockReturnValueOnce(gate.promise);

            const pending = manager.initialize(
                plugins, registry, skills, hostRoots
            );

            plugins.pop();
            plugins.push(createPlugin('modified'));

            gate.resolve();
            await pending;

            expect(McpManager.prototype.initialize)
                .toHaveBeenNthCalledWith(
                    2,
                    '/plugins/github/mcp.json',
                    registry
                );
        });

        it('isolates nested plugin mutations during initialization', async () => {
            const gate = deferred();

            const browser = createPlugin('browser');
            const github = createPlugin('github');

            vi.mocked(McpManager.prototype.initialize)
                .mockReturnValueOnce(gate.promise);

            const pending = manager.initialize(
                [browser, github],
                registry,
                skills,
                hostRoots
            );

            browser.manifest.name = 'github';

            github.mcpConfigPath = '/modified/mcp.json';
            github.skillsPath = '/modified/skills';

            gate.resolve();
            await pending;

            expect(McpManager.prototype.initialize)
                .toHaveBeenNthCalledWith(
                    2,
                    '/plugins/github/mcp.json',
                    registry
                );

            expect(skills.discover)
                .toHaveBeenCalledExactlyOnceWith([
                    { path: '/plugins/browser/skills' },
                    { path: '/plugins/github/skills' },
                    ...hostRoots,
                ]);

            await manager.close();

            // 如果 manifest 未复制，两个 Manager
            // 可能被保存到同一个 Map key 下。
            expect(McpManager.prototype.close)
                .toHaveBeenCalledTimes(2);
        });

        it('isolates host root mutations during initialization', async () => {
            const gate = deferred();

            vi.mocked(McpManager.prototype.initialize)
                .mockReturnValueOnce(gate.promise);

            const pending = manager.initialize(
                [createPlugin('browser')],
                registry,
                skills,
                hostRoots
            );

            hostRoots[0]!.path = '/modified';
            hostRoots[0]!.optional = false;
            hostRoots.pop();

            gate.resolve();
            await pending;

            expect(skills.discover)
                .toHaveBeenCalledExactlyOnceWith([
                    { path: '/plugins/browser/skills' },
                    { path: '/user/skills', optional: true },
                    { path: '/project/skills' },
                ]);
        });
    });
});