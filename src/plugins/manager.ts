import type { PluginInfo } from './manifest';
import type { SkillRegistry, SkillRoot } from '../../skills/loader';
import { McpManager } from '../mcp/manager';
import type { ToolRegistry } from '../tools/registry';


type PluginManagerState =
    | 'idle'
    | 'initializing'
    | 'ready'
    | 'closing';

export function collectSkillRoots(
    plugins: readonly PluginInfo[],
    hostRoots: readonly SkillRoot[]
): SkillRoot[] {
    // 创建结果数组
    const res: SkillRoot[] = [];
    // 遍历启用的 plugins
    // 如果存在 skillsPath，将其加入结果
    for (const plugin of plugins) {
        if (plugin.skillsPath) {
            res.push({ path: plugin.skillsPath });
        }
    }
    // 追加宿主的 hostRoots
    res.push(...hostRoots.map(item => ({ ...item })));

    // 返回结果
    return res;
}


export class PluginManager {
    constructor(private readonly agentRoot?: string) {}

    private readonly managers = new Map<
        string,
        McpManager
    >();
    private state: PluginManagerState = 'idle';
    private closingPromise?: Promise<void>;
    async initialize(
        plugins: readonly PluginInfo[],
        registry: ToolRegistry,
        skills: SkillRegistry,
        hostRoots: readonly SkillRoot[]
    ): Promise<void> {
        if (this.state !== 'idle') {
            throw new Error(
                `Cannot initialize in state: ${this.state}`
            );
        }
        this.state = 'initializing';
        try {

            const snapshot = snapshotPlugins(plugins);

            // 收集全部 Skill Roots
            const skillsRoots = collectSkillRoots(snapshot, hostRoots);
            // 遍历 plugins
            for (const plugin of snapshot) {
                if (plugin.mcpConfigPath) {
                    // 如果存在 mcpConfigPath
                    // 创建独立 McpManager
                    const manager = new McpManager(this.agentRoot);
                    // await manager.initialize(...)
                    // 复用传入的 ToolRegistry
                    await manager.initialize(plugin.mcpConfigPath, registry);
                    // 将成功初始化的 Manager
                    // 按 Plugin 名称保存到 Map
                    this.managers.set(plugin.manifest.name, manager);
                }
            }

            // 统一发现所有 Skills
            await skills.discover(skillsRoots);
            this.state = 'ready';
        } catch (error) {
            await this.closeManagers();
            this.state = 'idle';
            throw error;
        }
    }

    private async closeManagers(): Promise<void> {
        // 获取所有已保存的 Manager
        const managers = [...this.managers.values()];
        // 清空 managers Map
        this.managers.clear();
        // 关闭所有 Manager
        // 使用 Promise.allSettled
        await Promise.allSettled(managers.map(manager => manager.close()));
    }

    private async performClose(): Promise<void> {
        // 调用 closeManagers()

        // 通过 finally 保证状态恢复 idle

        // 清空 closingPromise
        try {
            await this.closeManagers();
        } finally {
            this.state = 'idle';
            this.closingPromise = undefined;
        }
    }

    async close(): Promise<void> {
        // idle 状态直接返回
        if (this.state === 'idle') {
            return;
        }
        // initializing 状态拒绝关闭
        if (this.state === 'initializing') {
            throw new Error(
                `Cannot close in state: ${this.state}`
            );
        }

        // closing 状态复用 closingPromise
        if (this.state === 'closing') {
            return this.closingPromise;
        }

        // 设置 closing 状态
        this.state = 'closing';

        // 创建并保存清理任务
        this.closingPromise = Promise.resolve().then(() => this.performClose());

        // 返回清理任务
        return this.closingPromise;
    }
}

export function snapshotPlugins(
    plugins: readonly PluginInfo[]
): PluginInfo[] {
    // 创建 PluginInfo 快照
    const snapShot: PluginInfo[] = [];
    const colleted = new Set<string>();
    // 检查 Plugin 名称是否重复
    for (const plugin of plugins) {
        if (colleted.has(plugin.manifest.name)) {
            throw new Error(`Duplicate plugin: ${plugin.manifest.name}`);
        }
        snapShot.push({ ...plugin, manifest: { ...plugin.manifest } });
        colleted.add(plugin.manifest.name);
    }
    // 返回快照
    return snapShot;
}