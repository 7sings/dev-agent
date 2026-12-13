import { readdir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';

import {
    loadPluginManifest,
    type PluginInfo,
} from './manifest';

export async function discoverPlugins(
    pluginsDir: string
): Promise<Map<string, PluginInfo>> {
    // TODO 1：获取 pluginsDir 的真实路径
    const rootPath = await realpath(pluginsDir);
    // TODO 2：读取一级目录
    const entries = await readdir(rootPath, { withFileTypes: true });
    // TODO 3：创建临时 Map
    const map = new Map<string, PluginInfo>();
    // TODO 4：遍历目录
    // 只处理普通子目录，跳过文件和软链接
    for (const entry of entries) {
        if (!entry.isDirectory()) {
            continue;
        }
        const pluginPath = await realpath(join(rootPath, entry.name));

        // TODO 5：调用 loadPluginManifest
        const plugin = await loadPluginManifest(pluginPath);

        // TODO 6：校验 manifest.name 与目录名称一致
        if (plugin.manifest.name !== entry.name) {
            throw new Error(`Plugin name mismatch`);
        }

        // TODO 7：将 PluginInfo 存入 Map
        map.set(entry.name, plugin);
    }


    // TODO 8：返回 Map
    return map;
}

export function selectEnabledPlugins(
    discovered: ReadonlyMap<string, PluginInfo>,
    enabledPlugins: readonly string[]
): PluginInfo[] {
    // TODO 1：创建结果数组
    const res: PluginInfo[] = [];
    // TODO 2：遍历 enabledPlugins
    for (const pluginName of enabledPlugins) {
        // TODO 3：从 discovered 中查找对应 Plugin
        const plugin = discovered.get(pluginName);

        // TODO 4：如果不存在，抛出异常
        if (!plugin) {
            throw new Error(`Unknown plugin: ${pluginName}`);
        }
        // TODO 5：将 Plugin 加入结果数组
        res.push(plugin);
    }



    // TODO 6：返回结果
    return res;
}