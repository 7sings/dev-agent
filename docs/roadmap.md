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
| 19 | Codebase Retrieval | 安全文件扫描、AST 切分、增量索引、持久化与真实检索评测 | 主体完成；Task 1–5，真实 src 索引 101 文件/702 Chunk；最近全量 2145/2145，后续 Retriever 专项 47/47，最终回归/typecheck 待确认 |
| 20 | Context Engineering | 当前轮压缩、工具输出预算、按行读取、重复探索控制 | 待开始；可选语义代码 Tool 小实验（先确认） |
| 21 | Integrated Practice | 真实代码审查、验证与复盘 | 待开始 |

Day 17 后续候选（不调整课程编号）：Day 18 已完成独立 Embedding 工具检索实验；关键词分词与评分、混合检索及正式接入移至后续候选（未实现，不追加到 Day19 核心任务）；Day 20 增加 search_code/search_tools 歧义、无效探索停止、工具结果预算及脱敏；生产阶段评估 MCP 懒连接、运行时注册/卸载、tools/list_changed、信任审批、细粒度授权及日志分级。当前 ActiveToolSet 仅控制可见性及当轮调用，不等同权限白名单。以上为待研究项，不视为已实现。

### Day19 节奏调整与 Day20 衔接（2026-12-17 至 12-19）

Day19 是多次学习会话的工程里程碑，不要求在一个自然日完成。12 月 17 日完成 Task 1–3 后因认知负荷高先停；12 月 19 日先串讲 RAG 数据流、类型职责与索引概念，再分步完成 Task 4 快照保存/恢复与 Task 5 真实检索。六例文件级语义 Hit@1 3/6、Hit@5 5/6，rg 原问题全部文件命中 2/6、人工关键词 6/6（非同排名口径）。尚未接入 Agent Runtime。

Day20 可选先做一个受限的 `semantic_search_code` 只读 Tool 实验（需学习者确认）：已构建索引复用、Top-K/工具结果预算、Signal、错误反馈，与 ripgrep 精确搜索并行；不自动注入上下文，不增加混合检索或完整生命周期改造。将真实工具结果用于观察当前轮上下文超预算，优先推进安全压缩；Day21 再进行完整真实代码分析/Review 集成验证。

每日约 3 小时为基准，先定核心目标与停止条件，区分必需、可选与 backlog。一次只推进一个核心任务，减少重复边界测试；扩展需求不得自动加入当天计划。以理解、实际验证和可维护性为目标，而非完成 28 个自然日打卡。

## 第四周：Production Engineering（Day 22–28）

Evaluation、Tracing、可观测性、成本与 Token 管理、并发、可靠性、部署及最终项目整合。具体逐日安排待定。

## 实践原则

先手写关键机制，再使用框架；核心实现由学习者编写，AI 辅助评审及测试。最终项目为 AI 研发效能 Agent，优先关注真实任务、可验证结果与权限控制，而非单纯堆叠功能。
