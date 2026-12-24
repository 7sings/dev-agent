# 当前学习状态（交接快照）

2026-12-24 · Day25-A/B 完成。下一次从 **Day25-C 进程内暂停与恢复** 开始。

## 下次会话起点

先读 AGENTS.md、[路线图](roadmap.md)、[Day25 日记](learning/day25.md)，再看 `src/core/agent.ts`、`graph-agent.ts`、`session.ts` 和 Day12 的 Interrupt 实验。每次按 2–3 小时安排，先约定停止条件。学习者实现核心逻辑，AI 负责解释、Review 和测试。超时顺延，不因课程编号赶进度。

1. 已选显式返回暂停状态的方案。保留现有 `AgentRunner.run()` 和 `AgentResult` 供评测和子 Agent 使用。拟新增 `AgentRunOutcome`、`ResumeOptions`、`ResumableAgentRunner` 和 `TaskConfig`，接口尚未写入仓库。
2. 首先用 `MemorySaver` 和按任务 ID 索引的内存配置验证 `start()` 与 `resume()`。按同一 `thread_id` 恢复，先识别中断，再检查最终正文。恢复时沿用原任务预算及输出目录，重新核验当前权限，单次调用传入新的 signal 和 onEvent。
3. **停止条件**：Mock 模型一读两写，暂停时未写文件，批准 A、拒绝 B 后只有 A 落盘，读取只执行一次，三条结果顺序正确。达到条件即收尾。Session 和 CLI 可留到下一次，只有 completed 才提交历史。

## Day25-A/B 已完成与边界

- `3a98bec` 已接通五个工具节点。直接执行、用户拒绝及策略拒绝最终按原始调用顺序汇总。审批节点在恢复时重放，requestId 已在前一阶段生成。
- 正式 Runtime 仍使用 `.compile()`，审批路径会报 `No checkpointer set`。临时加 Checkpointer 后，现有 `run()` 仍会将暂停误判为 `No content in assistant message`。完整 Resume 仅在临时验证中通过。
- 测试工具显式授权后，82 个文件、2414/2414 通过。源码和四个修改的测试文件分别通过类型检查。未修改生产默认权限，未授权的 MCP 和子 Agent 工具仍可能被拒绝。
- 后续核对 Guard 使用的目录与工具实际绑定目录，避免独立配置不一致。文件系统异常可能暴露绝对路径，需统一脱敏。已落盘但未保存执行结果时，恢复可能重试。不得把 EEXIST 直接当作成功。旧 `executeTools` 已解除注册，暂保留方法。

## Day24 历史记录（审批接入前）

- `npm run dev -- --allow-create-file` 启用本进程的写入能力。输出路径见启动日志。默认不注册，开启后通过 `createBuiltinRegistry` 加入首轮工具。读取范围仍为 `src/`。
- `resolveSafeCreatePath` 限定单层文件名，`createFileTool` 限制 UTF-8 正文最多 64 KiB，`atomicCreateFile` 先暂存再通过硬链接发布。禁止覆盖，已提交文件不会随 Session 失败回滚。
- 代码基线 `79acc4a`。全量 79 个文件、2328/2328 通过，源码和新增注册测试类型检查通过。真实 CLI 两轮、一次工具调用，已核对 `hello.ts` 的 70 字节内容。未开放项目目录写入或文件编辑。

## 前期成果

Day23 已完成 Graph 迁移和 Legacy 退役。评测入口仅运行 Graph。历史实验及结果见 [Day23](learning/day23.md)、[Day22](learning/day22.md) 和[路线图](roadmap.md)。后续依次计划开展子 Agent 审查、可观测性与可靠性、综合实践。

## 类型速查

ScannedFile → CodeDocument；Parser 根据原文输出 CodeSpan 边界，Chunker 结合原文和边界得到 CodeChunk → EmbeddedChunk<CodeChunk> → VectorStore<CodeChunk>。Document/Chunk 是基础类型；CodeDocument 附 hash/size（并非代码独有，命名可后续审视），CodeChunk 附行号。IndexedDocument（仅 id/hash）组成 Manifest；IndexDiff 描述变化；VectorStoreUpdate 描述增删指令；IndexUpdateResult 返回计数；SearchResult<T> 返回 chunk/score。IndexSnapshot 组合 Manifest、向量和索引级兼容性配置，不保存可推导维度/计数或运行时锁。

## RAG 边界与 backlog（正式接入仍待做）

- V1 同实例同仓库、独占 Store；调用方负责提供一致的 canonical root 和真实模型身份，未强制绑定实例或核验模型权重版本/解析器版本；配置不兼容的快照拒绝恢复，重建由调用方触发。load 负责结构/版本；直接 restore 的输入约定为已结构校验的 Snapshot。JSON 缓存包含源码/向量，仅限可信本地，未实现鉴权、读取预算、完整性校验、fsync/断电保证、跨进程互斥。rename 的原子替换依赖本地文件系统，异常清理为 best effort。
- 未实现向量拆批、完整 gitignore、严格文件系统快照/TOCTOU、递归 AST、Unicode LS/PS、token-aware 切分；扫描范围变化可能引发删除，输入必须是完整快照。仍为线性相似度扫描的内存向量库；未实现生产语义工具、混合检索、重排、检索负例/更大规模评测或自动上下文注入。Playground 过滤、精确符号搜索与语义搜索融合均待按真实需求决定，不自动扩张范围。

## 当前基础架构

- LLMClient 提供 complete/chat/streamChat/streamComplete；ChatSession 保存完整历史、成功后提交，AgentRunner 保留统一接口，Graph 为唯一 Runtime，AGENT_RUNTIME 仅接受 graph。Graph Runtime 无正式 Checkpoint。
- 公共 agent-support 与 reliability：模型 retry(withTimeout)，SDK maxRetries=0；工具 withTimeout 不自动重试；全局取消向上传播，普通工具错误反馈模型。默认 maxIterations=10、llmTimeoutMs=60000（CLI 180000）、llmMaxRetries=2、toolTimeoutMs=10000。
- ContextManager 共享启发式估算器，CLI 实验配置 327680/40960/20480；Day20 已接入两级模型可见工具正文预算及压力裁剪，仍超限时失败；保留可容纳的连续历史后缀。Day21 已做新的有界 Review，完成情况与事实准确性需分开评估，原 Day10 同口径复测未确认。
- 内置源码读取工具使用 SafePath、扩展名及敏感文件名限制，64 KiB 读取限制及按行切片（默认200、最多500行）；ripgrep 字面量搜索、结果截断、子进程输出预算与 Signal。不是生产沙箱。
- Skills 已支持用户/项目多目录、原子快照、真实路径与文件校验、动态刷新和上下文同步；发现仍读取整个文件，正文不预先注入模型上下文。
- Day 11/12 的 SQLite 恢复实验仍在 Playground，正式 Graph 已有审批节点；Day 12 收尾专项复测无独立记录。Day 13/14 独立子 Agent 上下文、Scoped Registry、Subagent Tool 与父子 Graph Mock 集成已完成；正式 CLI 默认 Subagent、持久化子任务、Global Budget/HITL 未实现。参见对应学习日记。

## 未完成事项与边界

- Plugin/Discovery：Day21 已支持多关键词评分；短词噪声、跨语言语义、候选阈值与排序评测待补，Day18 独立 Embedding 实验未正式集成；工具目录规模、辅助模型预算/取消、搜索与代码搜索歧义待验证。MCP 懒连接、运行时安装/注册/卸载、tools/list_changed、细粒度授权及信任审批尚无。当前关闭不撤销 Skill，启动/退出模式；回滚不证明外部进程退出或副作用撤销。敏感 URL 输出脱敏与日志分级待补；主动取消时的旧 Graph System Prompt 调试输出已移除。

- Skills：TOCTOU（realpath/stat/readFile 之间）、并发 discover/refresh、刷新取消、相对根目录及根链接变化的信任策略、显式信任审批、Registry 提交后 Prompt 更新失败的跨模块一致性、任务运行时更新 Prompt、旧历史中已加载 Skill 指令残留、总目录/元数据预算。当前只适合可信本地目录，不是沙箱；/skills 空列表文案与刷新原输出根因待补，不阻塞今日结束。

- MCP：可信第三方版本固定、工具执行级输出预算（模型可见正文已有统一限制）、自动分页边界实测、异常退出检测/重连、关闭失败追踪、运行中调用优雅关闭。严格全有或全无初始化，可选 Server 降级尚未支持。当前关闭逻辑若注销意外抛错，仍需保证 Client 清理；本地注册事务不撤销外部副作用。
- Context：真实 Tokenizer/Usage 校准、API 输出长度限制、JSON/Unicode 安全裁剪、自动重复探索停止、LLM Compaction、ArtifactStore、Prompt Cache 评测；完整历史持续增长，正文预算不限制工具执行/存储。
- Runtime：整体 deadline、幂等性、Jitter/Retry-After、会话持久化/并发 CAS、正式 Checkpoint/HITL 与共享预算；普通纯文本 chat/streamChat 尚未接入自研可靠性；Agent 的 complete/streamComplete 已共用可靠性策略。
- LangGraph #3553 依赖版本及 Case 08 正式修复核验；历史覆盖率不是今日覆盖率。

## 新会话提示词

继续 dev-agent Day25-C。先回顾显式暂停协议，再从 agent.ts 的四个类型开始。今天只以进程内恢复为目标，最多 2–3 小时，不追加 CLI 或 SQLite。
