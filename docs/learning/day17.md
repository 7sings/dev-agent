# Day 17：Plugin & Tool Discovery

日期：2026-12-13。目标：通过可信本地插件组织 MCP/Skill 能力，分离注册与激活，按需向模型暴露工具 Schema，并统一 legacy / graph Runtime 的行为。核心业务由学习者实现，AI 参与设计、Review、测试及授权后的远程收尾。

## Task 1：Plugin Manifest

- `src/plugins/manifest.ts` 使用严格 Zod Schema：名称 1–64 小写字母数字及单连字符，稳定三段版本号，description 非空且最多 1024，mcp/skills 至少一个。
- loadPluginManifest：realpath 根及 manifest、普通文件、64 KiB 上限、JSON.parse + Zod；能力路径拒绝绝对路径，逻辑路径和真实路径均须严格包含在插件根内，MCP 配置必须为文件、Skill 根必须为目录。
- 从 Skill Loader 提取共享 isPathInside 到 utils/path-utils.ts。路径校验不能消除 TOCTOU，不能把可信插件机制当作 OS 沙箱；MCP 配置内容后续由 Manager 解析。
- Manifest Schema 79 项、load manifest 51 项，合计 130。

## Task 2：发现与启用配置

- discoverPlugins 扫描一级真实目录，跳过软链接子目录和非目录项；manifest.name 必须匹配目录名，非法插件快速失败。若启动时启用列表为空则跳过整个发现流程；非空时发现阶段仍校验未启用目录。
- selectEnabledPlugins 按配置顺序选取，未知名称报错；不修改输入 Map。
- loadPluginConfig 严格 enabledPlugins 唯一名称列表，文件缺失 ENOENT 才返回默认空，其他错误传播。
- Discovery 24、Config 44、Load Config 24、Select 14，累计插件测试 236。

## Task 3：Plugin 生命周期

- collectSkillRoots：配置顺序中的插件根在前，用户、项目根在后；后扫描覆盖前者。snapshotPlugins 复制输入及 manifest，在第一次 await 前拒绝重复名称，避免重复 Map key 泄漏资源。
- PluginManager 每个插件独立持有 McpManager，顺序初始化到共享 Registry，最后一次 discover 全部 Skill 根。失败尽力关闭已初始化 Manager，恢复 idle；Skill Registry 的扫描失败保留旧快照。
- idle/initializing/ready/closing；禁止并发初始化及初始化中的 close；close 幂等，关闭中复用清理任务，清空 Manager Map 后 allSettled 关闭，finally 恢复 idle。
- 关闭只回收 MCP 资源及其注册工具，不热卸载 Skill；不是全局原子事务，也不撤销外部副作用。
- collectSkillRoots 14、snapshotPlugins 9、Manager 31；累计插件 290/290（9 文件），typecheck 通过。
- `src/playground/plugin-integration.ts` 使用真实临时目录及本地 stdio MCP：默认禁用、发现选择、真实注册/执行/注销、Skill 优先级、refresh 保留插件根、失败回滚、失败后重试、禁用隔离，学习者报告 8/8。未验证 OS 进程 PID 终止。

## Task 4：动态工具发现与激活

### 4.1 Registry 与 ActiveToolSet

注册是能力接入，激活是当前任务选择。启动时 MCP/Plugin 根据配置动态注册；运行时 search_tools 从已注册能力中选择，而非运行时安装 Server。

- ActiveToolSet 基于 Set，activate、has、list，列表副本且去重。
- Registry.getSchemas(names?)：undefined 全部；[] 空；按名称顺序去重、过滤未知，保留原 Schema 引用。
- searchTools：trim、小写，名称或描述连续子串匹配，按注册顺序截断；空查询无结果。search_tools 使用严格 Zod，query 1–200，limit 默认 10、范围 1–20；返回 tools 中名称/描述，不返回 Schema。Signal 检查，不执行匹配到的工具。

### 4.2 Runtime 共同机制

- AgentOptions.initialActiveTools 未提供则兼容全部已注册工具；显式名单仅保留已注册名称，空数组不暴露工具；每个 run 新建激活集合。
- 每轮生成实际发送的 Schema，从 function.name 形成轮次快照；ContextManager.prepare 使用同一 Schema。executeToolCall 在参数解析前检查 activeNames，拒绝未激活工具。该快照在本轮不变，即使本轮已发现新工具也要等待下一轮执行。
- search_tools 的成功 tool message 经 JSON.parse、Zod 校验（success:true、data.tools、最多20项）、已注册名称检查及去重，才能扩大激活集合。普通工具返回相同结构也不能触发激活。宿主优先注册保留名称、拒绝冲突且运行中不替换是当前信任前提。
- Graph State 增加 activeToolNames/roundToolNames 替换字段；run 使用 createActiveToolSet 初始化，不在 Runtime Context 固定存放 tools；callModel 生成快照，executeTools 累计新激活集合。两套 Runtime 保持相同执行语义。
- 激活不是细粒度授权，search_tools 可发现全部已注册工具；真正权限仍由宿主注册、Scoped Registry、MCP 白名单等机制承担。

### 4.3 测试与 CLI

专项新增：ActiveToolSet 14、searchTools 20、createSearchToolsTool 28、getSchemas 17、createActiveToolSet 14、executeToolCall 11、extractDiscoveredToolNames 28、Runtime 契约 22（legacy/graph 各11），合计154。参数化套件验证默认/指定/空激活、下一轮发现、同轮拒绝、失败/空搜索、普通工具伪造结果拒绝、跨 run 隔离和去重。

CLI 注册四个基础工具及 search_tools 后再启动宿主 MCP 和 PluginManager，最后注册 load_skill。默认激活六个基础工具；ChatSession 已透传 AgentOptions，无需改动。Prompt 引导工具发现，Skill Refresh 保留 basePrompt。finally 尽力关闭插件和宿主 MCP。

## Task 5：真实测试及回归

### Chrome DevTools MCP

初次中文请求生成多关键词搜索（包括英文多词），连续子串不匹配，模型未能发现浏览器工具；指定精确 query list_pages 后成功，定位关键词搜索局限而非激活机制失败。

| 场景 | 本地观察 |
|---|---|
| Legacy 单次发现 | 6→7，下一轮执行 list_pages |
| Legacy 累计发现 | 6→7→7→8→8，执行 list_pages、take_snapshot 后回答 |
| Graph 累计发现 | 同轮两次 search_tools；6→8→8→8，两个工具成功执行 |
| 两套 Runtime 跨 run | 新任务第一轮恢复六工具；Graph 实际执行时间查询 |

Graph 此次少一轮是模型决策差异，不代表框架性能优势。Legacy 快照前后估算输入 5295→14115，增加 8820；这是启发式估算而非 API usage。动态 Schema 暴露不解决工具结果膨胀。日志出现敏感 URL 参数，文档不保留其具体内容。

### 示例插件

AI 经授权在 plugins/demo-plugin 添加 manifest、MCP 配置、Node stdio echo fixture、demo-plugin-check Skill 和 README；不依赖额外包或外部服务。根 plugins.json 本地启用，未提交默认启用配置；从仓库根目录启动。

Legacy 真实 CLI：连接 demo-plugin，/skills 显示三个 Skill；自检顺序 load_skill → search_tools → mcp_demo-plugin_echo(text: day17-ok) → 返回 demo-plugin: day17-ok。禁用重启后不再连接，/skills 只剩两个宿主 Skill。第一次模糊请求误选 search_code，10轮耗尽；明确要求 search_tools 精确查询后返回 tools: []，不激活。Graph 动态工具发现已独立验证，但未单独执行 demo-plugin 全链路。

### 最终回归

首次全量 1088 passed / 3 failed（1091）。两个 Session 测试的旧 Mock 在空 Registry 上模拟工具调用，新轮次校验阻止执行；补注册 getCurrentTimeTool，execute 仍由 Mock 接管。Subagent 递归委托仍被拒绝，只是更早返回 Tool is not active: delegate_review，更新错误断言，保留其他断言。不修改业务实现。

| 指标 | 本地结果 |
|---|---|
| Plugin 单元测试 | 290 |
| 动态工具相关新增 | 154 |
| 净新增 | 444 |
| 全量 Vitest | 1091/1091（44 文件，1.17s） |
| 真实 Plugin Playground | 8/8（不计入全量） |
| 最终 npm run typecheck | 通过，无错误 |

源码提交 7a50660；AI 授权测试修复 b46195b / 51f6856；示例插件最后提交 3857504。以上运行结果来自学习者本地日志，AI 未独立运行或重测覆盖率。最终本地 git 状态显示有修改，内容未检查。

## 工程复盘与后续

- Plugin 是能力组织、配置及生命周期；MCP 是外部能力接入协议；Skill 是流程/知识复用；Function Calling 是模型调用协议；ActiveToolSet 是每个 run 的工具可见性和执行约束。分离注册、发现、激活、执行。
- Progressive Disclosure：只暴露当轮必要 Schema；与 Skill 正文按需加载相似，但不等于 MCP Server 懒启动。
- 确定性 Harness 必须校验模型决策；轮次快照保障模型不可调用当前未提供的工具，契约测试可统一不同 Runtime。
- 后续候选：分词及评分、LLM 语义路由（结构化结果、注册名称校验、预算/取消、关键词 fallback 策略）或 Embedding 检索；MCP 按需连接、运行时安装/注销和 tools/list_changed；更细粒度授权、信任审批、路径竞态、生命周期及输出预算、脱敏；Graph 重复 Prompt 日志分级；无效探索与停止策略。
- 今日不再追加功能。下一课 Day 18 RAG Fundamentals：文档切分、Embedding、相似度、Top-K 和检索契约。语义工具检索作为可选迁移练习，Day 19–21 课程编号保持不变。
