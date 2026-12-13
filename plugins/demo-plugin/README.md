# Day 17 Demo Plugin

从仓库根目录运行。此插件为本地可信测试 fixture，不依赖第三方服务，不执行文件或网络操作。

在根目录的 plugins.json 中将 "demo-plugin" 加入 enabledPlugins 数组（保留其他已有插件）。如果文件不存在，创建：

```json
{"enabledPlugins":["demo-plugin"]}
```

执行 npm run dev，预期启动日志包含 [MCP] Connected: demo-plugin。
输入 /skills，应包含 demo-plugin-check。
输入「请使用 demo-plugin-check Skill 执行演示插件自检」，预期按需加载 Skill、搜索 mcp_demo-plugin_echo、下一轮激活并执行，结果包含 demo-plugin: day17-ok。
退出后使用 AGENT_RUNTIME=graph npm run dev 重复验证。
禁用时从 enabledPlugins 移除 demo-plugin 后重启，Skill 和工具不应出现。不会在运行中热卸载。
MCP args 的相对路径基于进程工作目录，而非 manifest 目录，因此从仓库根目录启动。
