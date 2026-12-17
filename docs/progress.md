# 当前学习状态（交接快照）

更新日期：2026-12-17。Day 1–18 主体完成；Day19 Codebase Retrieval 进行中，Task 1–3 已完成，Task 4 持久化与 Task 5 真实检索评测未开始。学习者本地全量报告：59 文件、2116/2116，1.63s；较 Day18 新增 812。此前源码 typecheck 通过；最新全量测试已通过，未提供独立的最新 typecheck 输出。AI 已核对远程 main 的新增文件及 Indexer/types 源码，未独立执行测试。详见 [Day19 日记](learning/day19.md)、[Day18 日记](learning/day18.md)、[路线](roadmap.md)。

## 下次会话起点（优先执行）

12 月 18 日下午恢复。学习者反馈 Day19 实际耗时多日，连续相似类型声明已造成认知负荷；不要直接追加实现。先用 30–60 分钟梳理 RAG 数据流、类型关系、模块依赖和增量更新全过程，必要时用一个文件的实例串讲。确认理解与精力后，才开始 Task 4 的一个最小子任务。以每日约 3 小时为基准灵活调整，时间到或疲劳就停止；课程编号不等于自然日截止期限。核心功能与可选增强分开，避免重复细粒度任务和过量边界测试；不为凑测试数扩张范围。保持学习者亲自实现核心、AI Review/测试的协作方式。

## Day19 已完成

| Task | 状态 |
|---|---|
| 1 Repository Scanner / Loader | 完成；251 新增测试 |
| 2 Code-aware Chunking | 完成；372 新增测试，AST 对比实验 |
| 3 Incremental Indexing | 完成；189 新增测试，完整回归通过 |
| 4 Index Persistence | 未开始 |
| 5 Retrieval Evaluation | 未开始 |

- file-filter.ts / repository-scanner.ts / document-loader.ts：文件过滤、跳过内部链接、realpath containment、排序、文件数及字节预算、严格 UTF-8 与 SHA-256；全量扫描/加载失败不提交。
- line-map.ts / typescript-parser.ts / code-chunker.ts：UTF-16 [start,end)，行号 1-based inclusive；AST 顶层 span、补间隙、贪心合并、超长滑窗；不支持语言回退。TypeScript 5.9.3 运行时依赖。实验脚本 ast-demo.ts、code-chunk-demo.ts。
- types.ts / vector-store.ts / retriever.ts：EmbeddedChunk<T> 组合结构 {chunk,embedding}，SearchResult<T>、VectorStore<T> 泛型保留 CodeChunk metadata；applyUpdate 临时 Map 验证归一化后原子提交。普通 Retriever 仍采用通用 Chunk，未接入代码查询。
- index-diff.ts：以 id/hash 比较完整 Manifest 与当前完整文档快照，新增/修改/删除/未变，重复 ID 拒绝。
- incremental-indexer.ts：DI provider/store/parser，初始 Store 必须为空，固定 ChunkOptions；update 复制输入；updateRepository 在同一锁下复制 scan/load 配置、扫描、加载；withUpdateLock Reject + finally；仅新增/修改批量 embed，过滤空白 chunk；同步提交 Store 后更新 Manifest，失败或提交前取消保留旧状态；getManifest 返回独立副本。单实例单仓库、独占 Store 是使用约定，未强制绑定 root。

## 类型速查

ScannedFile → CodeDocument → CodeSpan → CodeChunk → EmbeddedChunk<CodeChunk> → VectorStore<CodeChunk>。Document/Chunk 是基础类型；CodeDocument 附 hash/size，CodeChunk 附行号。CodeSpan 仅起止位置；IndexedDocument 仅 id/hash，组成 Manifest；IndexDiff 描述变化；VectorStoreUpdate 描述向量增删；IndexUpdateResult 返回计数；SearchResult<T> 返回 chunk/score，不含向量。

## 剩余 Task 与边界

- Task 4：先设计最小可用磁盘快照及配置指纹，包含模型身份/版本、切分配置、格式版本；再恢复和临时文件原子替换。恢复入口、向量导出及校验需设计；不假定相同维度代表相同模型空间。不要一次性给出大量新类型或完整实现。
- Task 5：真实 dev-agent + Ollama bge-m3，设计代码查询入口，对比 ripgrep，检查相关性与行号。真实仓库 Embedding 尚未运行；AST 实验只验证结构完整率和冗余字符。Day18 六模拟工具/八正样本语义 Hit@1/3 8/8 不代表代码检索质量。
- V1 未实现持久化、模型身份校验、向量拆批、完整 gitignore、多进程互斥、严格文件系统快照/TOCTOU 防护、递归 AST、Unicode LS/PS 行分隔或 token-aware 切分。扫描范围变化可能删除排除文件的索引；输入必须是完整快照。尚未接入 Agent Runtime、生产 search_tools 或上下文生成。以上进入 backlog，不自动追加当天任务。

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
- 收尾同步：Day19 Task 1–3 已推送 main；文档更新后需 git pull --ff-only，先确认本地 Git 状态。

## 新会话提示词

继续 dev-agent 的 Day19 Codebase Retrieval。先读取 AGENTS.md、docs/progress.md、docs/roadmap.md 和需要的最新源码；先回顾 RAG 数据流和相似类型，再按我的状态推进 Task 4 的最小子任务。不要直接代写核心实现，不要为了进度不断追加功能。按实际时间控制范围。
