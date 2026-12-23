import { createFileTool } from './create-file';
import { getCurrentTimeTool } from './get-current-time';
import { listDirectoryTool } from './list-directory';
import { readFileTool } from './read-file';
import { ToolRegistry } from './registry';
import { searchCodeTool } from './search-code';
import { createSearchToolsTool } from './search-tools';

export function createBuiltinRegistry(artifactRoot?: string) {
  const registry = new ToolRegistry();
  const tools = [getCurrentTimeTool, listDirectoryTool, readFileTool];
  if (artifactRoot !== undefined) {
    tools.push(createFileTool(artifactRoot));
  }
  tools.push(searchCodeTool);
  const searchTools = createSearchToolsTool(registry);
  registry.registerBatch([...tools, searchTools]);

  // load_skill 在插件和技能初始化后注册。
  const initialActiveTools = [...tools.map(tool => tool.name), 'load_skill', searchTools.name];
  return { registry, initialActiveTools };
}
