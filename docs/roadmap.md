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

## 第四周：Production Engineering & Coding Agent（Day 22–28）

目标：从只读研发助手升级为可评测、具备受控文件写入、人工审批与独立 Review 的研发 Agent。Day1–21 的学习成果保持不变，第四周以真实交付任务驱动技术取舍，不以功能数量或自然日截止时间为目标。

| 天数 | 主题 | 核心实践与验收 | 状态 |
|---|---|---|---|
| 22 | Evaluation | 固定 Dataset、规则/轨迹评测、真实双 Runtime 对照、实验元数据和 JSON 报告；实际 Usage 延至 Day27 | 完成，62/62 专项；Day23 补测 2298/2298；最后双 Runtime 4/4、16/16 Check |
| 23 | Runtime Migration | 根据评测结果将 Graph 逐步设为默认，保留 AgentRunner 抽象；功能与失败/取消契约通过后再退役 Legacy，Git 历史保留其学习实现 | 完成，四组真实对照各 16/16；退役后 2288/2288 |
| 24 | File Mutation & Security | 显式启用 `create_file`，在独立临时目录内创建 UTF-8 文本。限制路径和字节数，原子发布并拒绝覆盖 | 完成，2328/2328，真实 CLI 验证通过 |
| 25-A | 审批与权限 | 操作快照、整批校验、Policy 和 Guard | 已完成 |
| 25-B | Graph 审批流程 | 拆分工具节点，按原始顺序收集结果，验证混合审批 | 已完成，2414/2414 |
| 25-C | Checkpoint 与恢复 | 同一 Runtime 内暂停、多轮恢复、任务清理与并发保护 | 已完成，2425/2425 |
| 26-A | Session 与 CLI 审批 | 展示操作、逐项批准或拒绝、循环恢复，完成后提交一次历史 | 已完成，2440/2440 |
| 26-B | Workspace | 指定工作区，统一读取、搜索和审批创建的路径边界 | 已完成，2493/2493 |
| 26-C1 | 审批适配器 | Graph 准备快照，Guard 恢复时复核 | 已完成 |
| 26-C2 | 精确替换与 Diff | 唯一匹配、字面量替换、生成 Unified Diff | 已完成 |
| 26-C3 | 文件快照 | 按内容寻址，原子发布、去重与完整性校验 | 已完成，2537/2537 |
| 26-C4 | 文件编辑与审批 | 核对路径、内容和权限，保存原始字节，审批后原子替换。CLI 支持创建及编辑高亮 | 已完成，见 [Day26](learning/day26.md) |
| 27-A | 工具参数流 | 用分片回放证明 CLI 在模型结束前收到工具参数，保留原有正文和最终消息 | 已完成，2576/2576 |
| 27-B | 增量 JSON 解析 | 从不完整参数中提取 `create_file.content`，正确处理分片转义和多个调用 | 已完成，2583/2583 |
| 27-C | 生成中预览 | 逐行高亮新文件，收流后再展示正式审批。覆盖取消、重试、单包返回 | 已完成，2589/2589 |
| 27-D | 事件与耗时 | 用同一条 Trace 关联模型、工具和审批，分开计量等待用户与实际执行的时间 | 已完成，见 [Day27](learning/day27.md) |
| 27-E | Usage 与评测 | 将供应商实际用量接入 Day22 报告，缺失值保留为未知，用固定样本复测 | 已完成，见 [Day27](learning/day27.md) |
| 28-A | 修改历史 | 用两次成功编辑重建同一文件的版本顺序，失败和拒绝不产生成功记录 | 已完成，见 [Day28](learning/day28.md) |
| 28-B | 人工确认回滚 | 演示相邻版本恢复。文件有新修改时停止并提示冲突 | 已完成，见 [Day28](learning/day28.md) |
| 28-C | 独立只读 Review | 复用 Day13/14 子 Agent。用带已知缺陷的改动验证审查证据和写入隔离 | 已完成，见 [Day28](learning/day28.md) |
| 28-D | 综合交付 | 在隔离项目完成一个有界需求，复核实际文件、测试、用量和审查结果，整理复现说明 | [离线通过，真实模型待验](learning/day28.md) |

### Day27 实践主线

从一个现象开始。生成 `debounce.ts` 时，普通回答能逐行显示，调用 `create_file` 却要等整份文件生成完。先区分供应商何时发送参数、Runtime 何时转发、终端何时能显示第一行，再决定优化哪一段。

1. **27-A 只验证事件。** 在 [流式累加器](../src/core/stream-accumulator.ts) 与 [LLM 客户端](../src/core/llm.ts) 追踪正文和参数分片，经 [可靠性封装](../src/core/agent-support.ts)、Graph 和 [AgentEvent](../src/core/agent-events.ts) 接到 CLI。用模拟流发送第一片后暂停，验证监听器已收到事件，再放行剩余片段。检查两个交错调用的 index、重试轮次隔离、最终参数逐字一致。诊断只打印序号、字节数和时间，避免记录代码原文。此处停下。
2. **27-B 只验证解析。** 回放同一段参数，在反斜杠、转义引号、换行和 Unicode 转义中间切开。两个工具交错返回时分别维护状态。字段顺序不固定，工具身份未确认时不展示。比较不同分片方式下的最终预览与完整 JSON 解析结果。优先评估现成解析器，手写完整 JSON 解析器不列入本节。
3. **27-C 接入终端。** 复用语法高亮，明确标记“生成中，尚未写入”。先只支持创建文件。首行能在最后一个分片到达前出现，取消或失败后清空临时状态，重试不拼接旧内容。供应商一次返回全部参数时直接展示完整结果。完整参数通过 Schema 校验并生成审批快照后才能询问用户。半成品不进历史、不写文件、不触发审批。编辑仍以完整 Diff 为准。
4. **27-D/E 用测量结果复盘。** 记录首个参数分片、首个可见代码行、模型结束、审批等待和工具执行时间。使用同一组样本对照一次性返回和分片返回。实际 Usage 与估算分列，只有已知模型价格和单位时才折算成本。无真实模型也可用回放完成练习，单次体验不能证明性能提升。

### Day28 实践主线

原 26-C5 与 26-D 顺延到这里，继续使用同一个练习项目。每小节可以单独结束。

- **28-A/B** 连续把一个文件从 A 改到 B、再改到 C。区分快照内容与操作历史，记录前后摘要和权限，历史独立于 Graph 任务清理。恢复 B 前确认当前仍为 C，展示反向 Diff 并重新审批。分别演示批准、拒绝和人工修改后冲突。保留已合法提交的结果，不自动清理共享快照。
- **28-C/D** 让独立 Reviewer 读取实际改动和测试证据，给出可定位的问题。用只读工具集验证它无法修改文件。最后选一个小需求，例如给 debounce 增加取消能力，走完探索、方案、审批、修改、独立审查、测试和复盘。测试由受控环境运行，课程不为此开放通用 Shell。

**范围控制** 每次只选表中一行。时间是估算，达到验收点即可结束。精力不足时只做分片回放或一条失败用例。编辑中的实时 Diff、快照回收、跨进程恢复、自动停止策略、部署自动化留作候选，按评测和实际需求再排期。

### Day22 结果与 Day23 衔接（历史记录）（2026-12-22）

完成 types / evaluator / checks / runner / report / persistence / dataset 与独立真实评测入口；四类样本共 16 Check，包含工具成功及相对调用顺序。学习者新增专项分次 62/62，最后全量与 typecheck 待确认。四轮探索：原版双4/4，增加轨迹后 Graph 3/4（缺 npm run dev，非新增序列失败），明确 npm scripts 后双4/4，最终同规则持久化版双4/4、0执行异常（Legacy 55.34s/18轮/17工具，Graph 59.10s/13轮/13工具）。不是严格 Benchmark：规则曾变化、随机性/顺序未控制、无实际 Usage、样本小。详见 [Day22](learning/day22.md)。

Day23 第一 Task：先清点 AgentRunner/Session、Runtime、公共可靠性、Subagent、CLI 和 Mock/Playground 依赖，确认全量测试/类型检查；对照流式事件、工具动态发现和当轮快照、上下文、取消/超时/重试、最大轮次及最终轮、历史提交及异常协议。保留真实评测结果、固定 day22-v3 规则进行重复基线；确定性行为契约通过后再将 Graph 设默认，最后决定何时退役 Legacy 并更新评测入口。不可用单轮速度或4例100%通过替代迁移验证；不修改权限或提前接入写入。本日讨论的分类指标/加权/硬门槛/LLM Judge 均未实现，后续按实际风险补齐。

### Day23 结果（2026-12-23）

完成事件和取消协议修复、Graph 默认迁移与 Legacy 退役。四组固定 day22-v3 真模型对照交替执行，双方各 16/16 Case、64/64 Check、0 执行异常。迁移前全量 2304/2304，退役后 2288/2288；保留 AgentRunner 与历史评测报告类型。见 [Day23](learning/day23.md)。

### Day24 结果与 Day25 起点（2026-12-23）

CLI 通过 `--allow-create-file` 授权整个进程，每次启动分配独立目录。真实模型创建了 `hello.ts`，已在文件系统核对内容。保留通用文本格式，暂不支持编辑、覆盖或写入项目源码。详见 [Day24](learning/day24.md)。

### Day25 阶段结果（2026-12-24 至 25）

[Day25 学习日记](learning/day25.md)记录了审批协议、Graph 节点拆分和进程内恢复。正式 Runtime 已通过一读两写验收。批准 A、拒绝 B 后只有 A 落盘，读取未重放，工具结果按模型原始顺序收集。

### Day26-A 阶段结果（2026-12-25）

[Day26 学习日记](learning/day26.md)记录了 CLI 逐项审批与取消清理。已通过 Mock 模型的一读两写验证，审批过程中取消不会提交本轮历史或写入该批文件。Day26-B 已完成工作区接入。Day26-C4 已完成编辑与差异审批，Day27-C 已接入生成中预览，下一节为 Day27-D。只读 Reviewer 顺延到 Day28-C。SQLite 跨进程恢复、修改后重审、审批过期和崩溃后的写入核对另行安排。

### 迁移与写入边界

- 双 Runtime 已完成底层手写、框架接入与对照学习使命；长期以 Graph 为主，不因接入框架而直接认定行为等价。Day23 已完成确定性行为契约验证及四组真实实验，Graph 已成为唯一 Runtime，Legacy 实现保留在 Git 历史。保留 AgentRunner 与 Session 的依赖隔离；真实模型评测不能替代确定性契约测试。
- 写入从最小创建开始，明确可信工作区、允许路径、文件类型、禁止覆盖、链接/竞态、资源预算与取消边界。Day24 尚未接入正式 HITL 时，仅在明确的人为授权和隔离测试工作区中验证，或使用 Mock/预览；不默认授予真实工作区修改能力。Day25 验证审批后才提交，审批不可被 Skill、模型输出或 AI Reviewer 代替。外部副作用不因 Session 失败自动回滚，文件变化后应失效并重新审批。
- /save 等保存既有完整回答的确定性操作可作为轻量候选，无需模型重复生成；不自动添加 apply_patch、delete_file 或 Shell 执行。
- Day21 晚间真实上手指南：Legacy 本地 maxIterations=18，实际10轮、48次工具调用（read_file 31、list_directory 10、search_tools 2、MCP 5），起始6工具→16工具，其中5个无关 Chrome 工具被激活，最终输入估算38363、累计176474，任务完成。仅日志可见调用，未记录真实 Usage/耗时或所有工具返回；Graph 对照学习者感觉差别不大，未提供具体指标，不作为等价结论。maxIterations=18 为学习者本地配置，是否推送尚未确认。该完整任务未纳入 Day22 初版；后续可补为更复杂的真实样本。

### 后续候选（不自动纳入 Day22–28 核心任务）

正式语义代码检索与混合检索、Artifact Offloading、LLM Compaction、Prompt Cache、Provider 协议适配与 DSML 收尾兼容性、Thinking 展示、Web UI、Shell 命令执行、完整 apply_patch/delete_file、MCP 懒连接与权限增强、并发及部署扩展。先根据评测与实际风险决定是否推进。每日只推进一个明确 Task；课程编号允许跨自然日，不能以压缩验收或追赶进度换取“完成”。

## 实践原则

先手写关键机制，再使用框架；核心实现由学习者编写，AI 辅助评审及测试。最终项目为 AI 研发效能 Agent，优先关注真实任务、可验证结果与权限控制，而非单纯堆叠功能。
