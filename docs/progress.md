# 当前学习状态（交接快照）

更新日期：2026-12-10。Day 1–14 主体学习完成；Day 14 已实现 Scoped Registry 与 Subagent Tool Adapter，父子 Graph Runtime 通过 Mock 集成验证。学习者本地 25 文件、501 passed / 1 skipped（502），1.34s；46/46 Playground。Case 08 待上游 LangGraph 修复发版后复测。远程读取时 Case 08 尚未 skip、调试日志仍存在；需同步核对。Checkpoint/HITL/Global Budget 正式接入尚未实现；legacy 默认不变。详见 docs/learning/day14.md。下一课 Day 15 MCP Engineering。

## Day 13 新增架构与验证

- `langgraph-subgraph.ts`：父子共用 State，直接嵌入已编译子图；示例结果 6 行/2 TODO，空字符串 0 行、兼容 LF/CRLF。共享 State 不是 Context Isolation。
- `langgraph-subgraph-isolation.ts`：独立 Parent/Child State，通过 Adapter 映射 `code → source` 和 `summary → parent`；内部 Reducer 累积工具和消息。学习者日志：原始工具结果 10,600 字符、子图完整序列化 State 11,374 字符、父图更新 32 字符；父图键只有 taskId/code/summary/report。模块级 observations 不适用于并发准确计量。
- `langgraph-subagent.ts`：独立消息历史与 Mock `count_todos` Agent Loop（2 次模型决策、5 条消息、业务预算 2）；Supervisor 显式委派 task/code，仅接收 report，父图无内部 messages。当前 main 的 Supervisor Adapter 没有显式传递 `recursionLimit:10`；真实 Tool Calling 协议、取消传播和独立超限断言尚未验证。
- `langgraph-parallel-subagents.ts`：Promise.allSettled 保持任务顺序，两个任务成功（2/1 TODO），空白任务失败但不影响其他结果；无并发上限、持久化隔离与副作用回滚。
- `langgraph-parallel-benchmark.ts`：一次本地测量串行 425.56ms、并发 209.85ms（2.03×），模拟外部异步等待；不代表真实 LLM 性能。
- `langgraph-parallel-abort.ts`：共享 Signal 取消两个定时器任务，均为 AbortError；预取消、正常完成、完成后取消通过。尚未验证真实 Graph/LLM/Tool 取消链路。
- `langgraph-context-isolation.ts`：共享上下文 33,243 字符，隔离 Supervisor 197 字符（减少 99.41%）；三子任务 10,133/15,141/8,131 字符，子任务合计 33,405，含 Supervisor 33,602；**不是 Token Usage**。源码仍有 `summaries[i]!` 非空断言。
- `langgraph-subagent-report.ts`：Zod Finding/Report 契约；第 2/4 行、空输入、第 1 行和非法 `line=0` 测试按学习者日志通过；main 已捕获预期 ZodError，避免脚本因此异常退出。
- Day 13 没有更改正式 Runtime；真正的 Subagent 集成、授权、Token 使用、任务级取消/预算、并发控制与自动化测试留待后续。

## Day 14 新增架构与验证

- Scoped Registry：可信白名单构建独立 Registry，复用 Tool 实例，拒绝缺失/重复名称，不是沙箱。
- Subagent Tool：严格 task 参数（trim、1–8000），独立 system/user messages，透传当前 Signal，仅返回 content/iterations/toolCalls，拒绝空答案；Mock 父子 Graph 各两轮、一工具。
- 新增正式测试 16 + 26 + 9 = 51；Playground 22 + 24 = 46 全过。上游 Issue #3553：嵌套 Signal 被 Runner 继承值覆盖；临时依赖补丁验证通过。用户报告上游修复，待发版；不增加业务兼容代码。
- 设计未实现：共享根预算及原子持久化消费、稳定委派 ID 与子任务独立 Checkpoint、HITL 暂停向上传播及具体操作审批绑定。
- 第二周知识验收 5/10、10/10、9/10；重点复习 Superstep 状态可见性、Command、Pending Writes、节点重放及协作取消。

## 下一 Task：Day 15 MCP Engineering

先核对 MCP 当前配置与权限边界，设计可信工具白名单（按远端名称）、最终工具名约束及未知项处理，再实现取消透传和生命周期回滚；Mock 与真实 stdio 验证。一次只推进一个 Task，核心实现由学习者完成。先核对本地 Git/测试状态，待上游发版恢复 Case 08；Day 12 收尾专项复测仍无独立日志。

## 最新架构与接口

- `LLMClient`：`complete({messages, tools?, toolChoice?, signal?, maxRetries?})` 返回完整 assistant message；`chat()`、`streamChat()` 用于纯文本。OpenAI SDK 接入 DeepSeek；尚无输出长度控制。
- `ChatSession(llm, systemPrompt, agent, contextManager?)`：内存完整历史；send/streamSend 通过私有 prepareMessages 准备模型输入，sendWithTools(content, options?) 委托 AgentRunner（legacy 或 graph），透传 AgentOptions；成功且未取消后提交完整历史。流式提前退出或异常不提交。
- `AgentRuntime(llm, registry, contextManager?)`：run 返回 content、完整 messages、iterations、toolCalls；maxIterations 默认 10，安全正整数。每次 complete 前 prepare(tempMessages, tools)，仅裁剪请求视图，不覆盖工作历史；异常直接传播。最后一轮仍可执行工具。
- `AgentOptions`：maxIterations 默认 10、llmTimeoutMs 60000、llmMaxRetries 2、toolTimeoutMs 10000、可选外部 signal；入口校验，循环及异步边界检查取消。模型请求 retry(withTimeout)，每次独立内部 Signal，SDK maxRetries=0，初始退避 500ms、上限 5000ms；TimeoutError、APIConnectionError、408/429/5xx 可重试，其他错误直接传播。每轮上下文只准备一次，重试不计为新迭代、不重放工具。
- `src/utils/reliability.ts`：abortableSleep 支持取消及资源清理；withTimeout 校验正安全整数且 <=2147483647，内部 Controller 传播外部取消，Promise.race 结束等待，finally 清理。retry 的 maxRetries 为非负安全整数（不含首次），退避有上限，检查取消优先于结果及策略；abortableSleep 本身未校验 ms。
- 工具仅 withTimeout，不自动重试；局部超时生成失败 tool message，外部取消直接抛原始 reason。Registry、defineTool、业务工具接收可选 Signal；readFile 原生支持，resolveSafePath/stat/readdir 在异步边界检查。CLI 任务 Controller 每次创建，finally 清除；shutdownController 控制 question 和退出，SIGINT 执行时取消任务、空闲时退出。
- `TokenEstimator` 接口：estimateText、estimateMessage、estimateMessages、estimateTools。HeuristicTokenEstimator：ASCII 0.25、其余 Unicode 码点 1，向上取整；消息完整 JSON + 4 开销，工具数组整体 JSON，空数组 0。成本可加。
- `groupMessages()`：开头连续 system；每个 user 开新 turn，assistant/tool 归入当前轮；拒绝孤立 assistant/tool、中间 system 与不支持角色。仅分组，不完整验证工具调用协议。
- `ContextManager(estimator, options)`：contextWindow 安全正整数；reservedOutputTokens 与 safetyMargin 安全非负整数，margin 默认 0，固定输入预算必须为正。calculateBudget(tools) 扣除输出预留、安全余量及工具成本；messageBudget 必须为正。
- `prepare(messages, tools?)`：保护 system 和最后一轮（包含当前工具链），超限抛错；逆序贪心保留最长连续历史后缀，返回 messages、estimatedInputTokens、messageTokens、toolTokens、removedTurns。不修改输入数组或消息对象；不做深拷贝。估算输入 = 消息 + 工具成本。
- CLI（src/index.ts）共享 ContextManager，配置 32768 / 4096 / 2048；实际 CLI 默认调用 sendWithTools。Context 日志记录估算输入与本轮排除历史轮次数，不累计为永久删除。
- ToolRegistry：注册、查找、Schema 收集与分发；名称必须与 Schema 一致。defineTool 使用 Zod 4 生成 input JSON Schema，异步包装 parse，业务参数为 z.output；四个工具 strictObject + 非空白正则。
- executeToolCall：成功/失败包装为 JSON {success:true,data} / {success:false,error}，保留 tool_call_id；工具错误反馈模型。
- 文件工具：get_current_time、list_directory、read_file、search_code；SafePath 逻辑与真实路径限制 src；普通文件、扩展名、敏感文件名及 64 KiB 限制。仅可信本地工作区。

- `search_code`：字面量查询、默认 src、区分大小写、maxResults 默认 30（1–100）；resolveSafePath + stat 目录检查，iglob 扩展名白名单及敏感名排除，64 KiB 文件限制，不递归跟随符号链接。`runRipgrep(args, {signal?,maxStdoutBytes?,maxStderrBytes?})` 通过 spawn 无 shell 执行，默认 256/16 KiB，UTF-8 解码后字节计数，超限 reject OutputLimitError 并尝试 kill，退出码 0/1 正常；保留取消原因。`parseRipgrepOutput` 校验 match、相对路径、保留缩进，发现额外有效匹配才 truncated。CLI 已注册并更新 System Prompt。

- MCP：`mcp.json` → McpManager.initialize(configPath, registry) → connectMcp(config) → stdio Client → registerMcpTools(client, registry, serverName)。项目自研 project-info 与第三方 filesystem 均接入；工具名 mcp_<serverName>_<toolName>。Adapter 转换 Schema、校验对象、转发 callTool 与 isError；当前只有预/后取消检查，无 SDK Signal 透传。Manager.close 使用 allSettled，忽略关闭失败；无注册回滚或热插拔。
- Skills：`skills/loader.ts` 的 SkillRegistry.discover/list/load；启动时扫描项目 skills 一级目录，将 name/description 注入 System Prompt，load_skill 按需获取正文。用户级目录、动态注册、list_skills、Plugin、Subagent 只讨论未实现。

## Day 8 新增架构

- `src/playground/langgraph-basic.ts`：StateSchema + Zod，normalize → analyze → summarize；普通字段覆盖，logs 数组拼接，executedNodes 数字累加（ReducedValue）；节点只返回局部更新，校验上游可选字段。
- `langgraph-parallel.ts`：normalize 分发 countCharacters/countWords，数组形式 addEdge 汇聚 summarize；同一 Superstep 读同阶段状态，更新由 Channel/Reducer 合并。LastValue 多写入抛 InvalidUpdateError。
- `langgraph-stream.ts`：graph.stream 的 updates / values / custom 及多模式元组；ProgressEvent + config.writer?.()；模拟延迟 20ms，进度 0/25/50/75/100。事件通知、状态提交与最终成功分离。三例均独立于原 AgentRuntime，无真实 LLM 调用。

## Day 9 新增架构

- `langgraph-routing.ts`：Zod Intent、PathMap、Conditional Edge 可见来源节点更新；静态边与条件边叠加可能冲突。
- `langgraph-loop.ts`：业务尝试预算、success 优先、pending/failed 终态、recursionLimit；死循环实测 5 次 Node。
- `langgraph-command.ts`：Command update/goto、ends 声明、动态 Fan-out、边界 >= 修复、goto 数组断言；35 组与参考条件边 Graph 差分一致。
- `langgraph-agent.ts`：Mock ModelResponse 可辨识联合、Observation isError、callModel/executeTools 循环、成功/耗尽收尾；模拟未知工具错误反馈后恢复，搜索路径传递给读取；正常 3 模型/2 工具，恢复 4 模型/3 工具。无真实 LLM/文件执行、参数校验或 tool_call_id；最后一轮工具请求不执行，与原 AgentRuntime 最后一轮仍可执行工具不同。

## Day 10 新增架构

- AgentRunner 统一 run 接口；ChatSession 依赖接口。GraphAgentRuntime 构造时 compile，State messages 追加、iterations/toolCalls 累加，response/content 覆盖；Runtime Context 每次 invoke 注入工具 Schema、超时、重试配置，NodeConfig.signal 传播取消。
- callModel -> 条件路由 executeTools/finalizeSuccess；executeTools 串行处理整批消息，按预算回 callModel 或 finalizeFailure；最后一轮仍执行工具，空答案拒绝，recursionLimit = 2 * maxIterations + 5（安全整数检查）。工具批次失败不提交局部 State 更新，但外部副作用不会回滚。
- agent-support.ts：resolveAgentOptions、completeWithReliability、executeToolCall；两种 Runtime 共用参数、模型 retry(withTimeout)、工具 withTimeout 及错误协议，重试不增加逻辑迭代、不自动重试工具。Graph z.custom<Message> 不做完整协议验证。
- CLI AGENT_RUNTIME=legacy（默认）/graph，非法值拒绝；共享 Registry、MCP、Skills、ContextManager，180s 模型超时不变。未修改 Checkpoint/HITL/Subagent。

## Day 11 新增架构（独立 Playground）

- langgraph-checkpoint.ts：MemorySaver、Thread 隔离、ReducedValue；getState/getStateHistory、checkpoint_id、parentConfig。单节点 Graph 三次 invoke 实测九个快照，step -1 至 7；不泛化快照数量。
- langgraph-recovery.ts：prepare → execute → finalize；失败后 invoke(null, config) 跳过已完成节点，失败节点重放。外部写入两次而成功日志一次；历史 Replay 保留原快照。Checkpoint 非事务、非 exactly-once。
- langgraph-persistence.ts：SqliteSaver（新增依赖 ^1.1.1），CHECKPOINT_DB_PATH 默认 ./checkpoints.sqlite；start/resume + taskId，重复启动/未知或已完成任务恢复拒绝；仅串行保护。默认 DB 及 wal/shm 已忽略。测试用独立临时目录、spawnSync、15s 超时、1MiB 输出、finally 清理。
- 设计未实现：任务级 thread_id=taskId，ChatSession 保留成功历史所有权；startTask/resumeTask/getTaskState 候选接口，保留 run；恢复重新注入运行时依赖及取消信号，持久化预算/配置版本；baseVersion 乐观锁防止旧任务覆盖新会话，跨进程需持久化和原子 CAS，冲突保留结果。副作用幂等键需外部系统支持。

## Day 12 新增架构（独立 Playground）

- langgraph-interrupt.ts：MemorySaver、prepare/askHuman/finalize；interrupt 返回请求，Command.resume 重放节点，最终计数 1/2/1；logs 只提交成功节点更新。模块导入不自动执行实验。
- langgraph-approval.ts：read_file allow/write_file review/未知 deny；审批与执行分离，approve/reject 枚举、正向 canExecute；基础真值表 12 项并入 approval-test，Graph 测试 18 项，共 30 项。基础实验仅验证 State 权限/决策组合，不保证可信策略。
- langgraph-approval-modify.ts：strict union approve/reject/modify，完整替换 args，保留原始 toolCall，effectiveToolCall 保存校验后新对象；执行前重新计算工具名策略、校验决策、候选存在/id/name/严格参数。未实现实际参数审批绑定、真实文件访问或副作用。拒绝与异常分离。
- langgraph-multiple-interrupts.ts：姓名/年龄同节点两次 interrupt，三次 invoke 计数 3/3/2/2/1/1；第一次恢复 Alice 仅局部变量，State.name undefined，前两次 checkpoint_id/step=0 相同；第二次暂停 next=[] 但 tasks 有 interrupts，不能仅用 next 判终态；最后 Alice/28 一次提交。保持调用顺序确定；name State optional，节点 trim 后 min。
- langgraph-hitl-persistence.ts：SqliteSaver、HITL_DB_PATH 默认 ./hitl-checkpoints.sqlite；start/status/resume；历史判断存在，interrupt 优先于 error，再检查 next/tasks 与业务终态；其他 pending。CLI 先校验输入，状态查询不执行节点；恢复只重放审批节点；工具 Mock，权限执行前重算，单数 toolCall payload（旧 DB 请求未迁移）。测试独立临时 DB、spawnSync、15s 超时、1MiB 输出、TEST_RESULT、finally 清理。
- Task 5 设计（未实现）：保留 AgentRunner.run；PersistentAgentRunner 候选 startTask/resumeTask/retryTask/getTaskState；completed/waiting_for_human/failed 结果，查询另含 pending/not_found；审批绑定具体请求及可信记录，失败恢复与审批恢复分开，拒绝工具可反馈 tool message，避免重复请求绕过。Checkpoint 保存任务工作消息，ChatSession 成功后提交，单 Session 单未完成任务为当前建议，未来持久化原子版本 CAS。多工具队列、预算、依赖重建待设计。

## 最新验证

2026-12-10 学习者本地：25 文件、501 passed / 1 skipped（502），1.34s；Day 14 Playground 46/46，此前 typecheck 通过；临时依赖补丁专项 Case 08 通过，非正式发版验证。未独立运行测试或重测覆盖率。

2026-12-06 学习者本地（收尾前）：Interrupt 15/15 20.29ms、Permission 12/12 1.31ms、Approval 18/18 33.55ms、Modify 33/33 42.07ms、Multiple Interrupts 23/23 40.12ms、Persistent HITL 24/24 14544.36ms；合计 125/125，分次耗时 14681.70ms。Approval 首次 17/18 字段复数问题；Modify 首次 32/33 伪造 allow；Multiple 首次 22/23 空白姓名，均修复复测通过。跨进程 PID 37100/37246/37400/37544/37694，status 不执行节点，approve 0/1/1/0、reject 0/1/0/1；非法输入前后可观察 checkpoint/interrupt/State 相同，后续合法批准测试通过。学习者报告回归无问题；本日具体 Vitest 数/耗时、独立 typecheck 输出未提供；未重测覆盖率。远程变更仅十个 Playground/测试文件及 .gitignore，无 DB、依赖或核心模块变动。收尾提交 70b5855、f961d95、7845157、c74eabf、37cdd9d：消除导入副作用、迁入真值表、恢复 optional、持久化权限与协议一致性及清理。收尾后五脚本目标 125 项，尚未运行。详见 learning/day12.md。


2026-12-05 学习者本地：Checkpoint 14/14（32.71ms）、Recovery 15/15（33.10ms）、Persistence 14/14（7625.09ms）；合计 43/43，正式 Vitest 22 文件 451/451（625ms），npx tsc --noEmit 通过。干净 SQLite 跨进程 PID 24532/24552，恢复 prepare=0、execute=1、finalize=1，最终 next=[]。第一次复用旧 Thread 出现历史污染，后清库验证；自动化验证生命周期保护。Persistence 首次 8/14，六个 resume 缺 TEST_RESULT，统一输出后通过。远程变更仅四个 Playground、依赖及 .gitignore，无核心 Runtime 或数据库文件新增。收尾提交 df73d66、3d44b17：预期异常过滤、历史迭代提前退出、删除重复判断/未用 import、子进程诊断。上述测试为修复前，待 pull 后复跑 Persistence/typecheck；未独立执行，未重测覆盖率，不新增正式测试。详见 learning/day11.md。


2026-12-04 学习者本地报告：Graph Loop 33/33（78.83ms），LLM Reliability 30/30（8278.82ms），Differential 18/18（361.85ms）；正式 Vitest 21 文件 435/435（514ms）。共 516 次通过，分次运行；另有早期单节点 13/13（23.70ms，已替换）。差分覆盖消息、模型请求、工具轨迹、预算/异常、超时；两个 Runtime 的模型和工具取消均保留原始 reason 对象身份。远程 main 源码已核对。最终 typecheck 输出未收到。新增 tests/core/graph-agent.test.ts 16 个正式用例（真实 Graph、Mock、Fake Timers），包括重试不重放工具、会话提交、超限后恢复、预算安全整数与并发；首次 450/451，差分测试在 run 结束后复制 Mock 参数，legacy 的可变历史引用已增长；提交 d1083d6 改为调用时深拷贝并独立断言 [2,5,7]，不修改业务代码。复测 22 文件 451/451（710ms），Graph 专项 16/16（51ms）。覆盖率截图：Statements 94.06%、Branches 89.28%、Functions 96.07%、Lines 93.97%；agent 四项 100%；agent-support 95.45/90.32/100/95.23；graph-agent 92.06/82.75/100/92.06。覆盖率运行的独立测试计数与耗时未展示。

真实 graph CLI：普通对话、目录查询、多轮取消机制分析（4 轮，最终估算 26184）、MCP project-info dependencies 成功；Skill 加载成功但完整审查未完成。Review 估算输入 5421/6081/10269/20042/26105，已裁剪 4 个历史轮次，第 6 轮在新增四个搜索结果后报 Model context is not enough（本地预算 26624，非 API 报错）。失败后可发起下一任务，第 3 轮 Ctrl+C 输出 Task cancelled；未实测退出/MCP 子进程关闭。具体见 learning/day10.md。

2026-12-03 学习者本地验收：Routing 12/12（40.58ms）、Loop 16/16（39.95ms）、Command 15/15（95.70ms）、Agent 30/30（31.96ms），共 73/73 Playground；Command 35 组差分输入全部匹配。正式 Vitest 21 文件 435/435（479ms）；npm run typecheck 通过（src 范围，包含 Playground，不含 tests）。覆盖率未重新运行，沿用 2026-12-02 历史报告。远程 main 四个 Playground 已静态评审，无阻塞性问题；保留教学注释、重复辅助函数、Command 未使用 Route 类型，不改核心代码。

2026-12-02 MCP & Skills 补充验收（提交 3918603）：新增 6 个 Vitest 文件、84 个用例，专项 84/84（209ms），完整回归 21 文件、435/435（491ms）。V8 总覆盖率 Statements 94.25%、Branches 90.09%、Functions 95.45%、Lines 94.16%（含 tests/helpers）；client、adapter、manager、project-server、loader、load-skill 四项均 100%。首次运行 83/84，project-server 注册 Mock 在测试阶段调用记录为空；改为模块初始化时保存注册快照后全过。仅 Mock 与临时文件系统测试，不证明真实 RPC 中断、子进程退出、权限安全或完整 Skill 审查。新增测试后未收到新的 typecheck 结果。

2026-12-02 学习者本地报告：Parallel 9/9（7086.48ms），Streaming 9/9（927.32ms），15 个 Vitest 文件 351/351（406ms），npm run typecheck 通过。Basic/Reducer 11 个已提交，运行结果未确认；旧 6 个基础测试注释保留。真实并行演示 1024.48ms（两个 1000ms 延迟），移除 Reducer 触发 INVALID_CONCURRENT_GRAPH_UPDATE；多模式实际输出 5 custom / 4 updates / 4 values，最终计数 4。远程源码提交 0968b11 已评审；收尾仅清理未消费的 Stream；上述数据是清理前 Playground 报告，随后已运行正式回归与覆盖率，但未确认 Streaming 重跑。

Day 7 Bonus 修复后 MCP Playground 10/10（17576.46ms），完整审查及退出边界未确认。

2026-12-01 加餐：学习者本地 MCP Playground 10/10（1666.26ms），Case 6 由 src 改为 . 后通过；预取消及关闭接口不证明执行中取消和子进程退出。真实 CLI 4/5 完成：自主 MCP 选择、第三方查询、MCP/本地工具协作、权限错误恢复（实际访问 / 而非项目根）；第 5 场景自动 load_skill、源码读取与 MCP 调用成功推进，第 4 轮估算输入 14390，LLM 60s 超时，最终 P0/P1/P2 报告未验证。CLI 已覆盖为 180s，待复测；Runtime 默认仍为 60s。该段为加餐当时的历史记录；Day 8 已重新运行正式回归与类型检查，随后补充测试及更新覆盖率。

2026-12-01：学习者本地 Playground 97/97（7 + 17 + 16 + 26 + 31）；真实 CLI 主要五场景通过，部分日志由 /history 重建，取消后恢复依据学习者报告。权限错误自主恢复、截断感知、跨文件搜索阅读；真实 ContextManager 日志 removedTurns=2，输入估算相邻迭代 25642 → 7186（不同输入，不是精确裁剪量）。学习者本地报告：15 个测试文件、351/351 通过（新增 67，其中 search-code 48、ripgrep 19），386ms；覆盖率运行 444ms，同样 351/351；Statements 93.27%、Branches 89.05%、Functions 94.52%、Lines 93.15%，含 helper；npm run typecheck 通过（src 范围）。 search-code 四项均 100%；ripgrep 98.14/96.55/100/98.14（未覆盖第 61 行）。

2026-11-30：13 个测试文件、284/284 通过（新增 58），323ms；npx tsc --noEmit 通过（src 范围）。Playground 34/34（sleep 8、timeout 13、retry 13），退避实测 20/41/51/51ms；正式 Fake Timers 验证精确退避。旧测试 9 个失败均为 Signal 实参变化，适配后全过。覆盖率 Statements 91.64%、Branches 86.62%、Functions 93.33%、Lines 91.47%，含 helper；reliability 100/95.45/100/100，agent 97.14/92.3/100/97.01，session 96.77/100/85.71/96.77，llm 12/0/25/12；context-manager、token-estimator 四项 100%。

真实 DeepSeek CLI：时间查询 2 轮/1 工具（348、533）；分析 src/core 第 3 轮请求阶段取消（此前目录 + 5 文件，611、819、7804）；/history 仅保留首次成功对话；取消后时间查询 2 轮/1 工具（592、726）；空闲退出正常。removedTurns 均 0，当日真实裁剪未触发（Day 7 已触发）。Mock 验证重试、超时、退避取消、工具中取消及不重放已执行工具。未单独实测 Ctrl+D、真实超时及真实重试；客户端取消不代表远端停止推理/计费。

## 未确认事项与技术债

- 加餐 Review 已修复：Git 文件统一为 `SKILL.md`；发现与加载统一 trimStart，删除调试日志并增加带路径的元数据错误提示。Skill Loader 单元测试已通过；完整 Skill 审查 Day 10 复测失败（当前轮超限），待 Context Engineering 优化后再验收。
- CLI 已扩大 try/finally，覆盖 MCP 与 Skill 初始化；Adapter 未透传请求取消，Manager 无注册回滚、重复初始化及关闭失败处理；第三方工具全量暴露（可能写入），不继承 SafePath；增加工具白名单、固定可信依赖版本。分页、名称约束、输出预算待补。
- 上述修复已提交；Day 8 已补充正式回归与专项单元测试。具体问题及建议见 [Day 7 Bonus](learning/day07-bonus.md)。

- 本地未提交状态不可见；收尾后需 git pull 与 git status --short 确认。
- Token 估算存在误差；32K 是本地预算非模型规格，输出预留尚未绑定 API 参数；当前任务超限直接失败，无压缩或工具结果摘要。
- 完整历史持续增长；无持久化、并发会话控制或完整 tool_call_id 协议验证。
- LLMClient 覆盖低（12/0/25/12）；agent-support 第 112、215 行，graph-agent 第 187、323、350、364、422 行，session 第 96 行、reliability 第 144 行尚有未覆盖项（12-04 报告行号）；typecheck 不含 tests，覆盖率含 helper。agent.ts / graph-agent.ts 存在无用 import、已完成 TODO 等清理项；不影响本次已报告运行结果。
- 无整体 Deadline、Jitter、Retry-After、429 额度细分及工具幂等性保障；普通/流式聊天未接入自研可靠性，无流式工具调用。取消检查点较分散；非协作任务可能继续运行，失败不提交历史不等于外部工具副作用回滚。
- 文件访问不是生产沙箱，存在竞态及敏感信息识别不足；模型可能误判权限或依赖，工具描述仍可优化。避免日志泄露敏感参数及文件内容。

## 下一任务：Day 13 — Subgraph & Subagent

先 git pull，复跑五个 Day 12 Playground 测试脚本（15/30/33/23/24，目标 125 项），npx tsc --noEmit、npx vitest run、git status --short；记录收尾后实际结果。Day 13 从独立子图、父子 State 边界、子 Agent 独立上下文与任务委派开始，保持一次一个 Task、学习者编写核心代码。结合真实 Review 超预算探索独立上下文；Checkpoint 不解决 Token 超限。正式 Runtime 默认 legacy，持久化/HITL 尚未接入。审批绑定、并发互斥、宕机恢复、外部幂等性、会话版本 CAS、审批协议迁移待后续。
