# 当前学习状态（交接快照）

更新日期：2026-12-20。Day1–20 主体完成；Day20 主线源码 `8f28b19c`、`c10ccf39` 已核对。学习者最终本地报告 67 文件、2203/2203（1.67s）；Task1 后 2169/2169 且源码 typecheck 无报错输出，最终独立 typecheck、tests 类型检查、覆盖率未确认。AI 未独立执行测试。详见 [Day20 日记](learning/day20.md)、[Day19 日记](learning/day19.md)、[路线](roadmap.md)。

## 下次会话起点（优先执行）

Day21 Integrated Practice：先读 AGENTS.md、progress、roadmap 和最新相关源码；检查本地 Git 状态并同步 main 文档，确认最终 npm run typecheck。选择一个真实、范围明确的只读代码 Review 任务，先设 30–60 分钟核心目标、验收（正确结论和文件/行号证据、是否完成、工具次数、迭代与估算/实际 Usage、延迟和失败），再运行并复盘。优先使用现有 Skill、工具发现、ripgrep、按行读取、上下文控制；语义代码 Tool 仅在 experiment 分支，应先确认是否从实验分支验证或做最小正式接入，不能默认合并整个分支。Subagent 可选按需。不要同步增加混合检索、自动摘要、ArtifactStore 或完整 Provider 改造；重复探索硬检测及 DeepSeek 收尾兼容性留作生产评测候选。每次一个核心 Task，学习者实现、AI Review；状态不好先停，不以测试数量或完成自然日为目标。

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

- LLMClient 提供 complete/chat/streamChat；ChatSession 保存完整历史、成功后提交，AgentRunner 统一 legacy/Graph Runtime，CLI 默认 legacy，AGENT_RUNTIME 可切换。Graph Runtime 无正式 Checkpoint。
- 公共 agent-support 与 reliability：模型 retry(withTimeout)，SDK maxRetries=0；工具 withTimeout 不自动重试；全局取消向上传播，普通工具错误反馈模型。默认 maxIterations=10、llmTimeoutMs=60000（CLI 180000）、llmMaxRetries=2、toolTimeoutMs=10000。
- ContextManager 共享启发式估算器，CLI 实验配置 327680/40960/20480；Day20 已接入两级模型可见工具正文预算及压力裁剪，仍超限时失败；保留可容纳的连续历史后缀。Day10 原 Review 待 Day21 重新验收。
- 内置文件工具使用 SafePath、扩展名及敏感文件名限制，64 KiB 读取限制及按行切片（默认200、最多500行）；ripgrep 字面量搜索、结果截断、子进程输出预算与 Signal。不是生产沙箱。
- Skills 已支持用户/项目多目录、原子快照、真实路径与文件校验、动态刷新和上下文同步；发现仍读取整个文件，正文不预先注入模型上下文。
- Day 11/12 Checkpoint、SQLite、Interrupt/HITL 仍为 Playground；Day 12 收尾专项复测无独立记录。Day 13/14 独立子 Agent 上下文、Scoped Registry、Subagent Tool 与父子 Graph Mock 集成已完成；正式 CLI 默认 Subagent、持久化子任务、Global Budget/HITL 未实现。参见对应学习日记。

## 未完成事项与边界

- Plugin/Discovery：连续子串不支持多关键词/中英文语义，Day18 已在独立实验验证 Embedding，待分词、评分、LLM fallback 或正式接入 Embedding；工具目录规模、辅助模型预算/取消、搜索与代码搜索歧义待验证。MCP 懒连接、运行时安装/注册/卸载、tools/list_changed、细粒度授权及信任审批尚无。当前关闭不撤销 Skill，启动/退出模式；回滚不证明外部进程退出或副作用撤销。敏感 URL 输出脱敏、Graph 重复 System Prompt 日志分级待补。

- Skills：TOCTOU（realpath/stat/readFile 之间）、并发 discover/refresh、刷新取消、相对根目录及根链接变化的信任策略、显式信任审批、Registry 提交后 Prompt 更新失败的跨模块一致性、任务运行时更新 Prompt、旧历史中已加载 Skill 指令残留、总目录/元数据预算。当前只适合可信本地目录，不是沙箱；/skills 空列表文案与刷新原输出根因待补，不阻塞今日结束。

- MCP：可信第三方版本固定、工具执行级输出预算（模型可见正文已有统一限制）、自动分页边界实测、异常退出检测/重连、关闭失败追踪、运行中调用优雅关闭。严格全有或全无初始化，可选 Server 降级尚未支持。当前关闭逻辑若注销意外抛错，仍需保证 Client 清理；本地注册事务不撤销外部副作用。
- Context：真实 Tokenizer/Usage 校准、API 输出长度限制、JSON/Unicode 安全裁剪、自动重复探索停止、LLM Compaction、ArtifactStore、Prompt Cache 评测；完整历史持续增长，正文预算不限制工具执行/存储。
- Runtime：整体 deadline、幂等性、Jitter/Retry-After、会话持久化/并发 CAS、正式 Checkpoint/HITL 与共享预算；普通/流式聊天尚未接入自研可靠性。
- LangGraph #3553 依赖版本及 Case 08 正式修复核验、调试日志清理；历史覆盖率不是今日覆盖率。
- 收尾同步：Day19 `b0022db4`、Day20 `8f28b19c` / `c10ccf39` 已推送 main；实验分支保持隔离。文档更新后需 git pull --ff-only，先确认本地 Git 状态。

## 新会话提示词

继续 dev-agent，先读 AGENTS.md、docs/progress.md、docs/roadmap.md、相关源码与测试。Day20 主体已完成，2203/2203 本地回归；最终 typecheck 待确认。Day21 Integrated Practice：先确定真实只读 Review 的范围、预算和验收；按需复用已实现能力，语义工具只在 experiment，先确认是否正式集成。最终轮次预留可选且默认关闭，DeepSeek DSML 兼容性未解决；不要强行追加 backlog。学习者实现核心，AI 解释/Review/辅助测试，按精力调整。
