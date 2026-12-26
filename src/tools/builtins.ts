import type { Workspace } from '../core/workspace.js';
import { createFileTool } from './create-file';
import { getCurrentTimeTool } from './get-current-time';
import { createListDirectoryTool } from './list-directory';
import { createReadFileTool } from './read-file';
import { ToolRegistry } from './registry';
import { createSearchCodeTool } from './search-code';
import { createSearchToolsTool } from './search-tools';

export interface WorkspaceToolOptions {
  readonly workspace: Workspace;
  readonly allowCreateFile?: boolean;
}

// 字符串参数兼容只向隔离目录写入的旧调用方。
export function createBuiltinRegistry(options?: string | WorkspaceToolOptions) {
  const workspace = typeof options === 'object' ? options.workspace : undefined;
  const artifactRoot = typeof options === 'string'
    ? options
    : options?.allowCreateFile ? options.workspace.root : undefined;
  const registry = new ToolRegistry();
  const tools = [getCurrentTimeTool, createListDirectoryTool(workspace), createReadFileTool(workspace)];
  if (artifactRoot !== undefined) {
    tools.push(createFileTool(workspace ?? artifactRoot));
  }
  tools.push(createSearchCodeTool(workspace));
  const searchTools = createSearchToolsTool(registry);
  registry.registerBatch([...tools, searchTools]);

  // load_skill 在插件和技能初始化后注册。
  const initialActiveTools = [...tools.map(tool => tool.name), 'load_skill', searchTools.name];
  return { registry, initialActiveTools, artifactRoot };
}
