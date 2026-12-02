# 当前学习状态（交接快照）

更新日期：2026-12-02。Day 1–8 学习完成；Day 8 独立 LangGraph Playground 已实现，Parallel/Streaming 验收通过，Basic/Reducer 运行结果待确认；下一课 Day 9。Day 7 Bonus 完整 Skill 审查仍待复测。

## 最新架构与接口

- `LLMClient`：`complete({messages, tools?, toolChoice?, signal?, maxRetries?})` 返回完整 assistant message；`chat()`、`streamChat()` 用于纯文本。OpenAI SDK 接入 DeepSeek；尚无输出长度控制。
- `ChatSession(llm, systemPrompt, agent, contextManager?)`：内存完整历史；send/streamSend 通过私有 prepareMessages 准备模型输入，sendWithTools(content, options?) 委托 AgentRuntime，透传 AgentOptions；成功且未取消后提交完整历史。流式提前退出或异常不提交。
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

## 最新验证

2026-12-02 MCP & Skills 补充验收（提交 3918603）：新增 6 个 Vitest 文件、84 个用例，专项 84/84（209ms），完整回归 21 文件、435/435（491ms）。V8 总覆盖率 Statements 94.25%、Branches 90.09%、Functions 95.45%、Lines 94.16%（含 tests/helpers）；client、adapter、manager、project-server、loader、load-skill 四项均 100%。首次运行 83/84，project-server 注册 Mock 在测试阶段调用记录为空；改为模块初始化时保存注册快照后全过。仅 Mock 与临时文件系统测试，不证明真实 RPC 中断、子进程退出、权限安全或完整 Skill 审查。新增测试后未收到新的 typecheck 结果。

2026-12-02 学习者本地报告：Parallel 9/9（7086.48ms），Streaming 9/9（927.32ms），15 个 Vitest 文件 351/351（406ms），npm run typecheck 通过。Basic/Reducer 11 个已提交，运行结果未确认；旧 6 个基础测试注释保留。真实并行演示 1024.48ms（两个 1000ms 延迟），移除 Reducer 触发 INVALID_CONCURRENT_GRAPH_UPDATE；多模式实际输出 5 custom / 4 updates / 4 values，最终计数 4。远程源码提交 0968b11 已评审；收尾仅清理未消费的 Stream；上述数据是清理前 Playground 报告，随后已运行正式回归与覆盖率，但未确认 Streaming 重跑。

Day 7 Bonus 修复后 MCP Playground 10/10（17576.46ms），完整审查及退出边界未确认。

2026-12-01 加餐：学习者本地 MCP Playground 10/10（1666.26ms），Case 6 由 src 改为 . 后通过；预取消及关闭接口不证明执行中取消和子进程退出。真实 CLI 4/5 完成：自主 MCP 选择、第三方查询、MCP/本地工具协作、权限错误恢复（实际访问 / 而非项目根）；第 5 场景自动 load_skill、源码读取与 MCP 调用成功推进，第 4 轮估算输入 14390，LLM 60s 超时，最终 P0/P1/P2 报告未验证。CLI 已覆盖为 180s，待复测；Runtime 默认仍为 60s。该段为加餐当时的历史记录；Day 8 已重新运行正式回归与类型检查，随后补充测试及更新覆盖率。

2026-12-01：学习者本地 Playground 97/97（7 + 17 + 16 + 26 + 31）；真实 CLI 主要五场景通过，部分日志由 /history 重建，取消后恢复依据学习者报告。权限错误自主恢复、截断感知、跨文件搜索阅读；真实 ContextManager 日志 removedTurns=2，输入估算相邻迭代 25642 → 7186（不同输入，不是精确裁剪量）。学习者本地报告：15 个测试文件、351/351 通过（新增 67，其中 search-code 48、ripgrep 19），386ms；覆盖率运行 444ms，同样 351/351；Statements 93.27%、Branches 89.05%、Functions 94.52%、Lines 93.15%，含 helper；npm run typecheck 通过（src 范围）。 search-code 四项均 100%；ripgrep 98.14/96.55/100/98.14（未覆盖第 61 行）。

2026-11-30：13 个测试文件、284/284 通过（新增 58），323ms；npx tsc --noEmit 通过（src 范围）。Playground 34/34（sleep 8、timeout 13、retry 13），退避实测 20/41/51/51ms；正式 Fake Timers 验证精确退避。旧测试 9 个失败均为 Signal 实参变化，适配后全过。覆盖率 Statements 91.64%、Branches 86.62%、Functions 93.33%、Lines 91.47%，含 helper；reliability 100/95.45/100/100，agent 97.14/92.3/100/97.01，session 96.77/100/85.71/96.77，llm 12/0/25/12；context-manager、token-estimator 四项 100%。

真实 DeepSeek CLI：时间查询 2 轮/1 工具（348、533）；分析 src/core 第 3 轮请求阶段取消（此前目录 + 5 文件，611、819、7804）；/history 仅保留首次成功对话；取消后时间查询 2 轮/1 工具（592、726）；空闲退出正常。removedTurns 均 0，当日真实裁剪未触发（Day 7 已触发）。Mock 验证重试、超时、退避取消、工具中取消及不重放已执行工具。未单独实测 Ctrl+D、真实超时及真实重试；客户端取消不代表远端停止推理/计费。

## 未确认事项与技术债

- 加餐 Review 已修复：Git 文件统一为 `SKILL.md`；发现与加载统一 trimStart，删除调试日志并增加带路径的元数据错误提示。Skill Loader 单元测试已通过；完整 Skill 审查仍待复测。
- CLI 已扩大 try/finally，覆盖 MCP 与 Skill 初始化；Adapter 未透传请求取消，Manager 无注册回滚、重复初始化及关闭失败处理；第三方工具全量暴露（可能写入），不继承 SafePath；增加工具白名单、固定可信依赖版本。分页、名称约束、输出预算待补。
- 上述修复已提交；Day 8 已补充正式回归与专项单元测试。具体问题及建议见 [Day 7 Bonus](learning/day07-bonus.md)。

- 本地未提交状态不可见；收尾后需 git pull 与 git status --short 确认。
- Token 估算存在误差；32K 是本地预算非模型规格，输出预留尚未绑定 API 参数；当前任务超限直接失败，无压缩或工具结果摘要。
- 完整历史持续增长；无持久化、并发会话控制或完整 tool_call_id 协议验证。
- LLMClient 覆盖低；agent 第 64、98 行、session 第 96 行、reliability 第 144 行分支未完全覆盖（报告行号）；typecheck 不含 tests，覆盖率含 helper。agent.ts 有未使用的 SDK 内部 positiveInteger 导入。
- 无整体 Deadline、Jitter、Retry-After、429 额度细分及工具幂等性保障；普通/流式聊天未接入自研可靠性，无流式工具调用。取消检查点较分散；非协作任务可能继续运行，失败不提交历史不等于外部工具副作用回滚。
- 文件访问不是生产沙箱，存在竞态及敏感信息识别不足；模型可能误判权限或依赖，工具描述仍可优化。避免日志泄露敏感参数及文件内容。

## 下一任务：Day 9

先 git pull、git status --short 确认收尾提交；可补跑 Basic/Reducer 测试及清理后的 Streaming 测试。学习 Conditional Routing：先用无 LLM 的小图实现条件边、动态分支、循环与明确终止条件；一次推进一个 Task，由学习者实现核心逻辑。暂不重构三个 Playground，不替换现有 AgentRuntime。MCP 权限/取消与完整 Skill 审查仍为后续技术债。

新增技术债：搜索先缓冲后解析，宽泛查询可能提前超限；kill 不确认退出；原始字节计数、流式提前停止、分页、Playground 噪声、按行读取、日志分级、生产沙箱待优化。

教学约定见 ../AGENTS.md；Day 7 历史见 learning/day07.md；Day 8 见 learning/day08.md。
