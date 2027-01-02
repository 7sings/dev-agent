# Dev Agent

基于 TypeScript 和 Node.js 从零构建的 AI 研发效能 Agent。

本项目采用渐进式开发方式，从基础 LLM 对话引擎出发，逐步实现工具调用、Agent Loop、任务编排、MCP、Skills、上下文管理及生产级 Agent 工程化能力。

**当前进度 · [Day28-D 综合交付](docs/learning/day28.md) 已通过离线验收，真实模型自主改码待验证。** CLI 初始配置只读，`fileAccess` 或 `--allow-write` 可逐项审批创建和编辑。正文和分片返回的新文件代码可流式显示。编辑 Diff 和正式审批等待完整参数。写入模式用 `/edits` 查看修改历史，支持 `/undo` 和 `/rollback <ID>`。

## 功能

### 已实现

- [x] LLM API 封装
- [x] OpenAI 兼容模型接入
- [x] 多轮对话与会话历史管理
- [x] 启发式 Token 估算、输入预算与完整轮次滑动窗口
- [x] 每轮 Agent 请求动态裁剪；完整历史与模型输入分离，两级确定性工具结果预算与当前轮压力裁剪
- [x] CLI 终端交互
- [x] 基于 AsyncGenerator 的流式文本输出
- [x] 可选 Streaming Function Calling：分片聚合、可靠性与双 Runtime 统一事件、CLI 实时输出
- [x] Function Calling
- [x] Tool Schema 定义
- [x] Tool Registry 工具注册中心
- [x] Zod 运行时参数校验与 TypeScript 类型推导
- [x] defineTool 工厂函数与 JSON Schema 自动生成
- [x] 单批次多工具调用
- [x] 多轮 Agent Loop 与最大迭代次数限制；可选预留最终无工具轮次（双 Runtime Mock 验证，默认关闭）
- [x] AgentRunner 接口与执行统计（手写 Legacy 实现已退役，保留于 Git 历史）
- [x] 结构化工具执行结果与错误反馈
- [x] 目录探索、按行范围读取与基础访问控制
- [x] ripgrep 字面量代码搜索、全局结果截断及子进程输出预算
- [x] 结构化模型响应
- [x] 会话状态一致性管理
- [x] 分层异常处理
- [x] Agent 单次模型/工具超时、协作式取消与资源清理
- [x] 模型请求有限重试、指数退避及 SDK 重试隔离
- [x] CLI Ctrl+C 取消当前任务、取消后继续交互
- [x] MCP stdio Server / Client、JSON 配置驱动的多 Server 接入与 Tool Adapter
- [x] MCP 工具白名单（默认拒绝）、最终名称校验、SDK Signal 透传、批量原子注册与 Manager 生命周期
- [x] Skills 多目录发现、优先级、原子快照刷新、路径/文件/元数据校验及正文按需加载
- [x] 用户级 Skill、CLI 动态刷新与 System Prompt 同步
- [x] Plugin Manifest、配置驱动发现、MCP/Skill 生命周期协调与失败回滚
- [x] ActiveToolSet、多关键词评分工具发现、逐轮 Schema 暴露及执行校验（legacy / graph）
- [x] RAG Retrieval 原型：滑动窗口切分、余弦相似度、内存向量索引、OpenAI 兼容 Embedding 与 Retriever
- [x] 本地 Ollama BGE-M3 语义工具检索实验（独立脚本）
- [x] 代码仓库扫描/加载、TypeScript AST 感知切分与行号映射
- [x] 内容 hash 增量索引、泛型 VectorStore、整文档原子替换及单实例并发保护
- [x] JSON 索引快照、配置指纹、结构与一致性校验、原子替换保存、恢复后增量更新
- [x] 泛型代码语义检索入口与真实 dev-agent 源码 BGE-M3 / ripgrep 对照实验
- [x] LangGraph 基础工作流、Reducer、并行与三种 Streaming Mode（Playground）
- [x] LangGraph 条件路由、循环、Command 与错误恢复 Mock Agent Loop（Playground）
- [x] GraphAgentRuntime：真实模型/工具图编排、公共可靠性能力、Graph CLI
- [x] LangGraph Checkpoint、Thread 隔离、失败恢复、历史 Replay、SQLite 跨进程恢复与任务生命周期保护（Playground）
- [x] Interrupt/Resume、人工审批、参数修改、多次中断及 SQLite 跨进程审批（Playground）
- [x] Scoped Registry、Subagent as Tool 与父子 Graph Runtime 集成（Mock 验证）
- [x] Agent Evaluation：固定任务集、确定性 Check、批量运行、双 Runtime 真实对照、实验元数据与 JSON 报告
- [x] Vitest 自动化单元测试
- [x] V8 测试覆盖率统计

### 后续计划

- [ ] Agent 整体 Deadline、重试 Jitter / Retry-After 与幂等性保障
- [ ] 真实 Tokenizer / Usage 校准与输出长度限制
- [ ] LLM-based Context Compaction、Artifact Offloading、重复探索硬检测、Prompt Cache 评测与 Provider 收尾兼容性
- [ ] 会话持久化
- [ ] 正式 GraphAgentRuntime Checkpoint 与任务恢复
- [ ] Human-in-the-loop
- [ ] MCP 异常退出检测、自动重连、优雅关闭、关闭失败追踪与输出预算
- [ ] Skills 并发刷新控制、文件系统竞态防护、显式信任管理
- [ ] 语义工具检索正式接入、MCP 懒加载及运行时 Plugin 注册/卸载
- [ ] 持久化 Subagent 任务编排
- [ ] 混合检索与更广泛评测（CLI 已支持可选代码语义检索）
- [x] Graph 默认迁移与 Legacy 退役（行为契约与真实评测已验收）
- [ ] 更广泛的分类评测、关键安全门槛、LLM-as-a-Judge 与实际 Usage
- [ ] Tracing 与可观测性
- [ ] Token 与成本管理

## 技术栈

| 技术 | 用途 |
|---|---|
| TypeScript 5.9.3 | 类型系统、应用开发与 Compiler API（运行时 AST 解析） |
| Node.js | JavaScript 运行时 |
| tsx | TypeScript 代码执行 |
| OpenAI SDK | 模型 API 调用与协议类型 |
| DeepSeek | LLM Provider |
| Ollama / BGE-M3 | 本地 Embedding 实验（可选） |
| dotenv | 环境变量管理 |
| readline | CLI 交互 |
| AsyncGenerator | 流式数据传递 |
| JSON Schema | 工具参数描述 |
| Zod 4 | 参数校验、类型推导与 JSON Schema 生成 |
| ripgrep | 本地字面量代码搜索 |
| MCP SDK | stdio 协议、Server / Client 与工具发现 |
| gray-matter | Skill Markdown Frontmatter 解析 |
| LangGraph | 状态图、GraphAgentRuntime 编排与流式事件实验 |
| SQLite / SqliteSaver | Checkpoint 磁盘持久化实验 |
| Vitest | 自动化单元测试 |
| V8 Coverage | 测试覆盖率统计 |

## 项目结构

```text
dev-agent/
├── src/
│   ├── core/
│   │   ├── llm.ts
│   │   ├── session.ts
│   │   ├── system-prompt.ts
│   │   ├── agent.ts
│   │   ├── graph-agent.ts
│   │   ├── agent-support.ts
│   │   ├── context-manager.ts
│   │   ├── tool-result-pruner.ts
│   │   └── token-estimator.ts
│   ├── tools/
│   │   ├── types.ts
│   │   ├── registry.ts
│   │   ├── define-tool.ts
│   │   ├── get-current-time.ts
│   │   ├── list-directory.ts
│   │   ├── read-file.ts
│   │   ├── search-code.ts
│   │   ├── load-skill.ts
│   │   ├── active-tool-set.ts
│   │   ├── search-tools.ts
│   │   ├── scoped-registry.ts
│   │   └── subagent-tool.ts
│   ├── mcp/
│   │   ├── client.ts
│   │   ├── manager.ts
│   │   ├── adapter.ts
│   │   └── project-server.ts
│   ├── plugins/
│   │   ├── manifest.ts
│   │   ├── discovery.ts
│   │   ├── config.ts
│   │   └── manager.ts
│   ├── evaluation/
│   │   ├── types.ts / dataset.ts
│   │   ├── checks.ts / evaluator.ts
│   │   ├── runner.ts / report.ts
│   │   └── persistence.ts
│   ├── rag/
│   │   ├── types.ts
│   │   ├── chunker.ts
│   │   ├── similarity.ts
│   │   ├── vector-store.ts
│   │   ├── embedding-provider.ts
│   │   ├── retriever.ts
│   │   ├── file-filter.ts
│   │   ├── repository-scanner.ts
│   │   ├── document-loader.ts
│   │   ├── line-map.ts
│   │   ├── typescript-parser.ts
│   │   ├── code-chunker.ts
│   │   ├── index-diff.ts
│   │   ├── incremental-indexer.ts
│   │   ├── index-snapshot.ts
│   │   └── index-persistence.ts
│   ├── utils/
│   │   ├── reliability.ts
│   │   ├── safe-path.ts
│   │   ├── path-utils.ts
│   │   ├── truncate-text.ts
│   │   ├── line-range.ts
│   │   └── ripgrep.ts
│   ├── playground/
│   │   ├── function-calling.ts
│   │   ├── zod.ts
│   │   ├── reliability.ts
│   │   ├── mcp-manager.ts
│   │   ├── mcp-cancel-server.ts
│   │   ├── mcp-cancel-test.ts
│   │   ├── plugin-integration.ts
│   │   ├── langgraph-basic.ts
│   │   ├── langgraph-parallel.ts
│   │   ├── langgraph-stream.ts
│   │   ├── langgraph-routing.ts
│   │   ├── langgraph-loop.ts
│   │   ├── langgraph-command.ts
│   │   ├── langgraph-agent.ts
│   │   ├── graph-agent-runtime.ts
│   │   ├── graph-agent-reliability.ts
│   │   ├── graph-agent-differential.ts
│   │   ├── langgraph-checkpoint.ts
│   │   ├── langgraph-recovery.ts
│   │   ├── langgraph-persistence.ts
│   │   ├── langgraph-persistence-test.ts
│   │   ├── langgraph-interrupt.ts / langgraph-interrupt-test.ts
│   │   ├── langgraph-approval.ts / langgraph-approval-test.ts
│   │   ├── langgraph-approval-modify.ts / langgraph-approval-modify-test.ts
│   │   ├── langgraph-multiple-interrupts.ts / langgraph-multiple-interrupts-test.ts
│   │   ├── langgraph-hitl-persistence.ts
│   │   └── langgraph-hitl-persistence-test.ts
│   ├── types.ts
│   └── index.ts
├── skills/
│   ├── loader.ts
│   ├── frontend-review/
│   │   └── SKILL.md
│   └── rock-test/
│       └── SKILL.md
├── mcp.json
├── plugins/                 # 本地可信插件，含 demo-plugin
├── scripts/
│   ├── rag-similarity-demo.ts
│   ├── rag-retrieval-demo.ts
│   ├── ast-demo.ts
│   ├── code-chunk-demo.ts
│   ├── code-retrieval-demo.ts
│   ├── evaluate-agent.ts
│   └── evaluation-mcp.json
├── tests/
│   ├── evaluation/          # 五个评测专项测试文件
│   ├── rag/                 # 十九个 RAG 专项测试文件
│   ├── core/
│   │   ├── session.test.ts
│   │   ├── system-prompt.test.ts
│   │   ├── agent.test.ts
│   │   ├── graph-agent.test.ts
│   │   ├── token-estimator.test.ts
│   │   ├── context-manager.test.ts
│   │   ├── context-pruning.test.ts
│   │   ├── tool-result-pruner.test.ts
│   │   ├── context-integration.test.ts
│   │   └── reliability-integration.test.ts
│   ├── tools/
│   │   ├── defineTool.test.ts
│   │   ├── registry.test.ts
│   │   ├── registry-batch.test.ts
│   │   ├── get-current-time.test.ts
│   │   ├── list-directory.test.ts
│   │   ├── read-file.test.ts
│   │   ├── search-code.test.ts
│   │   └── load-skill.test.ts
│   ├── mcp/
│   │   ├── client.test.ts
│   │   ├── adapter.test.ts
│   │   ├── manager.test.ts
│   │   └── project-server.test.ts
│   ├── skills/
│   │   └── loader.test.ts
│   ├── utils/
│   │   ├── reliability.test.ts
│   │   ├── safe-path.test.ts
│   │   ├── truncate-text.test.ts
│   │   ├── line-range.test.ts
│   │   └── ripgrep.test.ts
│   └── helpers/
│       └── workspace.ts
├── docs/
│   ├── roadmap.md
│   ├── progress.md
│   └── learning/
│       ├── day01.md
│       ├── day02.md
│       ├── day03.md
│       ├── day04.md
│       ├── day05.md
│       ├── day06.md
│       ├── day07.md
│       ├── day07-bonus.md
│       ├── day08.md
│       ├── day09.md
│       ├── day10.md
│       ├── day11.md
│       ├── day12.md
│       ├── day13.md
│       ├── day14.md
│       ├── day15.md
│       ├── day16.md
│       ├── day17.md
│       ├── day18.md
│       ├── day19.md
│       ├── day20.md
│       ├── day21.md
│       └── day22.md
├── AGENTS.md
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

## 架构设计

```mermaid
flowchart TD
    CLI["CLI / Presentation Layer"]
    Session["ChatSession"]
    LLM["LLMClient"]
    Registry["ToolRegistry"]
    Provider["LLM Provider"]
    Tools["Local Tool Implementations"]

    CLI --> Session
    Session --> LLM
    Session --> Runner["AgentRunner"]
    Runner --> Graph["GraphAgentRuntime"]
    Graph --> Support["agent-support.ts"]
    Support --> Retry["retry + withTimeout"]
    Retry --> LLM
    Support --> Timeout["withTimeout"]
    Timeout --> Registry
    Session --> Context["ContextManager"]
    Graph --> Context
    Context --> Estimator["TokenEstimator"]
    LLM --> Provider
    Registry --> Tools
    CLI --> Plugin["PluginManager"]
    Plugin --> MCP
    Plugin --> Skills
    Agent --> Active["ActiveToolSet / round snapshot"]
    Graph --> Active
    Active --> Registry
    CLI --> MCP["McpManager"]
    MCP --> Adapter["MCP Adapter"]
    Adapter --> Registry
    Adapter --> Server["MCP Servers (stdio)"]
    CLI --> Skills["SkillRegistry"]
    Skills --> Prompt["buildSystemPrompt"]
    Prompt --> Session
    Registry --> LoadSkill["load_skill"]
    LoadSkill --> Skills
    Tools --> Validator["Zod 参数校验（defineTool 包装）"]
    Tools --> SafePath["SafePath（文件工具）"]
```

### RAG Retrieval（CLI 可选）

Retriever 注入 EmbeddingProvider 与 VectorStore：文档切分并过滤空白 Chunk，批量向量化后原子 add；通用 `retrieveChunks<T>()` 复用查询向量化与归一化点积 Top-K，保留 CodeChunk 文件及行号元数据。Map 内存索引支持文档删除、整文档原子替换与独立数据导出；磁盘快照用于恢复内存索引，主线尚未接入 Agent Runtime、生产 search_tools 或自动上下文注入；只读 semantic_search_code 在 experiment 分支试验。

IncrementalIndexer 串联仓库扫描、严格 UTF-8 加载与 SHA-256、AST 顶层节点切分、Manifest Diff、批量 Embedding；仅更新新增/修改文件并删除过期向量。两种更新入口共享 Reject 锁，提交前异常/取消保留旧状态；`createSnapshot()` / `restoreSnapshot()` 配合 `saveIndexSnapshot()` / `loadIndexSnapshot()` 完成 JSON 快照闭环，包含版本、仓库路径、模型身份及切分指纹、Manifest 与向量片段，支持结构/兼容性/一致性校验及临时文件 rename 替换。

本地 Ollama 启动并下载 bge-m3 后，可运行 `npx tsx scripts/rag-similarity-demo.ts` 与 `npx tsx scripts/rag-retrieval-demo.ts`。学习者实测六个模拟工具、八个正样本：语义 Hit@1/3 均 8/8，简化子串基线均 1/8；平均 20.90ms vs 0.0290ms，索引 212.29ms。负样本仍可能被高分召回，结果不代表大规模工具库质量。详见 [Day18](docs/learning/day18.md)。

Day19 真实实验：本地 Ollama bge-m3，`src/` 101 文件、702 Chunk（1200/100）；首次索引更新 35.47s，恢复 84.18ms、未变增量更新 37.25ms、零文档重新 Embedding。四个冒烟查询两轮共 40 个返回片段位置校验通过；六个探索性样本语义 Hit@1 3/6、Hit@5 5/6，ripgrep 原始问题全部匹配文件命中 2/6、人工关键词 6/6，指标口径不同。可运行 `RAG_MODEL_ID=ollama:bge-m3:latest npx tsx scripts/code-retrieval-demo.ts --rebuild`，第二次去掉 `--rebuild` 使用 `.cache/` 快照；实际实验使用 latest 标签，可靠模型版本/摘要需调用方提供。详见 [Day19](docs/learning/day19.md)。

### LLMClient

负责模型通信与响应解析，不维护会话状态，也不负责执行工具。

| 方法 | 说明 |
|---|---|
| complete() | 返回完整的结构化 assistant message；可透传 signal、maxRetries 至 SDK |
| chat() | 返回纯文本响应 |
| streamChat() | 基于 AsyncGenerator 返回流式文本 |
| streamComplete() | 消费结构化流分片，通知正文增量并返回完整 assistant message |

通过构造函数注入 API Key、Base URL 和 Model，实现 OpenAI 兼容模型供应商的配置化接入。

### ChatSession

负责会话管理与历史提交；工具调用协调委托给 AgentRunner（当前由 GraphAgentRuntime 实现）。

| 方法 | 说明 |
|---|---|
| send() | 普通文本对话 |
| streamSend() | 流式文本对话 |
| sendWithTools(content, options?) | 接受 SessionOptions，可通过 onApproval 收集审批决定，提交前检查取消 |
| getHistory() | 获取会话历史的独立副本 |
| clear() | 清空历史并保留最新 System Prompt |
| setSystemPrompt(prompt) | 空闲时替换首条 system message，保留后续历史 |

使用临时上下文与成功后统一提交的策略，在串行请求前提下，任务正常返回后提交历史；模型请求失败、取消或迭代预算耗尽时不提交。已反馈给模型的工具错误可以随正常结束的任务一起提交。

### AgentRunner

负责多轮模型请求、工具调用、结果反馈与终止控制，不直接维护会话状态。

| 方法 | 说明 |
|---|---|
| run(messages, options) | 返回最终文本、完整工作上下文及执行统计 |
| AgentRunner | 统一 run 接口，由 GraphAgentRuntime 实现 |

CLI 每次任务默认最多 20 轮，可用 `AGENT_MAX_ITERATIONS=30 npm run dev -- --allow-write` 临时调整，也可在项目 .env 中设置。底层 AgentOptions 的 `maxIterations` 默认 10，限制模型决策轮数；`iterations` 记录实际轮数，`toolCalls` 记录已处理的工具调用（含失败）。工具按顺序执行，默认最后一轮仍可执行工具；若无最终文本则超限退出。可选 `reserveFinalIteration`（默认 false）启用时，最后一个逻辑模型轮次省略 tools/toolChoice，临时收尾 System 指令参与预算但不进入完整历史；拒绝最后一轮的结构化 tool_calls。CLI 默认未开启：真实 DeepSeek v4-pro/flash 收尾出现 DSML 正文泄漏，兼容性待解决；Mock 验证通过不代表最终回答质量通过。

### GraphAgentRuntime 与公共能力

GraphAgentRuntime 在构造时编译 StateGraph。模型直接回答时进入 `finalizeSuccess`。有工具调用时，`prepareTools` 按本轮可用工具和权限分类，`executeDirectTools` 先处理允许直接执行的调用。有待审批操作时再经过 `humanApproval` 与 `executeApprovedTools`。两条路径都由 `collectResults` 按原始调用顺序追加消息、累加已处理调用数并清空本轮审批状态，随后按预算继续或进入 `finalizeFailure`。

工具仍串行执行。每次调用传入 State、Runtime Context 和 signal，`recursionLimit = maxIterations * 6 + 5`。正式 Graph 尚未启用 Checkpointer。

`agent-support.ts` 提供 resolveAgentOptions、completeWithReliability、executeToolCall，提供参数归一化、超时/重试、工具协议与取消机制；Graph 特有预算保留在编排层。

### Reliability

`src/utils/reliability.ts` 提供 `abortableSleep(ms, signal?)`、`withTimeout(task, {timeoutMs, signal?})`、`retry(task, options)` 及 `TimeoutError`。withTimeout 为每次执行创建内部 Controller，传播外部取消，使用 Promise.race 结束等待，finally 清理定时器及监听器；底层任务必须协作响应 Signal 才能停止自身工作。retry 使用有限次数和有上限的指数退避，取消优先于结果或重试。

CLI 工具对话默认覆盖 maxIterations=20、llmTimeoutMs=180000；AgentOptions 默认 maxIterations=10、llmTimeoutMs=60000、llmMaxRetries=2（不含首次）、toolTimeoutMs=10000；signal 可选。模型调用使用 retry(() => withTimeout(...))，退避初始 500ms、上限 5000ms；SDK maxRetries=0。可重试：TimeoutError、APIConnectionError、HTTP 408/429/5xx；未知错误及其余 HTTP 状态不重试。上下文每轮准备一次，重试不增加迭代数或重放已完成工具。工具执行仅使用 withTimeout，不自动重试；普通失败/局部超时生成失败 tool message，外部取消直接终止。模型仍可能主动再次调用工具。内置文件工具默认只读，`--allow-create-file` 仅注册需要审批的创建工具；MCP 白名单按配置开放工具（Chrome DevTools 实验含页面交互），但不构成第三方进程权限隔离。

CLI 每个任务创建独立 Controller，另设 shutdownController 管理输入等待和退出。ChatSession、GraphAgentRuntime 与工具层传递 Signal 并在关键异步边界检查。普通纯文本 chat/streamChat 尚未接入自研可靠性策略；Agent complete/streamComplete 共用可靠性，已发出非空正文后禁止重试，避免重复或混合内容。

### ContextManager 与 TokenEstimator

`HeuristicTokenEstimator` 遍历 Unicode 码点：ASCII 权重 0.25，其他码点权重 1，向上取整；完整消息 JSON 序列化后另加 4 Tokens，工具数组整体序列化，空数组成本为 0。估算器通过接口注入。

`ContextManager.prepare(messages, tools?)` 先计算 `inputBudget = contextWindow - reservedOutputTokens - safetyMargin`，再扣除工具定义成本得到 `messageBudget`。保留开头 system 和最后一个 user turn 的消息结构；常态对超长字符串 Tool Message 按 `maxToolOutputLength`（16384 UTF-16 单元）头尾裁剪，提示也计入预算。若当前轮仍超限，从原文按较小的压力预算（`maxToolContentLength` 默认4096）裁剪并重新估算，仍超限则失败；逆序选择可容纳的常态裁剪历史连续后缀。返回 `prunedToolResults`（仅最终保留且实际裁剪的消息数）、估算成本及 `removedTurns`。原始历史不变，未更新对象结构共享；裁剪正文不保证 JSON/代理对完整，不限制工具执行/I/O。支持空历史和仅 system；分组不承担完整工具协议校验。

CLI 创建一个共享实例（327680 / 40960 / 20480；输入预算 266240，因 WebMCP 实验超限由学习者主动扩大十倍），分别注入 GraphAgentRuntime 与 ChatSession。该配置是本地实验预算，尚未核实模型实际容量，不是模型官方容量；输出预留尚未通过 API 强制限制。`send()`、`streamSend()` 各自准备请求消息，`sendWithTools()` 委托 GraphAgentRuntime 每轮准备，不重复裁剪；完整历史只在任务成功后提交。

### ToolRegistry

负责工具注册、查询、Schema 收集与工具执行。

| 方法 | 说明 |
|---|---|
| register() | 复用 registerBatch 注册单个工具 |
| registerBatch(tools) | 先检查名称冲突、批次重复与 Schema 名称一致性，再同步提交 |
| getTools() | 返回独立数组，保留 Tool 引用 |
| unregister(name) | 删除指定工具并返回是否存在 |
| get() | 根据名称查询工具 |
| getSchemas(names?) | 未指定时返回全部；指定时按名称顺序去重、跳过未知名称；空数组返回空 |
| execute(name, args, signal?) | 动态执行指定工具并透传取消信号 |

新增工具无需修改核心分发逻辑。

### defineTool

接收名称、描述、Zod 对象 Schema 和业务函数，创建符合原有 `Tool` 接口的对象。创建时使用 `z.toJSONSchema(parameters, { io: 'input' })` 生成模型参数协议；调用时先检查取消，再通过 `parameters.parse(args)` 校验并将解析结果与 Signal 传给业务函数。`z.output<TSchema>` 为业务函数提供静态类型；异步包装使校验错误以 Promise rejection 传播。

### MCP 与 Skills

`mcp.json` 声明 command、args、可选 env/cwd 与 allowedTools（默认 []）。白名单按远端原始工具名匹配，缺项快速失败；最终工具名 `mcp_<serverName>_<toolName>` 限定 ASCII 字母、数字、下划线及连字符，长度 1–64。当前 project-info 开放 get_project_info；filesystem 开放 read_text_file、list_directory、search_files、get_file_info；另有 chrome-devtools WebMCP 实验配置，白名单包含 list_pages、list_webmcp_tools、execute_webmcp_tool、take_snapshot、take_screenshot、click、fill。空白名单不发现工具，但仍连接 Server。

Adapter 将 inputSchema 转为 Function Calling parameters，使用 SDK listTools() 自动分页（本地类型注释确认默认上限 64 页，未单独实测），转发 callTool(params, { signal })，取消优先并保留原始 reason。Manager 通过共享临时 Registry 暂存全部 Server 工具，全部成功才批量提交；失败尽力关闭 Client。idle/initializing/ready/closing 状态机防止重复及并发初始化；并发 close 等待同一清理任务，先注销归属本 Manager 的工具再关闭连接。仅支持 stdio，不支持热插拔或自动重连；关闭失败尚未追踪。

SkillRegistry 支持单目录字符串或多目录配置数组，CLI 按启用配置顺序先扫描插件 Skill 根，再扫描可选用户目录 `~/.dev-agent/skills/` 和必选项目目录 `./skills/`，后扫描者覆盖前者。每次 discover 在首个 await 前复制配置，所有目录扫描成功后同步替换 Map 与 roots；失败保留旧注册快照。refresh 复用上一次成功配置，list 返回独立 metadata 副本。

发现和加载均解析真实路径、检查目标严格位于对应真实根目录内，再通过 stat 校验普通文件及 64 KiB 上限，使用 gray-matter + Zod 解析 metadata。发现要求名称与子目录一致，加载要求名称与注册 key 一致；正文可动态修改，description 需刷新同步。根目录软链接允许，一级 Skill 子目录软链接跳过，文件软链接不得越界。路径检查不是 OS 沙箱，仍存在 TOCTOU。

`buildSystemPrompt(basePrompt, skills.list())` 注入通用 Skill 规则及 metadata；`load_skill` 按名称读取最新正文。发现阶段仍读取完整文件，但正文不预注入模型上下文。CLI 的 /skills refresh 成功后更新 System Prompt，保留历史；扫描失败保持旧快照并继续交互。仅使用可信目录；目前没有显式信任审批、脚本执行或 Plugin 安装机制。

MCP 是外部能力接入协议，Function Calling 是模型工具调用机制，Skill 是知识与流程复用。均通过既有 Registry / GraphAgentRuntime 协作。

### Plugin 与动态工具发现

根目录可选 `plugins.json` 声明 `enabledPlugins`（缺失或空列表默认禁用）。`plugins/<name>/plugin.json` 声明版本、描述及相对 MCP 配置/Skill 路径；严格校验名称、文件大小、真实路径与目标类型。PluginManager 启动时按配置顺序初始化各 MCP Manager，再统一发现 Skill；失败尽力回滚已注册 MCP 工具，保留旧 Skill 快照。退出时关闭插件与宿主 MCP 连接。仅限可信本地插件，不提供沙箱、热卸载或运行时安装；CLI 启动的 MCP 子进程默认使用 Agent 根目录，显式配置的相对 cwd 也以该目录为基准。

Registry 保存全部已注册能力；每次 run 独立创建 ActiveToolSet。`initialActiveTools` 未指定时兼容全部工具，显式空数组不暴露工具。CLI 默认提供六个初始工具（时间、目录、文件读取、代码搜索、load_skill、search_tools）。启用 `--allow-create-file` 后，模型首轮也能看到 `create_file`。启用 `--allow-write` 后同时可见 `create_file` 和 `edit_file`。默认只读时两个写入工具都不注册，`search_tools` 无法将其激活。`search_tools` 先 trim/lowercase 后按空白分词去重，名称完全匹配加10分，每个关键词命中名称加3分、否则命中描述加1分，过滤零分、全候选排序后截取 limit，返回名称和描述（默认 10，最多 20）；仅可信搜索工具的合法成功结果可累计激活已注册名称。下一轮才暴露新增 Schema；同一轮执行按该轮 Schema 名称快照校验，未激活调用拒绝。每轮按实际 Schema 重算上下文预算。激活不是授权白名单，全部已注册工具仍可被发现。新 run 重置激活集合，历史仍保留。

示例插件见 [demo-plugin](plugins/demo-plugin/README.md)。从仓库根目录启动，将 `demo-plugin` 加入本地 `plugins.json` 的 enabledPlugins 后，可用 `/skills` 和 `demo-plugin-check` 完成真实 MCP + Skill + 动态激活自检；移除启用项并重启即可禁用。默认不启用示例。

### Agent Evaluation

`src/evaluation/` 独立于 Runtime 与 CLI Session，通过 AgentRunner 运行固定 Dataset。Case 包含 messages 和同步 Check；Evaluator 逐项检查（失败也继续），score 为通过项比例，全项通过才算 Case 通过。Runner 深拷贝输入，仅计 Agent 执行耗时；区分 completed（保留完整 AgentResult 和检查详情）与 execution_error（保留错误）。取消及 Evaluator 异常直接传播。Suite 串行运行，普通执行异常不阻断后续 Case；Summary 对所有 Case 统计（执行异常以零分计入，空集平均值为 null）。工具成功检查关联当前 assistant 批次的 call ID 和合法成功 JSON；序列检查是调用意图的子序列，不保证每个匹配调用成功或真实依赖。

`scripts/evaluate-agent.ts` 固定四类用例、16 个 Check（规则 day22-v3）：纯文本、源码查询、动态 MCP 发现、Skill + Plugin。两个独立 Runtime 顺序运行，使用相同模型、Prompt、初始工具、预算与显式 AgentOptions，18 轮、非流式、未预留最终轮；仅启用 project-info MCP、demo-plugin、项目 Skills 及内置工具，不加载 Chrome/第三方 filesystem/用户 Skills。报告 metadata 记录结构版本、实验时间、模型 ID、Runtime、实际配置、规则版本、Git HEAD（工作区不干净则 -dirty）；深拷贝 runs 和 metadata 后生成 summary，按同批次时间与 UUID 写入两个本地 JSON，wx 拒绝覆盖，非原子完整写入。报告包含源码与消息，已忽略 evaluation-results/，不要上传未经脱敏的报告。真实冒烟评测不替代固定 Mock 契约测试；实际 Usage、完整语义正确性和安全门槛尚未实现。

## Agent Loop 与 Function Calling

LLM 负责工具选择与参数生成，Runtime 负责执行、结果反馈和预算控制。

```mermaid
sequenceDiagram
    participant U as User
    participant S as ChatSession
    participant A as AgentRunner
    participant L as LLMClient
    participant R as ToolRegistry
    U->>S: 用户输入
    S->>A: 临时上下文
    loop 最大迭代次数内
        A->>A: prepare(完整工作历史, tools)
        A->>L: 裁剪后的 Messages + Tool Schemas
        L-->>A: Assistant Message
        alt 有 tool_calls
            loop 每个工具调用
                A->>R: 执行工具
                R-->>A: 结果或异常
                A->>A: 追加 tool message
            end
        else 最终文本
            A-->>S: AgentResult
            S->>S: 提交历史
            S-->>U: 最终回复
            Note over A,S: 正常结束循环
        end
    end
```

工具结果采用统一 JSON 协议：成功为 `{"success":true,"data":...}`，失败为 `{"success":false,"error":"..."}`，通过 `tool_call_id` 关联调用。普通工具错误和局部工具超时反馈模型；LLM 请求重试耗尽或不可重试失败、全局取消、非法配置、不支持的调用类型及预算耗尽直接终止。

## 快速开始

### 全局 CLI

使用 Node.js 24+，代码搜索还需要系统安装 ripgrep（`rg`）。确认 npm 上的包来自本仓库并已发布后，可用 `npm install -g dev-agent` 安装。发布前可在本仓库根目录安装本地打包版本：

```bash
npm ci
npm install -g "./$(npm pack --silent)"
cd /path/to/project
dev-agent
```

默认以当前目录为工作区，只读。需要写入时用 `dev-agent --allow-write`，每次写入单独审批。全局版不加载工作区的 .env、mcp.json 或 plugins.json，不启动开发用的示例服务器。用户 Skill 仍从 `~/.dev-agent/skills/` 加载。

首次启动自动创建 `~/dev-agent.jsonc`（Unix 权限 0600），已有文件不会被覆盖。默认有 flash 和 pro 两个配置。可在启动前设置 `DEEPSEEK_API_KEY`，或在文件中将整个占位符替换成密钥。不要提交或分享含密钥的配置。以下是单模型示例，其他 OpenAI Chat Completions 兼容模型按相同格式加入数组：

```jsonc
{
  "defaultModel": "flash",
  "models": [
    {
      "name": "flash",
      "baseURL": "https://api.deepseek.com",
      "model": "deepseek-v4-flash",
      "apiKey": "${DEEPSEEK_API_KEY}"
      // 可选字段 thinking 可设为 "enabled" 或 "disabled"，仅用于支持此参数的模型
    }
  ],
  "maxIterations": 20,
  "llmTimeoutMs": 180000,
  "trace": false,
  "autoReview": false
}
```

输入 `/model` 重读模型列表，按序号或名称选择，回车取消。也可直接输入 `/model pro` 或 `/model 2`。成功选择后主 Agent 和 Reviewer 一起切换，开启空白会话，保留磁盘上的编辑历史。无效选择保持原会话。切换不会改写文件，长期默认值请改 `defaultModel`。其他设置与环境变量需重启生效。

同时提供 `LLM_API_KEY`、`LLM_BASE_URL` 和 `LLM_MODEL` 时，CLI 以独立的 `env` 配置优先启动，支持 `LLM_THINKING`。仅设置其中一部分不会覆盖文件中的模型。环境变量 `AGENT_MAX_ITERATIONS`、`AGENT_TRACE`、`AGENT_AUTO_REVIEW` 优先于对应文件设置。

### 启动配置与权限

`dev-agent --print-default-config` 输出完整 JSONC 模板，不读取已有密钥。老配置缺少的字段自动采用默认值，不改写文件。要在当前目录允许审批写入并启用本地向量检索，在现有配置的根对象中加入以下字段，保留原有 models 和 defaultModel：

```jsonc
{
  "workspace": ".",
  "fileAccess": "write",
  "rag": {
    "enabled": true,
    "directory": "src",
    "baseURL": "http://127.0.0.1:11434/v1",
    "model": "bge-m3",
    "apiKey": "ollama",
    "topK": 3
  }
}
```

| 配置 | 默认值 | 临时覆盖与说明 |
| --- | --- | --- |
| workspace | "." | --workspace 指定目录，相对路径按启动位置解析 |
| fileAccess | "read" | --read-only 只读，--allow-create-file 仅增加新建权限，--allow-write 允许新建和编辑。对应 read、create、write，写入始终逐项审批 |
| rag.enabled | false | --rag、--no-rag 优先于 RAG_EXPERIMENT=1 或 0，再回退到配置 |
| rag.rebuild | false | --rebuild 本次开启检索并跳过缓存恢复 |
| rag.modelId | 空字符串 | RAG_MODEL_ID 可覆盖，用于区分同名模型的不同版本 |
| maxIterations / maxRepeatedToolCalls | 20 / 2 | 主任务最大轮次与相同参数调用限制 |
| llmTimeoutMs / llmMaxRetries | 180000 / 2 | 单次模型请求超时与重试次数 |
| toolTimeoutMs / maxToolConcurrency | 10000 / 4 | 工具超时与只读工具并发上限 |
| reserveFinalIteration / noColor | false / false | 预留最后一轮收尾、关闭彩色显示 |
| context | 见模板 | 上下文窗口、输出预留、安全余量、常态及压缩后的工具输出长度 |

向量检索需要兼容 OpenAI Embeddings 的服务。本机 Ollama 可先运行 `ollama pull bge-m3`。启用后会把指定目录下符合过滤规则的源码和检索词发给该服务，使用远程地址前请确认允许传输这些内容。rag.apiKey 可引用环境变量。directory 必须位于工作区内，默认 src，可用 "." 指定整个工作区。索引失败仍可使用关键词搜索。

启动时建立索引，每次语义检索前增量更新。rag.cache 默认开启，含代码片段的快照按工作区、目录、模型和分块配置隔离存放在 `~/.dev-agent/indexes/`。关闭缓存会停止读写，不会删除已有快照。rag.timeoutMs 为启动建索引的超时，运行中查询受 toolTimeoutMs 限制。分块使用 chunkSize 和 overlap，扫描受 maxFiles、maxFileSize、maxTotalBytes 限制，文件大小以字节计。流式输出固定开启，运行时只支持 Graph。

### 1. 安装依赖（源码开发）

使用 Node.js 24 或更高版本。

```bash
npm install
# macOS：代码搜索依赖 rg 可执行文件
brew install ripgrep
rg --version
```

### 2. 配置环境变量

```bash
cp .env.example .env
```

配置模型供应商：

```env
LLM_API_KEY=your_api_key
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=your_model_id
```

本项目通过 OpenAI 兼容协议接入模型服务。

不同供应商的扩展字段、工具调用能力及推理模式可能存在差异。

**不要将包含真实 API Key 的 .env 文件提交到 Git 仓库。**

### 3. 启动 CLI

从项目根目录启动。Skill 文件名统一为 `SKILL.md`。当前 mcp.json 配置包含 project-info、filesystem 和 chrome-devtools（WebMCP 实验）；npx 可能联网安装并执行包，仅在可信测试工作区运行。Chrome DevTools 白名单包含页面查询、快照、截图、WebMCP 工具发现/执行及 click/fill，可能产生页面操作副作用；MCP 不受本地文件工具权限约束。按需移除不使用的 Server 配置后重启。

```bash
# 默认 Graph，CLI 始终开启正文流式输出
npm run dev
AGENT_RUNTIME=graph npm run dev

# 从 dev-agent 目录启动，指定另一个项目，只读
npm run dev -- --workspace /path/to/project

# 在指定项目中逐项审批创建文件
npm run dev -- --workspace /path/to/project --allow-create-file

# 在指定项目中逐项审批创建和编辑
npm run dev -- --workspace /path/to/project --allow-write
```

AGENT_RUNTIME 仅接受 graph，legacy 与其他非法值会报错；启动日志显示当前 Runtime。

#### 工作区与文件审批

**行为变更**：未传 `--workspace` 时，CLI 使用进程当前目录。单独运行 `npm run dev -- --allow-create-file` 会把获批文件写入当前项目，旧版的临时输出目录已取消。先核对启动时的 `[Workspace]` 绝对路径。使用 npm 脚本时进程通常位于 dev-agent 包根目录，操作其他项目请显式传入路径。

`--workspace` 接受已有目录的绝对或相对路径。内置工具共享该目录，默认只读。`--allow-create-file` 仅启用创建，`--allow-write` 同时启用创建和编辑。两个开关同时传入时按后者处理。Agent 的环境文件、MCP、插件和内置 Skill 仍从宿主安装目录加载。第三方进程的权限独立管理。

创建文件时，模型生成参数的同时会在终端逐行流式预览文件内容，支持的文件类型按扩展名进行语法高亮。正文完整预览过时，审批环节只显示文件摘要（工具名、绝对路径、UTF-8 字节数、行数，以及空文件/末尾无换行提示），不再重复输出正文。若生成阶段未完整展示，则在审批时一次展示完整内容。普通回答和流式回答均可高亮标注语言的 Markdown 代码块（例如 ts、js、python），流式代码按行显示。输入 `/history` 可以查看带原始行号的 `read_file` 结果。

编辑已有文件时，终端会显示路径、权限和完整 Diff。支持 256 色或真彩色的交互终端会显示增删统计、行号、红绿背景和代码语法高亮。设置 `NO_COLOR=1`、重定向输出或高亮失败时使用纯文本。审批后如果检测到路径、内容或权限变化，本次编辑会中止。最终检查和文件替换之间仍有短暂的竞态窗口。

使用 Node.js 24 和 `--allow-write` 时，输入 `/edits` 查看工作区的成功编辑，或用 `/edits src/index.ts` 按工作区相对路径筛选。记录按数据库序号从早到晚排列，包含时间、前后内容摘要和权限。仅记录启用历史后的 `edit_file` 操作，创建文件、拒绝审批、外部手工修改及旧快照不补录。`/history` 仍显示会话。

在 `--allow-write` 模式下，`/undo` 撤销工作区最近一次尚未撤销的编辑。`/rollback 3` 撤销第 3 条编辑，恢复到该次编辑之前。若同一文件已有后续编辑，先从最新一条开始撤销。其他文件的历史互不阻塞。新建文件不在撤销范围内。

命令在本地展示完整反向 Diff 和权限变化。只有输入 y 才执行，回车、n 或 Ctrl+C 取消。审批前和替换前核对内容及权限，冲突时停止。撤销后原记录在 `/edits` 中标记为已撤销，快照保留。命令不经过模型，也不改写对话历史。

内置 `node:sqlite` 将记录保存在 `~/.dev-agent/workspaces/<workspaceId>/edits.sqlite`，不复制文件正文。数据库写入准备失败会阻止编辑。文件替换与 SQLite 提交之间若进程崩溃，可能出现已写入但缺少历史的情况。

写入模式会在 `~/.dev-agent/workspaces/<workspaceId>/snapshots/` 保存编辑前的原始字节。workspaceId 取工作区规范绝对路径的 SHA-256，移动项目后会使用新的目录。快照可能包含敏感信息，目前没有自动清理。

例如，输入“请创建 add.ts 和 subtract.ts，分别实现加法和减法”。模型请求创建文件时，正文先流式预览，审批时终端只显示文件摘要。

| 输入 | 效果 |
| --- | --- |
| `y` | 批准当前文件 |
| `n` | 拒绝当前文件，模型会收到拒绝结果 |
| Ctrl+C | 取消本轮任务，放弃未提交的会话历史 |

同一批请求逐项询问，收齐决定后才恢复执行。等待审批时取消不会写入该批文件。已经提交的文件不会因后续取消或失败而自动删除。

`ChatSession.sendWithTools()` 收到 `onApproval` 时负责循环处理暂停。没有回调时沿用 `run()`，遇到审批会清理任务并报错。

在程序中使用同一个 `GraphAgentRuntime` 实例完成审批：

1. 调用 `start(messages, options)`。收到 `interrupted` 时，向用户展示 `approvalRequest` 中的目标路径和内容。
2. 为本批每个调用收集批准或拒绝决定，连同任务 ID、请求 ID 和对应指纹传给 `resume(taskId, response)`。预校验失败时可以更正后重试。
3. 恢复后可能再次暂停。每轮使用最新的请求，直到 `completed` 才读取 `result`。重启进程后无法恢复。

运行 `npm test -- tests/core/graph-agent-hitl.test.ts tests/core/cli-approval.test.ts` 可离线验证完整流程。测试使用 Mock 模型和真实临时目录。

可用 `npm test -- tests/core/approval.test.ts tests/core/tool-policy.test.ts tests/core/tool-guard.test.ts` 离线验证审批和权限模块。未声明权限的工具默认需要审批，宿主不支持其审批时会拒绝调用。这也影响已注册但未声明权限的 MCP 和子 Agent 工具。

### 4. Function Calling 实验

```bash
npx tsx src/playground/function-calling.ts
```

独立验证模型决策、本地工具执行及工具结果反馈流程。

### 5. MCP 集成实验

```bash
npx tsx src/playground/mcp-manager.ts
```

通过真实 stdio Server 验证配置、发现、Schema 适配、调用、非法参数、预取消及关闭接口。需要 Node/npm 与可用的第三方 MCP 包；不调用 LLM。Day 15 未单独重跑此脚本。

```bash
npx tsx src/playground/mcp-cancel-test.ts
```

独立启动自研取消实验 Server，验证主动取消、超时 Signal、远端定时器停止与连接复用；无需 LLM。

### 6. LangGraph 基础实验

```bash
npx tsx src/playground/langgraph-basic.ts
npx tsx src/playground/langgraph-parallel.ts
npx tsx src/playground/langgraph-stream.ts
```

独立文本处理工作流，不调用 LLM。验证局部状态更新、Reducer、Fan-out / Fan-in、Superstep 冲突及 updates / values / custom 事件。

### 7. LangGraph 动态路由与 Agent 实验

```bash
npx tsx src/playground/langgraph-routing.ts
npx tsx src/playground/langgraph-loop.ts
npx tsx src/playground/langgraph-command.ts
npx tsx src/playground/langgraph-agent.ts
```

验证条件路由、业务循环与 recursionLimit、Command 动态跳转/Fan-out、Mock Agent 多轮工具调用与错误恢复。使用固定模拟响应，不调用真实模型或文件工具。

### 8. GraphAgentRuntime 回归实验（Mock，无真实模型请求）

```bash
npx tsx src/playground/graph-agent-runtime.ts
npx tsx src/playground/graph-agent-reliability.ts
npx tsx src/playground/graph-agent-differential.ts
```

### 9. Checkpoint 与 Persistence 实验

```bash
npx tsx src/playground/langgraph-checkpoint.ts
npx tsx src/playground/langgraph-recovery.ts
npx tsx src/playground/langgraph-persistence-test.ts
# 手动跨进程实验：每次新任务使用未用过的 taskId
npx tsx src/playground/langgraph-persistence.ts start demo-task-1
npx tsx src/playground/langgraph-persistence.ts resume demo-task-1
```

默认数据库为 ./checkpoints.sqlite；可通过 CHECKPOINT_DB_PATH 指定路径。自动化测试独立创建临时数据库并清理，不接触日常数据库。

### 10. Human-in-the-loop 实验

```bash
npx tsx src/playground/langgraph-interrupt-test.ts
npx tsx src/playground/langgraph-approval-test.ts
npx tsx src/playground/langgraph-approval-modify-test.ts
npx tsx src/playground/langgraph-multiple-interrupts-test.ts
npx tsx src/playground/langgraph-hitl-persistence-test.ts
# 手动实验使用未用过的 taskId
npx tsx src/playground/langgraph-hitl-persistence.ts start hitl-demo
npx tsx src/playground/langgraph-hitl-persistence.ts status hitl-demo
npx tsx src/playground/langgraph-hitl-persistence.ts resume hitl-demo approve
```

HITL_DB_PATH 默认 ./hitl-checkpoints.sqlite；测试使用独立临时数据库。审批工具为 Mock，不执行真实文件写入。新实验使用新 taskId，旧审批 payload 未迁移。

### 11. 真实 Agent 评测

从仓库根目录运行，使用已有模型环境配置、Git 及本地 demo-plugin：

```bash
npx tsx scripts/evaluate-agent.ts
```

会真实请求模型（产生延迟及 API 用量），输出 Graph 各 Case 的结果、失败原因、轮次、工具调用与耗时；JSON 报告保存到 `evaluation-results/`。Day23 的双 Runtime 对照保留于 Git 历史。独立评测 MCP 配置不连接 Chrome。检查失败只记录，不是 CI 发布门槛；脚本未按失败率设置退出码。正式比较应固定规则版本与配置、干净工作区、多次重复；脚本不在当前 tsconfig 的 src 检查范围内。

### 12. 类型检查

```bash
npx tsc --noEmit
```

## CLI 命令

| 命令 | 说明 |
|---|---|
| /history | 查看当前会话历史 |
| /review | 审查当前会话最近一批成功创建或编辑的文件 |
| /review src/index.ts | 按工作区相对路径审查当前文件，只读模式可用 |
| /skills | 查看当前注册的 Skill 数量、名称和描述 |
| /skills refresh | 重新扫描上一次成功的目录配置，成功后同步 System Prompt；失败继续交互 |
| /model [名称或序号] | 查看模型或切换并开启新会话 |
| /clear | 清空会话历史，保留 System Prompt |
| /exit | 退出程序 |
| Ctrl+C（执行中） | 取消当前任务，保留已提交历史并继续交互 |
| Ctrl+C（空闲） | 取消输入等待并退出 |

### 独立只读审查

默认手动触发。用 `AGENT_AUTO_REVIEW=1 npm run dev -- --allow-write` 开启自动审查。主任务正常完成后，如有获批且执行成功的创建或编辑，按文件去重后触发一次。不会在拒绝、取消、回滚或纯问答后自动审查。手动审查读取当前磁盘版本，重启或 /clear 清空最近文件列表。

Reviewer 复用配置的模型，使用独立消息和专用 read_file，仅可读取所选文件的内存快照。自动模式还提供最近一次编辑 Diff 的前 2400 个字符。审查会额外调用模型，未并入主任务 /trace。模型须提供路径、行号、原文片段和问题说明。程序核对引用及文件变化，无法证明语义判断正确，不运行测试或修改代码。

每批最多 8 个文件，沿用编辑工具的路径、类型和大小限制（ts、tsx、js、jsx、json、md，每个最多 1 MiB）。每次最多 6 轮、12 次有效读取、120 秒。部分行未读会标记；文件不支持、审查超时、输出格式错误或引用不匹配时提示审查未完成，不撤销已写入的文件。

## 可用工具

| 工具 | 说明 |
|---|---|
| get_current_time | 获取指定时区的当前时间 |
| list_directory | 查看工作区目录结构，用 `.` 列出根目录 |
| read_file | 读取工作区内允许的 UTF-8 文本文件 |
| create_file | 可选注册。在工作区已有目录中新建 UTF-8 文本，CLI 逐项审批后创建，禁止覆盖 |
| search_code | 默认从工作区根目录搜索字面量文本，返回路径、行号、代码与截断标记 |
| load_skill | 加载已发现 Skill 的完整指令 |
| mcp_project-info_get_project_info | 查询项目基本信息、依赖或 npm scripts |
| mcp_filesystem_* | 配置驱动发现的第三方文件系统能力（当前白名单为查询） |
| mcp_chrome-devtools_* | WebMCP 实验及页面操作能力，按白名单开放 |

示例参数：

```json
{
  "timezone": "Asia/Shanghai"
}
```

### 文件工具访问边界

以下边界仅适用于内置工具，第三方 MCP 的权限需单独管理。

**创建文件**。`create_file` 只接受 `fileName` 和 `content`，返回 `fileName` 和 `bytesWritten`。使用 `/` 分隔路径，如 `src/utils/add.ts`。每段最多 255 个 UTF-8 字节，首字符为汉字、ASCII 字母或数字，其余字符还允许 `.`、`_` 和 `-`。父目录必须已存在，拒绝隐藏路径、目录跳转、链接重定向和受限配置文件。正文按 UTF-8 计，最多 64 KiB。工具先写临时文件，再通过硬链接发布，要求文件系统支持硬链接。发布成功后，即使后续对话取消，文件也会保留。

**读取源码**。CLI 内置工具使用工作区相对路径，如 `README.md` 和 `tests/example.ts`。读取和搜索支持 ts、tsx、js、jsx、json、md。通过 `resolve`、`relative` 与 `realpath` 校验逻辑路径及真实路径；拒绝空路径、绝对路径和越界符号链接。读取仅允许普通文件、指定扩展名及不超过 64 KiB 的内容，并拒绝常见敏感文件名。`read_file` 支持 `startLine`（1-based，默认1）、`limit`（默认200、最大500），返回原始文本的连续行切片、实际 startLine/endLine、totalLines、hasMore；复用 LineMap 保留原换行。仍完整读取受限文件后切片，非流式 I/O。

这是可信本地工作区的基础控制，不是生产级沙箱；仍存在竞态及敏感信息识别不完整等风险。文件内容会进入模型上下文，不应将真实密钥交给工具。

## 扩展工具

推荐通过 `defineTool` 定义工具，名称、描述、参数规则与业务逻辑各自明确，无需手写 JSON Schema 或重复校验。

```typescript
import { z } from 'zod';
import { defineTool } from './define-tool.js';

export const echoTool = defineTool({
    name: 'echo',
    description: 'Return the provided text',
    parameters: z.strictObject({
        text: z.string().min(1).describe('Text to return'),
    }),
    async execute(args) {
        return args.text;
    },
});
```

注册工具：

```typescript
registry.register(echoTool);
```

Registry 自动收集工具 Schema，并根据模型返回的工具名称执行对应实现。

## 自动化测试

使用 Vitest 进行单元测试，通过 Mock 隔离模型服务及其他外部依赖。

### 运行测试

```bash
npm test
```

### 监听模式

```bash
npm run test:watch
```

### 覆盖率

```bash
npm run test:coverage
```

### 测试结果

Day 26-C4（2026-12-30）在 `5a1680c` 通过源码类型检查和全量测试（93 个文件，2574 项）。LangGraph 1.8.2 已通过子 Agent 超时取消回归测试。

Day 26-C3（2026-12-27）全量 89 个文件、2537/2537 通过。新增 [精确替换测试](tests/utils/apply-exact-edit.test.ts) 和 [文件快照测试](tests/core/snapshot-store.test.ts)。

Day 26-B（2026-12-26）全量 87 个文件、2493/2493 通过。工作区集成测试见 `tests/tools/workspace-tools.test.ts`，真实搜索用例要求安装 ripgrep。

Day 26-A（2026-12-25）新增 15 项 CLI 审批、Session 和取消测试。全量 84 个文件、2440/2440 通过。源码及新增测试通过严格类型检查。详见 [Day26](docs/learning/day26.md)。

Day 25-C（2026-12-25）新增 11 项进程内审批与任务清理测试。全量 83 个文件、2425/2425 通过，源码和新增测试通过严格类型检查。详见 [Day25](docs/learning/day25.md)。

Day 25-A/B（2026-12-24）新增 86 个审批与权限测试。适配测试工具权限后，全量 82 个文件、2414/2414 通过。详见 [Day25](docs/learning/day25.md)。

Day 24（2026-12-23）完成隔离文件创建。全量 79 个测试文件、2328/2328 通过，源码及新增注册测试类型检查通过。真实 CLI 用两轮模型调用创建 `hello.ts`，已核对文件内容。详见 [Day24](docs/learning/day24.md)。

Day 23（2026-12-23）：Graph 为唯一 Runtime；退役后全量 75 文件、2288/2288，源码及迁移测试/评测脚本类型检查通过；真实四组对照双方各 16/16、64/64 Check、0 执行异常（迁移前）。详见 [Day23](docs/learning/day23.md)。

Day 22 学习者本地专项报告（2026-12-22）：评测模块 62/62（Evaluator 6、Checks 29、Runner 10、Suite/Report 12、Persistence 5，分次运行）。Day23 起点已复测全量 2298/2298（75 文件）及源码 typecheck 通过；覆盖率未重测。最后一次真实评测两 Runtime 各 4/4、16/16 检查通过，0 执行异常；Legacy 55.34s/18 轮/17 次工具调用，Graph 59.10s/13 轮/13 次。两个 JSON 保存成功（本地日志，未读取文件内容）。详见 [Day22](docs/learning/day22.md)。

Day 21 学习者本地报告（2026-12-21）：70 文件、2236/2236（1.75s）；净增 33 项：工具发现5、分片聚合15、SDK 流式7、流式可靠性6。真实 CLI 验证 legacy/graph、正文增量、工具决策及 Graph 取消/历史/后续问答。最终独立 typecheck、tests 类型检查及覆盖率待确认，AI 未独立执行测试。详见 [Day21](docs/learning/day21.md)。

Day 20 学习者本地报告（2026-12-20）：67 文件、2203/2203（1.67s）；Task1 后 2169/2169 且源码 typecheck 无报错输出，最终单独 typecheck 与独立 tests 类型检查待确认。Legacy/Graph 收尾专项合计49/49；真实探索实验同题 6→10→5 轮，最后一次完成，零语义工具调用；DeepSeek 真实最终轮次正文异常仍未解决。AI 未独立执行测试或重测覆盖率；详见 [Day20](docs/learning/day20.md)。

Day 17 学习者本地报告（2026-12-13）：44 文件、1091/1091（1.17s），净增 444；插件专项 290、双 Runtime 激活契约 22/22，真实插件 Playground 8/8；真实 legacy/graph Chrome MCP 动态激活及跨 run 隔离、demo-plugin 启用/禁用 CLI 验证通过。最终 npm run typecheck 无错误。旧 Session Mock 补注册、Subagent 拒绝断言更新后全量通过。AI 未独立运行测试或重测覆盖率。

Day 16 学习者本地报告（2026-12-12）：27 文件、647/647（759ms），较 Day 15 净增 81；Loader 88、load_skill 11、Session 11、System Prompt 7，专项 117/117（包含于全量）；专项 typecheck 通过，最终全量后的独立 typecheck 输出未提供。真实 CLI 6/6 据学习者确认，覆盖用户 Skill、模型加载、正文更新、新增刷新、失败保护及删除同步。AI 核对远程源码，未独立运行测试或重测覆盖率。

Day 14 学习者本地报告（2026-12-10）：25 文件、501 passed / 1 skipped（502），1.34s；新增 51 正式用例，46/46 Playground；此前 typecheck 通过。Case 08 在 LangGraph 1.7.7 受嵌套 Signal 缺陷影响，临时依赖补丁专项验证通过，待正式发版后全量复测。远程读取时 Case 08 未 skip，调试日志仍在；未独立运行或重测覆盖率。

Day 15 学习者本地报告（2026-12-10）：26 文件、566/566 通过；Adapter 38/38、Manager 31/31、Registry Batch 16/16；真实 stdio 取消实验 5/5（Client 本地取消延迟 0.16ms）；typecheck 据学习者确认通过。专项已包含在全量测试中（Playground 除外）。未独立运行或重测覆盖率；此次全量无 skip，不代表已核验 LangGraph 正式依赖修复。

Day 12 本地报告（2026-12-06，收尾前）：Interrupt 15/15、Permission 12/12、Approval 18/18、Modify 33/33、Multiple Interrupts 23/23、Persistent HITL 24/24，共 125/125（分次耗时合计约 14.68s）。学习者报告全量回归无问题，未提供具体 Vitest 数量/耗时或单独 typecheck 输出。收尾将真值表迁入 Approval 测试（30 项），五个脚本可复跑 125 项；收尾后结果待确认，未重测覆盖率。

Day 11 本地报告（2026-12-05，收尾修复前）：Checkpoint 14/14（32.71ms）、Recovery 15/15（33.10ms）、Persistence 14/14（7625.09ms），共 43/43 Playground；正式 Vitest 22 文件 451/451（625ms），npx tsc --noEmit 通过。收尾仅修复 Playground 异常处理、历史迭代及测试诊断，待复测；未新增正式测试或重新运行覆盖率。

Day 10 本地报告（2026-12-04）：正式 Vitest 22 文件、451/451（710ms），新增 Graph 专项 16/16（51ms）；Graph Loop 33/33（78.83ms）、LLM 可靠性 30/30（8278.82ms）、工具可靠性及差分 18/18（361.85ms），共 81 个当前版本 Playground 用例，另计早期单节点 13/13。新增差分测试首次因 Mock 参数引用在调用结束后才复制而失败（450/451），提交 d1083d6 改为调用时快照并断言每轮消息数，复测全过。Day 10 最新 typecheck 输出未确认；覆盖率见下表。

### 覆盖率报告（2026-12-04）

| 模块 | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| All files | 94.06% | 89.28% | 96.07% | 93.97% |
| agent.ts | 100% | 100% | 100% | 100% |
| agent-support.ts | 95.45% | 90.32% | 100% | 95.23% |
| graph-agent.ts | 92.06% | 82.75% | 100% | 92.06% |
| context-manager.ts | 100% | 100% | 100% | 100% |
| token-estimator.ts | 100% | 100% | 100% | 100% |
| llm.ts | 12% | 0% | 25% | 12% |
| session.ts | 96.77% | 100% | 85.71% | 96.77% |
| registry.ts | 100% | 100% | 100% | 100% |
| get-current-time.ts | 100% | 100% | 100% | 100% |
| define-tool.ts | 100% | 100% | 100% | 100% |
| list-directory.ts | 100% | 50% | 100% | 100% |
| read-file.ts | 88% | 76.92% | 100% | 88% |
| search-code.ts | 100% | 100% | 100% | 100% |
| safe-path.ts | 100% | 100% | 100% | 100% |
| reliability.ts | 100% | 95.45% | 100% | 100% |
| ripgrep.ts | 98.14% | 96.55% | 100% | 98.14% |
| mcp/client.ts | 100% | 100% | 100% | 100% |
| mcp/adapter.ts | 100% | 100% | 100% | 100% |
| mcp/manager.ts | 100% | 100% | 100% | 100% |
| mcp/project-server.ts | 100% | 100% | 100% | 100% |
| skills/loader.ts | 100% | 100% | 100% | 100% |
| load-skill.ts | 100% | 100% | 100% | 100% |

整体报告包含测试辅助模块 `workspace.ts`。覆盖率不是正确性或安全性的证明。

### 测试策略

- 使用 Mock 和 Spy 隔离外部依赖。
- 使用 Test Factory 减少重复测试数据。
- 使用 Fake Timers 控制系统时间。
- 使用真实临时文件系统测试路径、符号链接和大小边界。
- 使用消息快照验证每轮模型请求的上下文；给 Mock 设置兜底行为避免意外网络请求。
- 使用参数化测试验证边界条件。
- 使用故障注入验证异常情况下的会话状态一致性。
- 注入固定成本估算器，验证连续窗口、每轮裁剪、预算超限阻止请求、流式提前退出及完整历史保留。
- Fake Timers 精确验证超时、退避上限、取消及定时器清理；Mock 验证模型重试不重放工具、全局取消与历史保护。
- 优先覆盖关键业务行为，而非单纯追求覆盖率数字。

单元测试无需真实模型 API 请求。

## 设计决策

### 1. 职责分离

将模型调用、会话管理、工具注册和用户交互拆分为独立模块。

LLMClient 不负责工具执行，ToolRegistry 不负责模型调用，ChatSession 负责会话状态，GraphAgentRuntime 负责执行协调。

### 2. 模型供应商配置

通过依赖注入传递模型配置。

当前直接复用 OpenAI SDK 协议类型，优先降低实现复杂度，暂不引入额外的供应商适配层。

### 3. 可扩展工具架构

通过统一 Tool 接口及 Map 注册中心，实现工具描述与执行逻辑的统一管理。

遵循开闭原则：新增工具时，无需修改核心分发逻辑。

### 4. 信任边界

模型生成的工具参数属于不可信输入。内置工具通过 Zod 校验；MCP Adapter 仅校验参数对象，具体契约由 Server 校验。权限与业务约束仍由程序执行。

TypeScript 类型与 JSON Schema 描述不能替代运行时校验。工具执行前需要验证参数结构、类型及业务语义。

### 5. 状态一致性

采用临时上下文与成功后统一提交的策略。

```text
Current State
      |
Build Temporary Context
      |
Execute LLM Request
      |
Execute Tools (if needed)
      |
Generate Final Response
      |
Validate Response
      |
      +-- Success: Commit State
      |
      +-- Failure: Preserve Original State
```

在串行调用条件下，避免失败请求导致历史消息污染。

该策略仅保证内存中的会话状态一致性，不保证外部工具副作用的回滚。

### 6. 流式抽象

使用 AsyncGenerator 作为流式数据传递接口：

```text
LLM Provider
    |
OpenAI SDK
    |
LLMClient.streamChat()
    |
ChatSession.streamSend()
    |
CLI
```

模型调用层与会话层不直接依赖终端输出。

Agent 工具对话另有结构化流式链路（Day21）：

```text
SDK ChatCompletionChunk → StreamAccumulator → 完整 ChatCompletionMessage → Runtime 工具执行/Task 返回 → Session 成功提交
                         └─ 正文增量 → streamComplete → completeWithReliability → AgentEvent → CLI
```

每次模型尝试独立累加 choice.index=0，按 tool_call.index 重组 id/name/arguments，拼接 content/refusal；记录 finish_reason，消费结束后仅接受 stop/tool_calls，工具参数仍由原执行层解析与校验。无事件回调时保持非流式。AgentEvent 按轮发送 model_start、model_retry（重试时）、text_delta、tool_call_delta、model_end（成功时，含 hasToolCalls）；Graph 通过 Runtime Context 注入回调，不写入 State。CLI 默认输出等待提示及正文增量，避免最终重复打印。工具仍在完整消息后串行执行，取消或失败不提交 Session；已经展示的部分正文不可撤回。

### 7. 异常处理

采用分层异常处理策略：

- LLMClient：响应校验与异常传播。
- ToolRegistry：工具寻址与执行异常传播。
- Tool：具体参数校验与业务执行。
- GraphAgentRuntime：工具异常反馈与迭代控制。
- ChatSession：会话状态一致性。
- CLI：异常反馈与交互生命周期管理。

### 8. 可测试性

通过依赖注入与模块解耦，使核心逻辑可以独立测试。

使用可控的模型响应、工具结果及异常模拟，验证 Agent 执行流程，而不依赖真实 LLM 输出的随机性。

## 开发进度

| 阶段 | 状态 | 记录 |
|---|---|---|
| Day 1：LLM 对话引擎 | 完成 | [学习日记](docs/learning/day01.md) |
| Day 2：Function Calling | 完成 | [学习日记](docs/learning/day02.md) |
| Day 3：Agent Loop | 完成 | [学习日记](docs/learning/day03.md) |
| Day 4：Tool Schema 与 Zod | 完成 | [学习日记](docs/learning/day04.md) |
| Day 5：Context Management | 完成 | [学习日记](docs/learning/day05.md) |
| Day 6：Reliability | 完成 | [学习日记](docs/learning/day06.md) |
| Day 7：Integrated Practice | 完成 | [学习日记](docs/learning/day07.md) |
| Day 7 Bonus：MCP & Skills | 基础接入完成，验收待补 | [学习记录](docs/learning/day07-bonus.md) |
| Day 8：LangGraph Fundamentals | 学习完成，部分测试待确认 | [学习日记](docs/learning/day08.md) |
| Day 9：Conditional Routing | 完成，73/73 Playground | [学习日记](docs/learning/day09.md) |
| Day 10：Graph-based Agent | 核心完成，正式测试 451/451，Review 待优化 | [学习日记](docs/learning/day10.md) |
| Day 11：Persistence & Checkpoint | Playground 43/43，正式接入待后续 | [学习日记](docs/learning/day11.md) |
| Day 12：Human-in-the-loop | 学习完成，125/125 本地通过记录，收尾复测待确认 | [学习日记](docs/learning/day12.md) |
| Day 13：Subgraph & Subagent | 学习完成 | [学习日记](docs/learning/day13.md) |
| Day 14：Integrated Practice | 核心集成完成，Case 08 正式依赖修复仍待核实 | [学习日记](docs/learning/day14.md) |
| Day 15：MCP Engineering | 完成，566/566 全量测试、5/5 真实 stdio 取消 | [学习日记](docs/learning/day15.md) |
| Day 16：Skills Engineering | 完成，647/647 全量测试、6/6 真实 CLI | [学习日记](docs/learning/day16.md) |
| Day 17：Plugin & Tool Discovery | 完成，1091/1091 全量、8/8 插件 Playground、真实双 Runtime 与插件启停 | [学习日记](docs/learning/day17.md) |
| Day 18：RAG Fundamentals | 完成，1304/1304 全量、真实 BGE-M3 小样本 8/8 Top-1 | [学习日记](docs/learning/day18.md) |
| Day 19：Codebase Retrieval | Task 1–5 完成，真实源码索引与恢复验证；语义 Tool 仅 experiment | [学习日记](docs/learning/day19.md) |
| Day 20：Context Engineering | 主体完成，2203/2203；两级裁剪、按行读取、可选最终轮次；DeepSeek 真实兼容性待解决 | [学习日记](docs/learning/day20.md) |
| Day 21：Integrated Practice & Streaming | 主体完成，2236/2236；真实任务对照、多词评分、双 Runtime 流式接入 | [学习日记](docs/learning/day21.md) |
| Day 22：Evaluation | 主体完成，62/62 专项；双 Runtime 冒烟评测、轨迹检查、报告持久化；全量 2298/2298（Day23 补测） | [学习日记](docs/learning/day22.md) |
| Day 23：Runtime Migration | 完成；迁移前 2304/2304，退役后 2288/2288；双 Runtime 四组各 16/16 | [学习日记](docs/learning/day23.md) |
| Day 24：File Mutation & Security | 完成。隔离创建、拒绝覆盖、取消与并发测试、真实 CLI 验证 | [学习日记](docs/learning/day24.md) |
| Day 25：Human-in-the-loop | 完成进程内审批与恢复 | [学习日记](docs/learning/day25.md) |
| Day 26-A：CLI 人工审批 | 完成逐项审批、多轮恢复、取消清理和历史提交 | [学习日记](docs/learning/day26.md) |
| Day 26-B：Workspace | 完成工作区注入、路径策略和审批创建 | [学习日记](docs/learning/day26.md) |
| Day 26-C4 | 文件编辑、Diff 审批、权限复核与终端代码高亮 | [学习日记](docs/learning/day26.md) |
| Day 26-C1 至 C3 | 审批适配器、精确替换、Diff 生成、内容寻址快照 | [学习日记](docs/learning/day26.md) |

Day 6 真实 DeepSeek CLI：正常时间查询（2 轮/1 工具），代码分析在第 3 轮请求阶段取消（此前 6 次只读工具调用），/history 保留之前成功历史，随后时间查询正常，空闲退出无异常堆栈。真实历史裁剪未触发；网络超时、重试及工具执行中取消主要由 Mock 验证。

更多信息：[完整学习路线](docs/roadmap.md) · [当前交接状态](docs/progress.md)。

Day 7：学习者本地 Playground 97/97；真实 CLI 验证搜索定位、跨文件理解、截断感知、权限错误恢复和任务取消。上下文日志出现 removedTurns=2。学习者本地报告：15 个测试文件、351/351 通过（新增 67，其中 search-code 48、ripgrep 19），386ms；覆盖率运行 444ms，同样 351/351；Statements 93.27%、Branches 89.05%、Functions 94.52%、Lines 93.15%，含 helper；npm run typecheck 通过（src 范围）。

Day 7 Bonus：学习者报告 MCP Playground 10/10（1666.26ms），真实 CLI 4 个场景完成，Skill 自动激活后第 4 轮 LLM 请求 60s 超时，完整审查报告未验证。修复后 MCP Playground 10/10（17576.46ms）；完整 Skill 审查仍待复测。Day 8 已重新运行正式回归与类型检查，并补充 84 个 MCP & Skills 单元测试；完整 Skill 审查仍待复测。

## 当前局限

- 代码语义检索可通过 rag.enabled 启用，支持 JSON 快照恢复到线性扫描内存索引；快照指纹仅比较调用方提供的模型 ID 与切分配置，不自动核验模型权重版本，未绑定实例的仓库/模型身份。rename 原子替换不保证断电持久性，无 fsync、多进程锁、向量拆批、完整 gitignore、严格文件系统原子快照/安全沙箱或生产工具接入。快照含源码与向量，仅适合可信本地缓存（`.cache/` 已忽略）；评测样本小，Playground 可能影响排序，精确符号仍宜结合 ripgrep。

- 工具发现已支持多关键词评分，但短词/常见词可能激活无关工具、跨语言语义仍不足；Day21 真实样本发现次数下降但任务耗尽。更系统的召回/精度与完成率评测、阈值、LLM 或 Embedding 检索、停止策略待研究。
- Plugin 启动时连接并注册全部启用 MCP；尚无懒连接、运行时注册/卸载、tools/list_changed 同步或显式信任审批。路径校验和回滚不是 OS 沙箱或外部事务；激活集合不是授权边界。完整工具结果仍可能膨胀或暴露敏感 URL 参数，模型可见正文已有两级预算，原始执行/存储预算、脱敏和日志分级待补。

- Graph 是唯一 Runtime。审批参数绑定和执行前复核已实现，`MemorySaver` 支持同一实例内恢复，CLI 已支持审批，跨进程恢复仍待接入。SQLite 实验仅在 Playground 验证。尚无工具幂等性保障，Session 失败不会撤销已提交的文件。

- MCP 已支持 Signal 透传和注册状态回滚；协作取消不保证任意第三方工具停止。关闭失败未追踪，正在执行的任务尚无优雅关闭机制；异常退出检测和自动重连待实现。
- MCP 白名单不是 OS 沙箱；第三方包未锁定版本，第三方工具参数/执行级输出预算、可信进程隔离和 SDK 自动分页边界实测待补。
- Skill 路径/类型/大小检查与读取之间仍存在 TOCTOU；尚无并发刷新控制、刷新取消、跨 Registry/Prompt 事务或显式目录信任审批。旧 Tool Message 中已加载的正文不会随刷新撤销；metadata/正文不是权限边界。CLI /skills 空列表目前仅显示数量 0，未单独输出空列表提示。

- CLI 默认流式传输正文。创建文件时按收到分片的顺序排队，队首逐行显示“生成中，尚未写入”。单包返回直接展示正式审批。取消、失败和重试会丢弃预览缓存，已打印的行仍留在终端。待完整消息到达后才展示审批，工具仍串行执行。
- 搜索先缓冲后解析，尚无流式提前终止、分页、结果排序或 Playground 噪声过滤；read_file 支持按行切片但仍整读受限文件。
- Streaming Function Calling 仅处理 0 号候选与标准 function call；仅预览 create_file 的代码，不展示 reasoning/refusal、原始参数或实际 Usage，未验证所有 Provider；异常或取消时不发送成功的 model_end。
- 自定义 Zod refine 约束不一定能导出至 JSON Schema；当前工厂采用同步解析，尚不支持异步校验。模型对工具权限的理解仍可能有误。
- 已有基础文件访问控制、单次工具超时与取消，尚无生产级权限沙箱；非协作任务可能在超时后继续运行。
- 工具错误反馈已实现，Day 7 真实模型已验证路径权限错误后的自主恢复。
- 会话历史存储于内存中，暂不支持持久化。
- 当前会话管理以串行请求为前提，尚未实现并发控制。
- 已有启发式输入预算与滑动窗口；估算不是模型真实 Token 上界，未限制 API 输出长度。Day 10 真机 Review 第 5 轮估算 26105、第 6 轮本地 ContextManager 拒绝（预算 26624），Skill 已加载但完整报告未完成；Day20 已实现两级正文预算和按行读取，Day21 新的有界 Review 有完成及迭代耗尽样本，事实准确性仍待评测，原 Day10 同口径复测未确认；自动重复探索检测、LLM Compaction、ArtifactStore/Offloading、Prompt Cache 测量均未实现。
- 完整内存历史仍持续增长；消息分组不验证每个 tool_call_id 的协议完整性。
- 无法回滚已执行工具产生的外部副作用；无幂等性保障、整体 Deadline、Jitter 或 Retry-After 处理；429 尚未区分额度耗尽。
- 自研可靠性策略仅接入 Agent 工具对话路径；客户端取消不证明远端推理或计费停止，Ctrl+D 等边界未单独实测。
- LLMClient 测试覆盖仍偏低；源码类型检查不包含 tests，覆盖率统计包含 helper。
- 已有独立确定性评测脚本，尚未实现生产请求实时输出验证、分类指标/硬性安全门槛、Judge、实际 Usage 或自动重复 Benchmark；评测报告不保存完整可重放环境，失败前的轨迹、异常评测及中断后的部分 Suite 未持久化。Day 7 真实 CLI 已触发历史裁剪，普通及流式链路有 Mock 测试，Day21 Agent 流式链路另有真实双 Runtime 验证。

## 项目目标

本项目不仅关注 Agent 功能的实现，更关注其背后的工程设计。

- 理解底层原理，先实现再抽象。
- 保持简单，避免不必要的复杂度。
- 分离模型决策与程序执行，将模型输入视为不可信。
- 让 AI 系统可靠、可维护、可观测。
