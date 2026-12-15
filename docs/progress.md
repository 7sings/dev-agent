# 当前学习状态（交接快照）

更新日期：2026-12-15。Day 1–18 主体完成；Day18 RAG Fundamentals 完成。学习者本地报告 49 文件、1304/1304（1.21s），新增 213，npm run typecheck 无错误。真实 Ollama BGE-M3 语义检索 8/8 Top-1，平均 20.90ms（小规模实验）。下一课 Day19 Codebase Retrieval。详见 [Day18 日记](learning/day18.md)、[Day17 日记](learning/day17.md) 与 [路线](roadmap.md)。

## Day18 最新实现

- src/rag/types.ts：Document/Chunk/EmbeddedChunk/SearchResult、EmbeddingProvider 与 VectorStore 接口；严格 Zod ChunkOptions（chunkSize 正整数、overlap 非负整数且小于 chunkSize）。
- chunker.ts：滑动窗口，步长 chunkSize-overlap，UTF-16 偏移、end 排他、ID documentId:index；末尾停止，空文档无 Chunk。
- similarity.ts：点积、模长、归一化、余弦；拒绝空、非有限分量、空槽及维度不匹配，归一化拒绝零向量；余弦 clamp。极端数值稳定性未覆盖。
- vector-store.ts：Map 内存索引，先批量校验和归一化，再同步 add；同 ID 覆盖、维度约束、查询归一化、点积及稳定降序 Top-K；返回独立 Chunk metadata，无 embedding。removeDocument/clear 删除并在空时重置维度。线性扫描 O(ND) 加排序 O(N log N)。
- embedding-provider.ts：OpenAI SDK 配置 apiKey/baseURL/model，批量 float；校验非空白输入、空槽、响应数量/index/唯一性/维度/向量合法性，恢复输入顺序；入口及成功 await 后取消检查、Signal 透传、原异常传播。未自研拆批/retry/deadline。
- retriever.ts：依赖注入；indexDocuments 校验配置、切分过滤纯空白、一次 embed、检查数量和位置、一次 add；retrieve 校验 query/topK 后空 Store 短路，单向量化并 search；取消后不提交或搜索。removeDocument/clear/size 委托。V1 追加及同 ID 覆盖，不支持整文档原子替换。
- scripts/rag-similarity-demo.ts 与 rag-retrieval-demo.ts：本地 Ollama OpenAI 兼容接口，bge-m3；不修改 CLI、Runtime、ToolRegistry 或生产 search_tools。

## 最新验证

| 模块 | 学习者本地报告 |
|---|---|
| Chunker | 35/35 |
| Similarity | 44/44 |
| VectorStore | 48/48 |
| EmbeddingProvider（Mock SDK） | 40/40 |
| Retriever（单元及真实 Store + Mock Provider） | 46/46 |
| 全量 Vitest | 49 文件，1304/1304，1.21s；新增 213 |
| TypeScript | npm run typecheck 无错误 |
| 真实 Ollama | 原生及兼容接口 3×1024 维，真实 SDK 调用成功 |
| 工具检索 | 六个模拟工具、八正样本：子串 1/8，语义 8/8 Hit@1 和 Hit@3；平均 0.0290ms vs 20.90ms；索引 212.29ms |

真实实验：香蕉/Banana 0.4997，句子版 0.6716，但英文苹果句对英文香蕉句 0.7190；上下文不保证排名改善。无对应能力的晚餐查询 Top-1 0.4918，读取网页内容 0.6696；全局阈值不能同时保留所有有效查询并拒绝能力缺失。相似度不是概率，相关性不是能力匹配；小样本非生产评测，基线非 BM25/正式 search_tools。具体数据见日记。代码提交 [29ffadd](https://github.com/7sings/dev-agent/commit/29ffaddee6c1d6650a0e36877d4af3c800be67f8)，AI 核对远程源码与文件列表，未独立执行测试或覆盖率。

## Day18 未完成事项与边界

- Retrieval 原型尚未把检索结果注入 LLM；生产 search_tools 仍为连续子串。精确工具名短路、混合检索、重排序、阈值、负样本评测为候选方案。
- 尚无仓库扫描、结构化代码切分、持久化、内容 hash 增量索引、模型身份/版本/配置校验、整文档原子替换、并发索引协调。文档缩短后旧 Chunk 残留。不同模型即使维度相同也不能假设向量空间兼容。
- 向量批次/文档总量预算、SDK 超时与默认重试策略、数值极端情况、CPU 密集检索阻塞待研究。Signal 不保证底层立即停止。
- 本地 Ollama 下载曾遇 Fake-IP 非公网地址安全拒绝；学习者已确认下载成功，最终网络配置未记录。脚本需要本地服务与模型，不属于全量自动测试。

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
- 收尾同步：学习者已推送 Day18 代码；远程文档更新后需拉取，不能推断当前本地工作区干净。




## 下一 Task：Day19 Codebase Retrieval

先读 AGENTS.md、progress、roadmap，确认本地 Git 状态。先设计安全文件扫描、过滤与 Document 契约，逐个 Task 推进代码结构切分、内容 hash 缓存/增量更新、持久化和旧索引原子替换，按实践决定范围。缓存需隔离 provider/model/version/向量配置及内容 hash。核心由学习者实现，AI 负责设计/Review/测试。Day20 Context Engineering、Day21 综合验收保持。今日结束，不追加开发。
