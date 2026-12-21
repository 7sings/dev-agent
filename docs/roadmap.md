# 28 天 Agent Engineering 学习路线

目标：以 TypeScript / Node.js 为主，从零理解 Agent Runtime，逐步掌握团队级研发效能 Agent 的设计与工程化。每日约 3 小时，结合实现、测试和复盘，按实际情况调整。

## 第一周：Agent 基础（Day 1–7）

| 天数 | 主题 | 目标 | 状态 |
|---|---|---|---|
| 1 | LLM Chat Engine | SDK 封装、CLI、会话、流式文本 | 完成 |
| 2 | Function Calling | 工具协议、Registry、结构化响应、测试 | 完成 |
| 3 | Agent Loop | Runtime、迭代预算、错误反馈、只读文件工具 | 完成 |
| 4 | Tool Schema & Zod | 运行时参数校验、类型推导、工具定义复用 | 完成 |
| 5 | Context Management | Token 预算、滑动窗口及上下文管理 | 完成 |
| 6 | Reliability | 超时、取消、重试及可靠性边界 | 完成 |
| 7 | Integrated Practice | ripgrep 代码搜索、整合第一周能力、真实 Agent 验收 | 完成 |

**Day 7 Bonus（2026-12-01）**：提前实践 MCP stdio Server/Client、配置驱动接入、Tool Adapter、Skill 元数据与按需加载；基础实现完成，完整 Code Review 验收及关键修复待补。不占用新的课程编号。第三周仍保留 MCP/Skills 的深入工程化内容（权限、取消、动态发现及扩展），Plugin/Subagent 作为候选进阶主题，不视为已实现。

## 第二周：Agent Orchestration（Day 8–14）

以 LangGraph 为主，按以下逐日路线推进；后续根据实践调整。

| 天数 | 主题 | 目标 | 状态 |
|---|---|---|---|
| 8 | LangGraph Fundamentals | State、Node、Edge、Reducer、Superstep、并行与 Streaming | 学习完成，部分测试待确认 |
| 9 | Conditional Routing | 条件边、Command、循环、预算与 Mock Agent 错误恢复 | 完成 |
| 10 | Graph-based Agent | 新增 GraphAgentRuntime，复用真实模型/工具，验证新旧行为与迁移边界 | 完成；正式测试 451/451，Review 待优化 |
| 11 | Persistence & Checkpoint | Thread、历史快照、失败恢复、Replay、SQLite 跨进程恢复、任务生命周期 | 学习完成，43/43 Playground；正式接入待后续 |
| 12 | Human-in-the-loop | 中断、审批、修改参数、多次恢复、SQLite HITL；统一任务接口设计 | 学习完成，125/125 本地记录，收尾复测待确认 |
| 13 | Subgraph & Subagent | 子图与多 Agent 协作、独立上下文与子任务边界 | 学习完成；8 个 Playground，本地分项日志已核对，统一回归/typecheck 待验证 |
| 14 | Integrated Practice | Subagent 正式集成、取消传播源码研究、第二周复盘 | 主体完成；Day 14 有 1 skipped，Day 15 全量无 skip，正式依赖修复待核实 |

## 第三周：Agent Capabilities（Day 15–21）

MCP Server/Client、Skills、RAG、Context Engineering；重点理解如何将能力以可复用、安全的方式接入 Agent。以下为第三周拟定安排，随实践调整。Day 10 实际 Review 暴露当前轮工具链超预算：第三周 Context Engineering 重点增加当前轮安全压缩、工具结果预算、按行读取、重复探索检测与停止策略；Day 13 结合独立 Subagent 上下文探索，不能将 Checkpoint 等同于压缩。暂不改变课程编号。

| 天数 | 主题 | 目标 | 状态 |
|---|---|---|---|
| 15 | MCP Engineering | 白名单、名称约束、取消、生命周期回滚、真实 stdio 验证 | 完成；566/566 全量、5/5 真实取消 |
| 16 | Skills Engineering | 多目录、用户 Skill、安全校验、动态刷新与上下文同步 | 完成；647/647 全量、6/6 真实 CLI |
| 17 | Plugin & Tool Discovery | Manifest、配置、生命周期、按需激活与轮次执行校验 | 完成；1091/1091 全量、8/8 真实插件 Playground、双 Runtime 与插件启停 |
| 18 | RAG Fundamentals | 文档切分、Embedding、相似度、Top-K 与检索契约 | 完成；1304/1304 全量，真实 BGE-M3 小样本检索 8/8 Top-1 |
| 19 | Codebase Retrieval | 安全文件扫描、AST 切分、增量索引、持久化与真实检索评测 | 主体完成；Task 1–5，101 文件/702 Chunk；Day19 2145/2145 后 Retriever 47/47，Day20 累计回归覆盖；语义 Tool 仅 experiment |
| 20 | Context Engineering | 当前轮压缩、工具输出预算、按行读取、重复探索控制 | 主体完成：两级裁剪、按行读取、可选最终轮次预留、真实探索实验；2203/2203；DeepSeek 收尾兼容性及硬重复检测待补 |
| 21 | Integrated Practice & Streaming | 真实只读审查、工具发现评分、流式 Function Calling 与 CLI | 主体完成；70 文件、2236/2236，真实双 Runtime 验证；评测标准化待 Day22 |

Day 17 后续候选（不调整课程编号）：Day 18 已完成独立 Embedding 工具检索实验；Day21 完成关键词分词与评分；混合检索及正式语义接入仍为后续候选；Day 20 增加 search_code/search_tools 歧义、无效探索停止、工具结果预算及脱敏；生产阶段评估 MCP 懒连接、运行时注册/卸载、tools/list_changed、信任审批、细粒度授权及日志分级。当前 ActiveToolSet 仅控制可见性及当轮调用，不等同权限白名单。以上为待研究项，不视为已实现。

### Day19 节奏调整与 Day20 衔接（2026-12-17 至 12-19）

Day19 是多次学习会话的工程里程碑，不要求在一个自然日完成。12 月 17 日完成 Task 1–3 后因认知负荷高先停；12 月 19 日先串讲 RAG 数据流、类型职责与索引概念，再分步完成 Task 4 快照保存/恢复与 Task 5 真实检索。六例文件级语义 Hit@1 3/6、Hit@5 5/6，rg 原问题全部文件命中 2/6、人工关键词 6/6（非同排名口径）。主线尚未接入 Agent Runtime；学习者将最小只读语义 Tool 实验保留在 experiment 分支，与 ripgrep 并存。

### Day20 结果与 Day21 衔接（2026-12-20）

完成两级模型可见工具正文预算（常态16384、压力4096 UTF-16）、复用 LineMap 的按行读取（默认200、最多500行）、两个 Runtime 可选预留最终轮次。学习者最终全量 67 文件、2203/2203（1.67s）；最新独立 typecheck 待确认。真实同题观察：6→10→5 轮（第二次耗尽，第三次加强探索提示后完成）；均未选语义工具，单次观察不能归因。DeepSeek 官方 v4-pro/flash 收尾出现 DSML 正文泄漏，禁止执行的运行时契约 Mock 通过，真实最终答案失败；保留可选策略，默认关闭。详见 [Day20](learning/day20.md)。

Day21 按一个真实有界 Review 任务验证已有能力组合：证据质量、工具调用、Token/Usage、延迟、失败及取消，先明确指标和停止条件；是否从 experiment 正式接入最小语义工具需确认，避免直接合并实验分支。独立 Subagent 按需使用。LLM 摘要 Compaction、ArtifactStore/Offloading、Prompt Cache 测量、自动重复探索检测、Provider 最终回答兼容性、混合检索均为后续候选（未实现）；优先依据实际评测结果安排，不自动纳入 Day21。

### Day21 结果与第四周衔接（2026-12-21）

真实任务对照暴露语义 Tool 被忽略、强制语义检索增大探索开销、多词发现扩大无关激活等问题；样本有限，不能归因。完成关键词评分与可选 Streaming Function Calling：分片累加器、SDK 流式完整响应、可靠性防重复输出、共享 Runtime 事件与 CLI（AGENT_STREAM=1）。真实 legacy/graph 分片、工具决策、取消与历史验证；学习者 70 文件、2236/2236（1.75s），最新 typecheck 待确认。语义 Tool 保留在 experiment，自动停止/独立收尾仅讨论。详见 [Day21](learning/day21.md)。

每日约 3 小时为基准，先定核心目标与停止条件，区分必需、可选与 backlog。一次只推进一个核心任务，减少重复边界测试；扩展需求不得自动加入当天计划。以理解、实际验证和可维护性为目标，而非完成 28 个自然日打卡。

## 第四周：Production Engineering（Day 22–28）

Evaluation、Tracing、可观测性、成本与 Token 管理、并发、可靠性、部署及最终项目整合。

Day22 候选核心主题：Evaluation。先以 Day21 真实任务建立可复测样本、事实与证据判定标准、工具轨迹和成本/延迟记录；区分 Mock 契约与真实模型评测，统一配置并重复采样。先与学习者确认范围，再进行实现；Day23–28 具体逐日安排待定，不自动扩展为所有 backlog。

## 实践原则

先手写关键机制，再使用框架；核心实现由学习者编写，AI 辅助评审及测试。最终项目为 AI 研发效能 Agent，优先关注真实任务、可验证结果与权限控制，而非单纯堆叠功能。
