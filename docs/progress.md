# 当前学习状态（交接快照）

更新日期：2026-12-21。Day1–21 主体完成。Day21 main 源码 98275332 已核对；学习者最终本地报告 70 文件、2236/2236（1.75s），较 Day20 净增 33 项。最终独立 npm run typecheck、tests 类型检查及覆盖率未确认；AI 未独立执行测试。详见 [Day21 日记](learning/day21.md)、[Day20](learning/day20.md)、[路线](roadmap.md)。

## 下次会话起点（优先执行）

Day22 Production Engineering & Coding Agent / Evaluation（第四周首个主题）：先读 AGENTS.md、progress、roadmap、相关最新源码与测试，检查 Git 状态并同步 main 文档，确认最终 typecheck。先做一个核心 Task：为已有真实任务定义稳定的评测样本与可核验验收标准（正确事实/源码证据、完成状态、工具轨迹、轮次、输入估算与实际 Usage、延迟），区分确定性 Mock 与真实 LLM 随机性。同模型/配置/分支/语料重复验证，失败同样保留。首个实际工程目标是建立 Legacy → Graph 迁移信心：评测两者行为契约、完成率与事实准确性，再考虑 Day23 迁移。具体范围与学习者确认后推进；本日不删除 Runtime、不新增写入能力，不提前实现 LoopDetector、Finalizer、混合检索、ArtifactStore 等。每日约3小时为基准，按当日实际状态与时间安排，不因之前偶尔疲劳而提前收尾。

## 第四周计划调整（2026-12-21 晚间确认）

- 路线：Day22 Evaluation → Day23 Runtime Migration → Day24 File Mutation & Security → Day25 HITL/Checkpoint → Day26 Subagent Review → Day27 Observability & Reliability → Day28 Integrated Practice。具体目标与验收详见 [roadmap](roadmap.md)，均为计划、非已实现功能；按实际精力和评测调整，不要求一个自然日完成一阶段。
- 长期停止维护两套功能相同的 Runtime。先验证 Graph 行为与真实任务表现，再设默认、退役 Legacy；保留 AgentRunner 抽象。当前 CLI 仍按实际源码默认 legacy，不提前迁移。
- 从只读升级为受控写入，先做隔离 artifacts/ 下新建文档、拒绝覆盖；逐步支持编辑/覆盖。正式 HITL 前仅明确授权的隔离测试或 Mock/预览，不默认开放真实写入。审批绑定路径、内容、版本（hash），拒绝/取消/文件变化不得提交，AI Reviewer 不替代人工权限；外部副作用不因 Session 失败自动回滚。Checkpoint/HITL 在 Playground 已学习，正式运行时接入待 Day25。
- Day21 晚间新增真实样本：上手指南（Legacy，学习者将本地 maxIterations 改为18），10轮、48次工具调用（31 read_file、10 list_directory、2 search_tools、5 MCP）；发现后活跃工具6→16，5个无关 Chrome 工具未执行；未加载 Skill，任务完成。最后输入估算38363、累计176474，removedTurns=0。未提供实际 Usage、耗时、完整工具结果；Graph 同题仅学习者定性“差别不大”，未提供统计，不能认定等价。18轮配置是否已推送待核实。Day22 可从该任务与插件自检开始，区分可核验事实、执行轨迹与主观报告质量。
- 保留在 backlog：RAG 正式接入/混合检索、Artifact Offloading、Compaction、Provider 兼容、Thinking 显示、Web UI、Shell 执行等；不自动扩大第四周核心范围。

## Day21 已完成与边界

- 真实只读 Review：main 10轮完成，experiment 注册语义 Tool 10轮耗尽，均未调用语义工具。索引一致性同题：默认选择 grep/read 7轮完成（最后输入估算22530），强制先语义检索 10轮耗尽（29037，语义2次）；累计输入估算82123→151832。分支/随机性与完整召回结果未控制，不作因果归因。策略：RAG 找入口，grep 精确定位，read_file 验证；以模型决策为主、Harness 辅助为辅。报告错误（尾空行逻辑行约定、TypeScript 运行时 AST 依赖）提示必须评测事实正确性。语义 Tool 仍仅 experiment。
- search-tools.ts：trim/lowercase、空白分词去重，名称完全匹配+10，每词名称+3/否则描述+1，过滤零分、全候选降序后 limit，返回名称/描述。20→25专项通过。真实项目元数据任务原算法8轮完成、新算法10轮耗尽；都第4轮发现目标，search_tools 6→3次但新增激活1→8个，噪声/上下文及范围失控仍需评测。未新增语义检索或授权机制。
- stream-accumulator.ts：每次模型尝试一个累加器；按 choice.index=0 选择候选，按 tool_call.index 聚合 id/name/arguments，累积 content/refusal，检查冲突与结束原因；允许空 choices（含结束后 usage），仅 stop/tool_calls 可 finalize；输出完整 ChatCompletionMessage。15/15。
- llm.ts：streamComplete() 透传 tools/toolChoice、signal、maxRetries，逐 chunk 消费并通知非空正文增量，最终返回完整 assistant message。7/7。
- agent-support.ts：有 onTextDelta 时流式，否则原 complete；共用 retry/withTimeout，SDK 禁止自身重试；每次尝试检查 internalSignal，回调前置 hasEmittedText，输出后不重试以免重复/混合文本。6/6。
- agent-events.ts + AgentOptions.onEvent：model_start/text_delta/model_end（含 iteration，end 含 hasToolCalls）；legacy/graph 共享事件协议，Graph 回调通过 Runtime Context 非持久化 State；工具仍在完整消息后串行执行，Session 成功提交不变。CLI AGENT_STREAM=1 可选开启，默认关闭，逐段正文与模型等待提示、避免最终重复输出。真实 legacy 分片，graph 工具调用+最终答复、Ctrl+C 与 /history、后续问答验证通过（学习者报告）。取消/异常时无成功 model_end，CLI 未单独收尾半行；不改变历史一致性。已清理旧 Graph abort 打印 System Prompt 日志。
- 未实现：独立 Finalizer、重复调用硬检测、自动语义/混合检索、reasoning/usage/工具参数实时事件、完整多候选/多 Provider 兼容、正式 Evaluation。详见 Day21 日记。

## Day20 已完成与边界

- `src/utils/truncate-text.ts`：UTF-16 预算含省略标记，Head+Tail，奇数头部多 1，极小预算允许空/部分标记，代理对边界未保护。11/11。
- `src/core/tool-result-pruner.ts`：仅超限字符串 tool content，保留消息协议属性及顺序；结构共享，不修改原始历史，调用方不得修改共享对象；文本裁剪可能破坏内部 JSON，Runtime 已消费完整结果后才构建模型视图。6/6。
- `ContextManager.prepare`：常态 maxToolOutputLength=16384；当前轮压力时从原文按 min(常态, maxToolContentLength=4096) 重新裁剪、重估；仍超限失败；逆序选择常态裁剪后的连续历史后缀；prunedToolResults 仅统计最终保留且实际裁剪的消息。保留 System/User/工具结构，非真实 Token 硬上界。ContextManager 53 + Context Pruning 12 专项通过；未改变原始 Session 存储或工具执行成本。
- `src/utils/line-range.ts` 复用 Day19 LineMap；read_file 1-based startLine 默认1、limit 默认200/上限500、返回 endLine/totalLines/hasMore，保留原换行，空文本/尾空行按逻辑行计数；仍整读不超过64KiB的文件后切片，安全限制与 Signal 保留，超长单行未单独限制。12/12、34/34。
- `reserveFinalIteration` 可选且默认 false：N 轮中预留最后一轮，两个 Runtime 省略 tools/toolChoice，临时收尾 System Prompt 参与估算且不保存；异常结构化工具调用拒绝，旧模式仍可执行最后一轮工具后失败。Legacy 28/28、Graph 21/21，新增9项（含差分/ContextManager 有无）。CLI main 未默认开启。
- 真实 DeepSeek 官方 API 测试 maxIterations=2：第2轮无工具、未执行额外工具，但 deepseek-v4-pro 在正文泄漏 DSML；加强提示、显式 none、deepseek-flash 仍复现（用户报告）。相关 [#1807](https://github.com/deepseek-ai/DeepSeek-V3/issues/1807)，请求条件不完全相同，根因未确认；不执行文本工具标记，暂不默认开启，不宣称最终回答成功。后续 Provider/Evaluation 研究普通文本证据视图收尾和响应校验。
- RAG Tool 保留在 experiment（`RAG_EXPERIMENT=1`、Ollama bge-m3、恢复同配置快照再增量更新）；三次同题 CLI 观察：Day19 6轮/17调用/21188最后输入估算/成功；Day20 10轮/26调用/18518/迭代耗尽；加探索提示 5轮/13调用/16924/成功。三个样本语义工具均0次；累计成功场景输入估算 62921→41781，非计费量，随机性等未控制，不能归因。提示词实验提交状态未确认；未实现自动重复探索检测。
- Bonus 仅讨论：可追溯有损 Compaction、Prompt Cache 与动态 Schema/裁剪的取舍、ArtifactStore 绑定可信会话及有界读取/防递归。候选方案有 Antigravity 辅助，非已实现。详见 Day20 日记。

## Day19 已完成

| Task | 状态 |
|---|---|
| 1 Repository Scanner / Loader | 完成；251 新增测试 |
| 2 Code-aware Chunking | 完成；372 新增测试，AST 对比实验 |
| 3 Incremental Indexing | 完成；189 新增测试 |
| 4 Index Persistence | 完成；29 新增专项/集成测试，全量 2145/2145 |
| 5 Retrieval Evaluation | 完成；Retriever 专项 47/47，真实仓库实验；最终全量待确认 |

- file-filter.ts / repository-scanner.ts / document-loader.ts：文件过滤、跳过内部链接、realpath containment、排序、文件数及字节预算、严格 UTF-8 与 SHA-256；全量扫描/加载失败不提交。
- line-map.ts / typescript-parser.ts / code-chunker.ts：UTF-16 [start,end)，行号 1-based inclusive；AST 顶层 span、补间隙、贪心合并、超长滑窗；不支持语言回退。TypeScript 5.9.3 运行时依赖。
- types.ts / vector-store.ts：EmbeddedChunk<T> 组合 {chunk,embedding}，SearchResult<T>、VectorStore<T> 泛型保留 CodeChunk metadata；applyUpdate 临时 Map 验证归一化后原子提交；ExportableVectorStore<T> 与 exportChunks() 独立副本，普通 Retriever 不需全量导出能力。
- index-diff.ts / incremental-indexer.ts：完整 Manifest 与当前完整文档快照以 id/hash 比较，新增/修改才切分并批量 embed，空白 Chunk 过滤；删除/修改移除旧向量；Reject 锁、提交前取消、同步 Store/Manifest 原子替换；空白文件保留 Manifest。createSnapshot/restoreSnapshot 在更新期间拒绝；恢复要求 Indexer 空（Manifest 与 Store 均为空），先校验并准备副本再 applyUpdate 和 Manifest 提交，不调用 Embedding。
- index-snapshot.ts / index-persistence.ts：IndexSnapshot V1 含 version、repositoryRoot、createdAt、Fingerprint（调用方模型 ID + ChunkOptions）、Manifest、EmbeddedChunk；Zod Schema 在 index-persistence.ts 中，读后验证结构及版本；比较仓库/指纹、重复 ID、Chunk 归属、位置/行号、有限正模长及一致维度；JSON 同父目录临时文件 + await rename，提交前可取消，finally 尽力清理，清理错误不覆盖主结果。
- retriever.ts：retrieveChunks<T>() 复用普通与代码语义检索，Query 向量化 + Top-K，保留领域 metadata；Retriever.indexDocuments 仍为普通 Chunk。
- scripts/code-retrieval-demo.ts：真实 src/ 仓库 101 文件、702 Chunk，Ollama bge-m3、1200/100。首次索引更新 35.47s/702 新 Embedding，第二次恢复 84.18ms + 未变化更新 37.25ms/0 新 Embedding；两次保存分别 111.65ms、73.45ms；两次四个冒烟查询共 40 个结果的位置验证均通过，首次平均查询约 29ms。六例文件级语义 Hit@1 3/6、Hit@5 5/6；rg 原始问题全部匹配文件命中 2/6、人工关键词 6/6（非同口径排名指标，人工关键词 oracle）。精确符号 applyUpdate 未进语义 Top-5；Playground 语料可能干扰排序。试验使用 latest 模型标签，非固定权重摘要；样本小，不能证明普遍优劣。

## 类型速查

ScannedFile → CodeDocument；Parser 根据原文输出 CodeSpan 边界，Chunker 结合原文和边界得到 CodeChunk → EmbeddedChunk<CodeChunk> → VectorStore<CodeChunk>。Document/Chunk 是基础类型；CodeDocument 附 hash/size（并非代码独有，命名可后续审视），CodeChunk 附行号。IndexedDocument（仅 id/hash）组成 Manifest；IndexDiff 描述变化；VectorStoreUpdate 描述增删指令；IndexUpdateResult 返回计数；SearchResult<T> 返回 chunk/score。IndexSnapshot 组合 Manifest、向量和索引级兼容性配置，不保存可推导维度/计数或运行时锁。

## RAG 边界与 backlog（正式接入仍待做）

- V1 同实例同仓库、独占 Store；调用方负责提供一致的 canonical root 和真实模型身份，未强制绑定实例或核验模型权重版本/解析器版本；配置不兼容的快照拒绝恢复，重建由调用方触发。load 负责结构/版本；直接 restore 的输入约定为已结构校验的 Snapshot。JSON 缓存包含源码/向量，仅限可信本地，未实现鉴权、读取预算、完整性校验、fsync/断电保证、跨进程互斥。rename 的原子替换依赖本地文件系统，异常清理为 best effort。
- 未实现向量拆批、完整 gitignore、严格文件系统快照/TOCTOU、递归 AST、Unicode LS/PS、token-aware 切分；扫描范围变化可能引发删除，输入必须是完整快照。仍为线性相似度扫描的内存向量库；未实现生产语义工具、混合检索、重排、检索负例/更大规模评测或自动上下文注入。Playground 过滤、精确符号搜索与语义搜索融合均待按真实需求决定，不自动扩张范围。

## 当前基础架构

- LLMClient 提供 complete/chat/streamChat/streamComplete；ChatSession 保存完整历史、成功后提交，AgentRunner 统一 legacy/Graph Runtime，CLI 默认 legacy，AGENT_RUNTIME 可切换。Graph Runtime 无正式 Checkpoint。
- 公共 agent-support 与 reliability：模型 retry(withTimeout)，SDK maxRetries=0；工具 withTimeout 不自动重试；全局取消向上传播，普通工具错误反馈模型。默认 maxIterations=10、llmTimeoutMs=60000（CLI 180000）、llmMaxRetries=2、toolTimeoutMs=10000。
- ContextManager 共享启发式估算器，CLI 实验配置 327680/40960/20480；Day20 已接入两级模型可见工具正文预算及压力裁剪，仍超限时失败；保留可容纳的连续历史后缀。Day21 已做新的有界 Review，完成情况与事实准确性需分开评估，原 Day10 同口径复测未确认。
- 内置文件工具使用 SafePath、扩展名及敏感文件名限制，64 KiB 读取限制及按行切片（默认200、最多500行）；ripgrep 字面量搜索、结果截断、子进程输出预算与 Signal。不是生产沙箱。
- Skills 已支持用户/项目多目录、原子快照、真实路径与文件校验、动态刷新和上下文同步；发现仍读取整个文件，正文不预先注入模型上下文。
- Day 11/12 Checkpoint、SQLite、Interrupt/HITL 仍为 Playground；Day 12 收尾专项复测无独立记录。Day 13/14 独立子 Agent 上下文、Scoped Registry、Subagent Tool 与父子 Graph Mock 集成已完成；正式 CLI 默认 Subagent、持久化子任务、Global Budget/HITL 未实现。参见对应学习日记。

## 未完成事项与边界

- Plugin/Discovery：Day21 已支持多关键词评分；短词噪声、跨语言语义、候选阈值与排序评测待补，Day18 独立 Embedding 实验未正式集成；工具目录规模、辅助模型预算/取消、搜索与代码搜索歧义待验证。MCP 懒连接、运行时安装/注册/卸载、tools/list_changed、细粒度授权及信任审批尚无。当前关闭不撤销 Skill，启动/退出模式；回滚不证明外部进程退出或副作用撤销。敏感 URL 输出脱敏与日志分级待补；主动取消时的旧 Graph System Prompt 调试输出已移除。

- Skills：TOCTOU（realpath/stat/readFile 之间）、并发 discover/refresh、刷新取消、相对根目录及根链接变化的信任策略、显式信任审批、Registry 提交后 Prompt 更新失败的跨模块一致性、任务运行时更新 Prompt、旧历史中已加载 Skill 指令残留、总目录/元数据预算。当前只适合可信本地目录，不是沙箱；/skills 空列表文案与刷新原输出根因待补，不阻塞今日结束。

- MCP：可信第三方版本固定、工具执行级输出预算（模型可见正文已有统一限制）、自动分页边界实测、异常退出检测/重连、关闭失败追踪、运行中调用优雅关闭。严格全有或全无初始化，可选 Server 降级尚未支持。当前关闭逻辑若注销意外抛错，仍需保证 Client 清理；本地注册事务不撤销外部副作用。
- Context：真实 Tokenizer/Usage 校准、API 输出长度限制、JSON/Unicode 安全裁剪、自动重复探索停止、LLM Compaction、ArtifactStore、Prompt Cache 评测；完整历史持续增长，正文预算不限制工具执行/存储。
- Runtime：整体 deadline、幂等性、Jitter/Retry-After、会话持久化/并发 CAS、正式 Checkpoint/HITL 与共享预算；普通纯文本 chat/streamChat 尚未接入自研可靠性；Agent 的 complete/streamComplete 已共用可靠性策略。
- LangGraph #3553 依赖版本及 Case 08 正式修复核验；历史覆盖率不是今日覆盖率。
- 收尾同步：Day19 `b0022db4`、Day20 `8f28b19c` / `c10ccf39`、Day21 `98275332` 已推送 main；实验分支保持隔离。文档更新后需 git pull --ff-only，先确认本地 Git 状态。

## 新会话提示词

继续 dev-agent，先读 AGENTS.md、docs/progress.md、docs/roadmap.md、相关源码与测试。Day21 主体完成，70 文件、2236/2236 本地回归；最终 typecheck 待确认。已接入多关键词发现、双 Runtime 可选流式工具对话（AGENT_STREAM=1）。Day22 Evaluation 起步（目标为后续 Graph 迁移提供可验证证据），先确认一个核心 Task、范围、验收和预算；按真实事实与工具轨迹设计可复测样本，不先添加功能、删除 Legacy 或扩大权限。第四周后续按 roadmap 逐步推进受控文件写入、HITL 与独立 Review，均尚未完成。语义工具仍仅 experiment，最终轮次预留默认关闭，DeepSeek DSML 未解决。学习者实现核心，AI 解释/Review/辅助测试，按当日实际状态推进。
