# 当前学习状态（交接快照）

更新日期：2026-11-29。Day 1–5 已完成开发与验收；下一阶段 Day 6。Day 5 核心源码提交 e67c9fc，专项测试提交 0859c4a，远程源码及测试差异已核对；验证数据来自学习者本地报告。

## 最新架构与接口

- `LLMClient`：`complete({messages, tools?, toolChoice?})` 返回完整 assistant message；`chat()`、`streamChat()` 用于纯文本。OpenAI SDK 接入 DeepSeek；尚无输出长度控制。
- `ChatSession(llm, systemPrompt, agent, contextManager?)`：内存完整历史；send/streamSend 通过私有 prepareMessages 准备模型输入，sendWithTools 委托 AgentRuntime；成功后提交完整历史。流式提前退出或异常不提交。
- `AgentRuntime(llm, registry, contextManager?)`：run 返回 content、完整 messages、iterations、toolCalls；maxIterations 默认 10，安全正整数。每次 complete 前 prepare(tempMessages, tools)，仅裁剪请求视图，不覆盖工作历史；异常直接传播。最后一轮仍可执行工具。
- `TokenEstimator` 接口：estimateText、estimateMessage、estimateMessages、estimateTools。HeuristicTokenEstimator：ASCII 0.25、其余 Unicode 码点 1，向上取整；消息完整 JSON + 4 开销，工具数组整体 JSON，空数组 0。成本可加。
- `groupMessages()`：开头连续 system；每个 user 开新 turn，assistant/tool 归入当前轮；拒绝孤立 assistant/tool、中间 system 与不支持角色。仅分组，不完整验证工具调用协议。
- `ContextManager(estimator, options)`：contextWindow 安全正整数；reservedOutputTokens 与 safetyMargin 安全非负整数，margin 默认 0，固定输入预算必须为正。calculateBudget(tools) 扣除输出预留、安全余量及工具成本；messageBudget 必须为正。
- `prepare(messages, tools?)`：保护 system 和最后一轮（包含当前工具链），超限抛错；逆序贪心保留最长连续历史后缀，返回 messages、estimatedInputTokens、messageTokens、toolTokens、removedTurns。不修改输入数组或消息对象；不做深拷贝。估算输入 = 消息 + 工具成本。
- CLI（src/index.ts）共享 ContextManager，配置 32768 / 4096 / 2048；实际 CLI 默认调用 sendWithTools。Context 日志记录估算输入与本轮排除历史轮次数，不累计为永久删除。
- ToolRegistry：注册、查找、Schema 收集与分发；名称必须与 Schema 一致。defineTool 使用 Zod 4 生成 input JSON Schema，异步包装 parse，业务参数为 z.output；三个工具 strictObject + 非空白正则。
- executeToolCall：成功/失败包装为 JSON {success:true,data} / {success:false,error}，保留 tool_call_id；工具错误反馈模型。
- 文件工具：get_current_time、list_directory、read_file；SafePath 逻辑与真实路径限制 src；普通文件、扩展名、敏感文件名及 64 KiB 限制。仅可信本地工作区。

## 最新验证

2026-11-29：11 个测试文件、226/226 通过（新增 83），318ms；npm run typecheck 通过（src 范围）。覆盖率 Statements 89.06%、Branches 83.47%、Functions 89.74%、Lines 88.88%，含测试 helper。context-manager、token-estimator 四项均 100%；agent 97.61/90/100/97.56；session 96.55/100/85.71/96.55；llm 12/0/25/12。Playground：Token 文本 9/9、ContextManager 47/47。

真实 DeepSeek CLI：自我介绍 1 轮/0 工具，时间 2 轮/1 工具，分析 src/core 3 轮/6 工具（目录 + 5 文件）。估算输入 353、774、908、989、1200、7067；removedTurns 均 0。真实裁剪未触发，Mock 集成已验证每轮裁剪、完整历史、超限阻止请求及流式状态一致性。Day 4 已验证根目录 .env 拒绝，真实自主纠错尚未单独验证。

## 未确认事项与技术债

- 本地未提交状态不可见；收尾后需 git pull --ff-only 与 git status --short 确认。
- Token 估算存在误差；32K 是本地预算非模型规格，输出预留尚未绑定 API 参数；当前任务超限直接失败，无压缩或工具结果摘要。
- 完整历史持续增长；无持久化、并发会话控制或完整 tool_call_id 协议验证。
- LLMClient 覆盖低；agent 第 41 行、session 第 95 行未覆盖（报告行号）；typecheck 不含 tests，覆盖率含 helper。
- 无显式请求/工具超时、取消、重试策略；无流式工具调用。失败不提交历史不等于外部工具副作用回滚。
- 文件访问不是生产沙箱，存在竞态及敏感信息识别不足；模型可能误判权限或依赖，工具描述仍可优化。避免日志泄露敏感参数及文件内容。

## 下一任务：Day 6

Reliability：先阅读 AGENTS.md、本交接、roadmap、最新 llm/agent/session/registry 及相关测试；区分模型请求与工具执行的超时、AbortSignal 取消、可重试错误与副作用风险，明确 SDK 默认行为后再确定最小实现。重点保持上下文预算及成功后提交语义，并用 Mock 验证可靠性边界。具体 Task 按教学节奏逐步确定，不提前实现。

教学约定见 ../AGENTS.md；Day 5 历史见 learning/day05.md。
