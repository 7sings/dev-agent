# 当前学习状态（交接快照）

更新日期：2026-12-19。Day 1–19 主体完成，Day19 Task 1–5 已实现并进行真实代码检索实验，Agent Runtime 尚未接入语义代码检索。源代码提交 `b0022db4` 已核对。学习者最近全量报告 63 文件、2145/2145（1.65s，Task 4 后）；随后 Retriever 专项 47/47（新增 1 个泛型检索测试）。最终提交预计全量 2146，未收到最终全量、最新 src typecheck 或独立 tests 类型检查结果，AI 未独立运行测试；不把预期视作已验证。详见 [Day19 日记](learning/day19.md)、[路线](roadmap.md)。

## 下次会话起点（优先执行）

Day20 Context Engineering 尚未开始。学习者正在考虑先做一个 `semantic_search_code` 接入 Agent 的小实验：**先征得学习者决定**，若选择实验，则限定一个只读工具、可信本地仓库与已构建的同配置索引，明确索引初始化/复用、Top-K 与结果字符/Token 预算、Signal 透传、查询失败与缺失快照反馈；与 ripgrep 的精确搜索并存，不自动注入所有 RAG 内容，不改造完整 Runtime 或实现混合检索。实验可在 Day20 开始时作为观察 Context Engineering 的输入，Day21 再进行完整真实任务集成。否则直接进入 Day20，先复现 Day10 当前轮工具结果超预算问题，按一个核心 Task 设计安全压缩/工具输出限制和验收标准。开始前可先确认最终全量回归与 npm run typecheck。

学习节奏：12 月 19 日先串讲数据流、类型职责、索引概念和架构取舍，再按小任务完成 Task 4–5。每日约 3 小时为基准，按实际精力调整；一次一个核心目标、预算与停止条件。学习者实现核心，AI Review 和辅助测试；减少重复边界测试，增强项移到 backlog，不强行追求进度和测试数量。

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

## RAG 边界与 backlog

- V1 同实例同仓库、独占 Store；调用方负责提供一致的 canonical root 和真实模型身份，未强制绑定实例或核验模型权重版本/解析器版本；配置不兼容的快照拒绝恢复，重建由调用方触发。load 负责结构/版本；直接 restore 的输入约定为已结构校验的 Snapshot。JSON 缓存包含源码/向量，仅限可信本地，未实现鉴权、读取预算、完整性校验、fsync/断电保证、跨进程互斥。rename 的原子替换依赖本地文件系统，异常清理为 best effort。
- 未实现向量拆批、完整 gitignore、严格文件系统快照/TOCTOU、递归 AST、Unicode LS/PS、token-aware 切分；扫描范围变化可能引发删除，输入必须是完整快照。仍为线性相似度扫描的内存向量库；未实现生产语义工具、混合检索、重排、检索负例/更大规模评测或自动上下文注入。Playground 过滤、精确符号搜索与语义搜索融合均待按真实需求决定，不自动扩张范围。

## 当前基础架构

- LLMClient 提供 complete/chat/streamChat；ChatSession 保存完整历史、成功后提交，AgentRunner 统一 legacy/Graph Runtime，CLI 默认 legacy，AGENT_RUNTIME 可切换。Graph Runtime 无正式 Checkpoint。
- 公共 agent-support 与 reliability：模型 retry(withTimeout)，SDK maxRetries=0；工具 withTimeout 不自动重试；全局取消向上传播，普通工具错误反馈模型。默认 maxIterations=10、llmTimeoutMs=60000（CLI 180000）、llmMaxRetries=2、toolTimeoutMs=10000。
- ContextManager 共享启发式估算器，CLI 实验配置 327680/40960/20480；保护 system 与完整当前 turn，保留可容纳的连续历史后缀，保护部分超限直接失败。Day 10 真实 Review 当前轮工具链超预算，待 Day 20 优化。
- 内置文件工具使用 SafePath、扩展名及敏感文件名限制，64 KiB 读取限制；ripgrep 字面量搜索、结果截断、子进程输出预算与 Signal。不是生产沙箱。
- Skills 已支持用户/项目多目录、原子快照、真实路径与文件校验、动态刷新和上下文同步；发现仍读取整个文件，正文不预先注入模型上下文。
- Day 11/12 Checkpoint、SQLite、Interrupt/HITL 仍为 Playground；Day 12 收尾专项复测无独立记录。Day 13/14 独立子 Agent 上下文、Scoped Registry、Subagent Tool 与父子 Graph Mock 集成已完成；正式 CLI 默认 Subagent、持久化子任务、Global Budget/HITL 未实现。参见对应学习日记。

## 未完成事项与边界

- Plugin/Discovery：连续子串不支持多关键词/中英文语义，Day18 已在独立实验验证 Embedding，待分词、评分、LLM fallback 或正式接入 Embedding；工具目录规模、辅助模型预算/取消、搜索与代码搜索歧义待验证。MCP 懒连接、运行时安装/注册/卸载、tools/list_changed、细粒度授权及信任审批尚无。当前关闭不撤销 Skill，启动/退出模式；回滚不证明外部进程退出或副作用撤销。敏感 URL 输出脱敏、Graph 重复 System Prompt 日志分级待补。

- Skills：TOCTOU（realpath/stat/readFile 之间）、并发 discover/refresh、刷新取消、相对根目录及根链接变化的信任策略、显式信任审批、Registry 提交后 Prompt 更新失败的跨模块一致性、任务运行时更新 Prompt、旧历史中已加载 Skill 指令残留、总目录/元数据预算。当前只适合可信本地目录，不是沙箱；/skills 空列表文案与刷新原输出根因待补，不阻塞今日结束。

- MCP：可信第三方版本固定、输出预算、自动分页边界实测、异常退出检测/重连、关闭失败追踪、运行中调用优雅关闭。严格全有或全无初始化，可选 Server 降级尚未支持。当前关闭逻辑若注销意外抛错，仍需保证 Client 清理；本地注册事务不撤销外部副作用。
- Context：真实 Tokenizer/Usage 校准、输出长度限制、当前轮工具结果压缩、按行读取、重复探索停止；完整历史持续增长。
- Runtime：整体 deadline、幂等性、Jitter/Retry-After、会话持久化/并发 CAS、正式 Checkpoint/HITL 与共享预算；普通/流式聊天尚未接入自研可靠性。
- LangGraph #3553 依赖版本及 Case 08 正式修复核验、调试日志清理；历史覆盖率不是今日覆盖率。
- 收尾同步：Day19 Task 1–5 源码及测试已推送 main（`b0022db4`）；文档更新后需 git pull --ff-only，先确认本地 Git 状态。

## 新会话提示词

继续 dev-agent，先读 AGENTS.md、docs/progress.md、docs/roadmap.md 与任务相关最新源码。Day19 Task 1–5 已完成独立 RAG；先确认是否做一个有界的 semantic_search_code Agent 接入实验，再进入 Day20 Context Engineering，优先复现当前轮超预算。每次一个最小核心任务，学习者亲自实现，AI Review 和必要测试；不急于追加 backlog。最终全量/最新 typecheck 报告仍待确认。
