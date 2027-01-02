# 当前学习状态（交接快照）

2027-01-02 · Day28-D 离线验收完成，真实模型自主修改待验证。

## 下次会话起点

按 [Day28](learning/day28.md) 在临时目录使用真实模型完成去除 V 的需求。检查 Diff、测试和模型实际 Usage，不将固定回放等同于真实模型的判断能力。不要覆盖本地项目改动。

## Day28-D 验收结果

固定响应驱动真实 Session、Graph、读写工具、审批、Reviewer 证据检查、SQLite 历史和回滚。草稿保留截断，验证反向恢复后再应用正确版本并逐字核对。CLI 审批只接受 Y/N。源码、脚本和改动测试通过类型检查。全量 101 个文件 2647 项通过。无实际 API 用量或账单。

## Day28-C 验收结果

/review 手动触发，AGENT_AUTO_REVIEW=1 启用批量自动审查。独立 Registry 仅暴露目标文件的只读快照。8 个专项用例和 CLI 两种模式的模拟会话通过，全量 101 文件 2645 项通过，源码、脚本及新增测试类型检查通过。未调用真实模型，真实缺陷检出率待验证。

## Day28-B 验收结果

/undo 与 /rollback <ID> 共用回滚逻辑。正式替换前再次核对历史、权限和内容，/edits 标记已撤销记录。8 项专项测试，100 个文件共 2637 项通过，源码、脚本和相关测试通过严格类型检查。仍存在最终复核到 rename 的竞态、rename 后数据库提交前的崩溃窗口。见 [Day28](learning/day28.md)。

## Day28-A 验收结果

CLI 写入模式通过 node:sqlite 按工作区记录 edit_file 操作。/edits 可按相对路径筛选。验证连续两次批准、拒绝、替换失败、权限、快照字节和跨进程查询。源码、脚本及改动测试严格类型检查通过，全量 99 个文件 2629 项通过。跨文件系统和数据库的崩溃恢复未实现。见 [Day28](learning/day28.md)。

## DeepSeek 思考模式适配验收结果

新增 `src/core/reasoning.ts`，支持 `LLM_THINKING=enabled|disabled` 配置并透传 `thinking` 参数；`StreamAccumulator`、`LLMClient`、`completeWithReliability`、`GraphAgentRuntime`、`RunTrace` 与 CLI 已打通 `reasoning_content` / `reasoning_delta` 流式提取、防重复重试与淡色展示。`prepareMessagesForModel` 保证同轮工具调用保留 `reasoning_content`，跨用户轮次自动剥离历史思考内容。源码、脚本与新增测试通过严格类型检查，全量测试通过。

## Day27-E 验收结果

新增 `src/core/usage.ts`，`LLMClient`、`GraphAgentRuntime`、`RunTrace`、`EvaluationReport` 与 `scripts/evaluate-models.ts` 已贯通实际 Token Usage 与估算分列；缺失值保留为 `null`，仅在已知合法单价且用量完整时折算成本。源码、脚本与新增测试通过严格类型检查，全量测试通过。见 [Day27](learning/day27.md)。

## Day27-D 验收结果

新增 `src/core/trace.ts` 与工具/审批生命周期事件，用同一条 `traceId` 关联模型、重试、工具和审批，分开记录首个参数分片、首个可见代码行、收流、审批等待与实际执行耗时，不保存原始参数或正文。CLI 支持 `AGENT_TRACE=1` 与 `/trace`。源码、脚本与新增测试通过严格类型检查，全量测试通过。见 [Day27](learning/day27.md)。

## Day27-C 验收结果

CLI 已使用文件预览队列。暂停模拟流时首行可见，第二个文件等待，尚未审批和写入。源码和四个相关测试文件通过严格类型检查，95 个文件 2589 项全量测试通过。真实供应商节奏未验证。见 [Day27](learning/day27.md)。

## Day27-B 验收结果

stream-json 3.7.0 已加入依赖。7 组专项测试、94 个文件 2583 项全量测试、源码和新增测试类型检查通过。仅回放模拟事件，暂未接入终端。见 [Day27](learning/day27.md)。

## Day27-A 验收结果

模拟流中，Session 的 onEvent 在尾片前收到工具增量。正文、最终消息和审批时机保持不变。源码及三个改动测试文件类型检查通过，专项 30 项、全量 93 个文件 2576 项通过。见 [Day27](learning/day27.md)。

## Day26-C4 验收结果

- `--allow-write` 允许逐项审批创建和编辑，`--allow-create-file` 仍只允许创建。编辑审批绑定路径、原文摘要、权限与 Diff。提交前复核并保存原始字节，最终复核与 rename 之间仍有竞态窗口。版本历史和用户回滚待做。
- 创建预览、编辑 Diff、模型回答中的代码块和读取历史已支持高亮。CLI 在 `5a1680c` 后始终传入 onEvent，模型正文流式显示。工具参数在内部聚合，正式审批仍等待完整参数。
- 在 `5a1680c` 验证源码类型检查和全量测试，93 个文件、2574 项通过。LangGraph 已升级到 1.8.2，嵌套调用取消回归用例通过。未由自动测试推断真实供应商的分片节奏。

## Day26-C1 至 C3 验收结果

- Graph 通过运行时注册表生成审批快照，Guard 复核参数与执行环境。精确替换和 Diff 生成均为纯函数。
- FileSnapshotStore 已独立验证。has 检查存在性，load 验证内容，save 原子发布并检查已有对象。目录与文件检查后仍存在路径被替换的时间窗口。
- 89 个测试文件、2537 项通过。源码和两份新增测试通过严格类型检查。尚未接通编辑、历史记录、回滚或快照回收。

## Day26-B 验收结果

- CLI 默认工作区为进程当前目录，可用 `--workspace` 覆盖。默认只读，启用 `--allow-create-file` 后获批文件直接写到工作区的已有目录。禁止覆盖，尚未实现编辑。
- 文件工具共享路径策略，搜索与读取返回工作区相对路径。宿主配置与工作区分离。旧的无工作区工具导出仍保持 src 范围，供现有测试、评测等兼容调用。
- 全量 87 个文件、2493 项通过。新增 24 项工具集成测试，包含真实 ripgrep。Mock 模型 CLI 验证了两种工作区选择、审批和回读。尚未使用外部模型验证。

## Day26-A 验收结果

- `57a90be` 接通 CLI 和 Session。复用同一个 readline 收集决定。通过 `onApproval` 执行多轮审批，恢复时使用 Runtime 返回的任务 ID。
- 审批中按 Ctrl+C 会取消输入，Session 请求 Runtime 释放暂停任务，不提交本轮历史。拒绝单项会继续处理。已写入文件不会自动回滚。
- `npm test -- tests/core/cli-approval.test.ts` 新增 15 项。Mock 模型、真实 readline 和临时目录验证了批准 A、拒绝 B、只读取一次。全量 84 个文件、2440/2440 通过。源码与新增测试通过严格类型检查。未运行真实模型 CLI。

## Day25 已完成与边界

- `4bca3e2` 已接入进程内恢复。每个 Runtime 复用一个 `MemorySaver`，通过 `thread_id = taskId` 找回状态。恢复时沿用任务配置，重新传入 signal 和 onEvent。同一任务并发恢复会被拒绝。
- 预校验失败可重试，二次暂停保留任务。完成或进入执行后失败会清理配置并尝试删除 checkpoint。旧 `run()` 遇到审批先清理再报错。Day26-A 已由 Session 接管 CLI 审批循环。
- 新增 11 项正式测试。全量 83 个文件、2425/2425 通过，源码和新增测试通过严格类型检查。使用 Mock 模型及真实临时目录，未调用外部模型。专项命令为 `npm test -- tests/core/graph-agent-hitl.test.ts`。
- 未声明权限的工具默认需要审批，缺少审批支持时拒绝。未授权的 MCP 和子 Agent 工具仍可能被拒绝。
- Guard 已核对工具绑定的写入目录。文件系统异常可能暴露绝对路径，需统一脱敏。已落盘但未保存执行结果时，恢复可能重试。不得把 EEXIST 直接当作成功。旧 `executeTools` 已解除注册，暂保留方法。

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

- LLMClient 提供 complete/chat/streamChat/streamComplete；ChatSession 保存完整历史、成功后提交，AgentRunner 保留统一接口，Graph 为唯一 Runtime，AGENT_RUNTIME 仅接受 graph。Graph 通过 MemorySaver 在同一进程内暂停和恢复。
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
- Runtime：整体 deadline、幂等性、Jitter/Retry-After、会话持久化/并发 CAS、跨进程审批恢复、暂停任务过期与共享预算；普通纯文本 chat/streamChat 尚未接入自研可靠性；Agent 的 complete/streamComplete 已共用可靠性策略。
- 实际供应商是否分片返回工具参数仍需观测。历史覆盖率不能代表当前覆盖率。

## 新会话提示词

继续 dev-agent Day27-A。先用一个只有工具调用、没有正文的模拟流定位延迟。今天只打通工具参数事件，监听器在流结束前收到分片就停，保留现有审批和执行边界。

## 27-C 后续修复

创建路径支持汉字。新增临时目录测试验证中文报告在批准一次后写入，非法路径返回脱敏提示。全量 95 个文件 2601 项通过。后续仍从 27-D 开始。
