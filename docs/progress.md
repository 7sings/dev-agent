# 当前学习状态（交接快照）

更新日期：2026-12-13。Day 1–17 主体完成；Day 17 Plugin & Tool Discovery 完成。学习者本地报告 44 文件、1091/1091（1.17s），最终 npm run typecheck 通过。真实 Plugin Playground 8/8、双 Runtime Chrome MCP 动态激活和隔离、demo-plugin 启用/禁用均验证通过。下一课 Day 18 RAG Fundamentals。详见 [Day 17 日记](learning/day17.md) 与 [路线](roadmap.md)。

## Day 17 最新实现

- `src/plugins/manifest.ts`：严格 Zod manifest；name 1–64 小写字母数字和单连字符，稳定三段版本，非空 description 1–1024，mcp/skills 至少一个。plugin.json 普通文件、64 KiB 上限；能力路径相对插件根、逻辑及 realpath 严格包含、目标类型校验。共用 `src/utils/path-utils.ts`。路径校验不是沙箱。
- `discovery.ts`：扫描 plugins 一级真实子目录，跳过子目录软链接，目录名必须匹配 manifest.name；发现阶段非法插件 fail fast。selectEnabledPlugins 按配置顺序选择，未知名称报错。`config.ts`：严格 enabledPlugins 唯一名称数组，缺文件（ENOENT）默认空，其余错误传播；CLI 空列表跳过发现。
- `manager.ts`：首个 await 前复制插件及 manifest，拒绝重复名称；每个插件独立 McpManager，依次初始化至共享 Registry，再一次性 discover 所有 Skill roots。优先级：按配置顺序插件根 < 用户根 < 项目根（后者覆盖前者）。失败尽力关闭已经初始化的 manager 并恢复 idle，旧 Skill 快照保留；非跨模块原子事务。idle/initializing/ready/closing 状态机；并发 close 共用清理任务，清理 MCP，不热卸载 Skill。refresh 继续使用成功根配置。
- `active-tool-set.ts`：Set 去重、activate/has/list、独立数组。`search-tools.ts`：名称/描述小写连续子串匹配、注册顺序返回；空 query 无结果；search_tools 参数严格 query 1–200（trim）、limit 1–20（默认 10），返回名称/描述，不返回 Schema。
- `ToolRegistry.getSchemas(names?)`：undefined 全部，[] 空，按传入顺序去重并跳过未知，返回原 Schema 引用。AgentOptions.initialActiveTools 可选，createActiveToolSet 每 run 新建集合，undefined 兼容全部、显式名单过滤未知。
- `agent-support.ts`：executeToolCall 接收可选轮次 activeNames，在解析参数前拒绝非激活调用；ToolMessage.content 收窄为 string。仅 search_tools 成功结果经 Zod 校验、注册名称过滤及去重后激活（最大 20）。信任前提为宿主优先注册保留工具名称、Registry 拒绝冲突且运行中不替换。
- legacy 与 graph 每轮使用激活集合生成 Schema，并以实际发送的 function 名称快照校验本轮调用；同轮新发现的工具不能提前执行，下一轮可用。Graph State 的 activeToolNames/roundToolNames 为替换字段，每次 invoke 独立初始化；Runtime Context 不再存固定 tools。每轮预算按实际 Schema 计算，跨 run 不保留激活但保留会话历史。
- CLI：内置四工具及 search_tools 先注册，宿主 MCP 后初始化插件，注册 load_skill；初始激活六工具，Session 已完整透传 AgentOptions；Prompt 引导搜索缺失能力，/skills refresh 保留该规则。退出 finally 并行关闭插件和宿主 MCP（allSettled）。激活不是权限白名单；所有已注册工具仍可被搜索。
- 示例 `plugins/demo-plugin/`：本地 Node stdio echo + demo-plugin-check Skill。根目录 plugins.json 自行启用；未提交启用配置。相对 MCP args 依赖仓库根 cwd。

## 最新验证

| 模块 | 学习者本地报告 |
|---|---|
| 全量 Vitest | 44 文件，1091/1091，1.17s；净增 444 |
| Plugin 单元测试 | 290/290（9 文件） |
| 工具激活与发现专项（含双 Runtime） | 154/154（含 22 个参数化 Runtime 契约测试） |
| Plugin 真实 stdio Playground | 8/8 |
| 真实 CLI | legacy/graph Chrome MCP 动态激活、跨 run 隔离；legacy demo-plugin 启用及禁用 |
| TypeScript | 最终 npm run typecheck 无错误 |

真实 CLI：legacy 激活 6→7→8；graph 同轮两次搜索、下一轮 6→8；均完成 list_pages、take_snapshot；新 run 恢复六工具。demo-plugin 启用时 load_skill → search_tools → echo → demo-plugin: day17-ok；禁用重启后无连接/Skill，精确 search_tools 返回空。禁用初次模糊请求误选 search_code，10 轮耗尽；不视为检索验证。真实快照使单轮估算输入增加约 8820（legacy），不是实际 API usage。完整插件链路在 legacy 验证，graph 插件专门自检未单独运行。

首次全量 1088/1091，旧 Session Mock 空 Registry 导致两项未执行；补真实工具注册（execute 仍 Mock），Subagent 未授权递归委托错误改为 Tool is not active（仍拒绝）。最终全量和 typecheck 均通过。源码提交 7a50660；测试修复 b46195b、51f6856；示例最后提交 3857504。AI 核对远程实现，未独立运行测试或覆盖率。Day 16 历史结果见 [Day 16](learning/day16.md)。

## 当前基础架构

- LLMClient 提供 complete/chat/streamChat；ChatSession 保存完整历史、成功后提交，AgentRunner 统一 legacy/Graph Runtime，CLI 默认 legacy，AGENT_RUNTIME 可切换。Graph Runtime 无正式 Checkpoint。
- 公共 agent-support 与 reliability：模型 retry(withTimeout)，SDK maxRetries=0；工具 withTimeout 不自动重试；全局取消向上传播，普通工具错误反馈模型。默认 maxIterations=10、llmTimeoutMs=60000（CLI 180000）、llmMaxRetries=2、toolTimeoutMs=10000。
- ContextManager 共享启发式估算器，CLI 实验配置 327680/40960/20480；保护 system 与完整当前 turn，保留可容纳的连续历史后缀，保护部分超限直接失败。Day 10 真实 Review 当前轮工具链超预算，待 Day 20 优化。
- 内置文件工具使用 SafePath、扩展名及敏感文件名限制，64 KiB 读取限制；ripgrep 字面量搜索、结果截断、子进程输出预算与 Signal。不是生产沙箱。
- Skills 已支持用户/项目多目录、原子快照、真实路径与文件校验、动态刷新和上下文同步；发现仍读取整个文件，正文不预先注入模型上下文。
- Day 11/12 Checkpoint、SQLite、Interrupt/HITL 仍为 Playground；Day 12 收尾专项复测无独立记录。Day 13/14 独立子 Agent 上下文、Scoped Registry、Subagent Tool 与父子 Graph Mock 集成已完成；正式 CLI 默认 Subagent、持久化子任务、Global Budget/HITL 未实现。参见对应学习日记。

## 未完成事项与边界

- Plugin/Discovery：连续子串不支持多关键词/中英文语义，待分词、评分、LLM fallback 或 Embedding；工具目录规模、辅助模型预算/取消、搜索与代码搜索歧义待验证。MCP 懒连接、运行时安装/注册/卸载、tools/list_changed、细粒度授权及信任审批尚无。当前关闭不撤销 Skill，启动/退出模式；回滚不证明外部进程退出或副作用撤销。敏感 URL 输出脱敏、Graph 重复 System Prompt 日志分级待补。

- Skills：TOCTOU（realpath/stat/readFile 之间）、并发 discover/refresh、刷新取消、相对根目录及根链接变化的信任策略、显式信任审批、Registry 提交后 Prompt 更新失败的跨模块一致性、任务运行时更新 Prompt、旧历史中已加载 Skill 指令残留、总目录/元数据预算。当前只适合可信本地目录，不是沙箱；/skills 空列表文案与刷新原输出根因待补，不阻塞今日结束。

- MCP：可信第三方版本固定、输出预算、自动分页边界实测、异常退出检测/重连、关闭失败追踪、运行中调用优雅关闭。严格全有或全无初始化，可选 Server 降级尚未支持。当前关闭逻辑若注销意外抛错，仍需保证 Client 清理；本地注册事务不撤销外部副作用。
- Context：真实 Tokenizer/Usage 校准、输出长度限制、当前轮工具结果压缩、按行读取、重复探索停止；完整历史持续增长。
- Runtime：整体 deadline、幂等性、Jitter/Retry-After、会话持久化/并发 CAS、正式 Checkpoint/HITL 与共享预算；普通/流式聊天尚未接入自研可靠性。
- LangGraph #3553 依赖版本及 Case 08 正式修复核验、调试日志清理；历史覆盖率不是今日覆盖率。
- 收尾同步：本地未提交状态由学习者确认，远程文档更新后拉取，不能推断本地工作区干净。



## 下一 Task：Day 18 RAG Fundamentals

先阅读 AGENTS.md、progress、roadmap，确认本地 Git 状态。理解文档切分、Embedding、相似度、Top-K 与检索结果契约，先选一个最小可验证的 Task，核心由学习者实现，AI 负责设计/Review/测试。今天的工具检索问题可作为语义检索练习的候选应用，不提前承诺具体模型或向量库；保持 Day 19 Codebase Retrieval、Day 20 Context Engineering、Day 21 综合验收计划。今日结束，不追加开发。当地工作区仍有修改（git 提示 ✗），具体内容未检查；拉取文档前先 git status，不覆盖本地配置。
