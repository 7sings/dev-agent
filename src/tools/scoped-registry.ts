
import { ToolRegistry } from './registry.js';

/**
 * 根据可信的工具白名单创建独立 Registry。
 *
 * 不修改 sourceRegistry。
 * 复用已有 Tool 实例。
 */
export function createScopedRegistry(
    sourceRegistry: ToolRegistry,
    allowedTools: readonly string[],
): ToolRegistry {
    // TODO 1:
    // 创建一个新的 ToolRegistry
    const scopedRegistry = new ToolRegistry();
    // TODO 2:
    // 遍历 allowedTools
    //
    // 根据工具名称从 sourceRegistry 获取 Tool
    //
    // 如果工具不存在，抛出：
    // Missing required tool: ${name}
    for (const name of allowedTools) {
        const allowedTool = sourceRegistry.get(name);
        if (!allowedTool) {
            throw new Error(`Missing required tool: ${name}`)
        }
        // TODO 3:
        // 将允许的 Tool 注册到新的 Registry
        //
        // 如果白名单存在重复名称：
        // 抛出明确的错误，不静默去重
        scopedRegistry.register(allowedTool);
    }



    // TODO 4:
    // 返回新的 Registry
    return scopedRegistry;
}
