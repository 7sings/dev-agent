# Day 5 — Context Management

日期：2026-11-29

## Task 1：理解上下文与 Token

区分完整 History 与模型单次可见 Context。工具定义、消息协议字段、工具返回正文和模型输出都会影响容量；输入预算不是模型输出限制。Agent 在同一任务中会持续追加 assistant/tool 消息，因此必须在每轮请求前重新计算预算，而非只在用户输入时裁剪。

本阶段采用连续历史窗口：保留开头 system 与当前完整 user turn，淘汰最早完整历史轮次；保护部分超限则失败，不引入摘要、RAG 或当前工具链部分删除。

## Task 2：TokenEstimator

新增 src/core/token-estimator.ts，定义 estimateText、estimateMessage、estimateMessages、estimateTools 接口，注入 HeuristicTokenEstimator。for...of 遍历 Unicode 码点，ASCII 权重 0.25，其余 1，最终向上取整；消息完整 JSON 序列化后加固定 4 Tokens，消息成本逐条相加，工具数组整体序列化，空数组返回 0。单条消息包含 tool_calls、arguments、tool_call_id 等协议字段，不能只估算 content。

逐条消息估算允许按 turn 累加；工具定义在单次 Agent run 中固定，整体估算足够。真实 tokenizer 的成本未必严格可加；本策略不是准确 Token 计量。

文本 Playground 9/9 通过，另验证消息和工具成本及空数组；独立估算器可由 tokenizer 或 Mock 替换。

## Task 3：ContextManager

### 3.1 Message Grouping

新增 src/core/context-manager.ts。groupMessages 返回 systemMessages 与 turns（每个 MessageGroup 包含 messages）。开头 system 独立收集，每个 user 创建新 turn，assistant/tool 追加到当前轮。初版错误复用 currentTurn 对象，导致历史共享引用；修复为每个 user 新建对象，并用 undefined 表达尚未开始轮次，拒绝孤立 assistant/tool、中间 system 和不支持的角色。

12/12 Playground 通过：空输入、仅 system、多 system、无 system、普通多轮、完整与未完成工具链、非法顺序等。分组保持原始内容及顺序，不修改输入；分组对象独立，但消息对象共享引用，不承担完整 tool_call_id 协议校验。

### 3.2 Context Budget

ContextOptions 包含 contextWindow、reservedOutputTokens、可选 safetyMargin（默认 0）；内部 Required<ContextOptions> 规范化配置。Required 只改变静态类型；构造函数必须初始化属性，解决 TS2564，不使用确定赋值断言绕过检查。

校验各项为安全整数，window > 0，其余 >= 0；补充联合校验以保证 window - reserve - margin > 0，配置错误在构造时 Fail Fast。calculateBudget(tools) 返回 inputBudget、toolTokens、messageBudget；动态工具成本耗尽消息预算时抛错。

公式：inputBudget = contextWindow - reservedOutputTokens - safetyMargin；messageBudget = inputBudget - toolTokens。18/18 Playground 通过，包括零值、非法数字、联合配置与只剩一个 Token 的边界。

### 3.3 Sliding Window

prepare 计算预算和分组，先计入 system 与最后一轮，保护成本超限直接失败；从倒数第二轮逆序尝试，遇到无法容纳的轮次 break，禁止跳跃选择。成功加入才累加成本并更新 startIndex，最终按原顺序拼接 system + turns.slice(startIndex)。

初版四处错误：空 turns 抛异常、重复计算最后一轮、判断前累计超限成本、循环索引直接用于 slice 与 removedTurns。修复后 startIndex = Math.max(0, turns.length - 1)，空数组也自然返回 0；循环索引是探索状态，startIndex 是已确认窗口边界。

循环不变量：已选轮次连续，usedTokens 等于保留消息成本且不超预算，system 与当前任务始终保留。成本非负且可加，因此逆序贪心获得最长连续历史后缀。最坏时间 O(n + L)，n 为消息数、L 为序列化文本总长度（含工具）；额外引用空间 O(n)，另有临时序列化字符串开销。

ContextResult：messages 为本次模型输入；messageTokens、toolTokens 为估算成本，estimatedInputTokens = 二者之和；removedTurns 是本次排除的完整历史轮数（非永久删除）。允许恰好等于预算，空输入和仅 system。

17/17 Sliding Window Playground 通过，ContextManager 累计 47/47。固定成本测试覆盖连续窗口、完整多工具链、统计一致性、输入不可变性、保护部分超限及工具预算。

## Task 4：核心模块集成

选择方案 B：ChatSession 的 send/streamSend 在会话层裁剪；sendWithTools 直接委托 AgentRuntime，每轮模型请求前裁剪；LLMClient 仍负责通信。不在会话层重复裁剪 Agent 历史，也不让底层通信承担上层策略。优点为职责清晰、改造小，缺点为多个入口可能漏接或配置不一致。

AgentRuntime 新增可选 contextManager，在每次 complete 前调用 prepare(tempMessages, tools)，仅使用返回 messages 作为请求输入；assistant/tool 继续追加至完整 tempMessages，最终返回完整历史。日志仅在启用时且在模型请求前输出。删除仅捕获再原样抛出的冗余 try/catch；同步 prepare 异常在 async run 中变成 rejected Promise，经 await 向上传播。

ChatSession 新增可选 contextManager，抽取 prepareMessages 私有方法，内部返回裁剪结果或原始消息；send/streamSend 使用请求视图，成功后用完整临时历史提交。AsyncGenerator 在首次 next 时执行预算检查，流式提前结束或异常不提交。sendWithTools 不变。两个模块的未启用路径保持兼容。

CLI 作为 Composition Root 创建共享 HeuristicTokenEstimator 与 ContextManager，参数为 32768、4096、2048；输入估算预算 26624，Agent 还需扣除工具成本。共享对象不维护跨请求的可变会话状态。此配置为教学本地预算，不是 DeepSeek 官方上下文长度。

## Task 5：测试与真实模型验证

新增 tests/core/token-estimator.test.ts、context-manager.test.ts、context-integration.test.ts；测试提交 0859c4a（仅三个新增文件），核心源码提交 e67c9fc。Mock 模型和工具均设意外调用兜底，固定每条消息及 Schema 成本精确触发裁剪边界。关键集成场景：预算 60，第一次输入 50，工具执行后未裁剪成本 70，移除一个历史轮次后回到 50，最终完整历史仍保留。还覆盖首轮/中途超限、普通/流式裁剪、流式提前退出与异常、无管理器兼容性、避免重复裁剪、会话失败不提交。

学习者本地报告：11 个文件、226/226 测试全部通过，318ms；比 Day 4 增加 83 个用例。npm run typecheck 通过（仅 src）。

| 模块 | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| All files | 89.06% | 83.47% | 89.74% | 88.88% |
| agent.ts | 97.61% | 90% | 100% | 97.56% |
| context-manager.ts | 100% | 100% | 100% | 100% |
| token-estimator.ts | 100% | 100% | 100% | 100% |
| session.ts | 96.55% | 100% | 85.71% | 96.55% |
| llm.ts | 12% | 0% | 25% | 12% |

整体覆盖率含 tests/helpers/workspace.ts；与 Day 4 相比代码范围变化，覆盖率不能作为正确性或安全性证明。

| 真实 DeepSeek CLI 场景 | 模型轮数 | 工具次数 | 各轮估算输入 Tokens |
|---|---:|---:|---|
| 自我介绍 | 1 | 0 | 353 |
| 北京时间 | 2 | 1 | 774、908 |
| 分析 src/core | 3 | 6 | 989、1200、7067 |

源码分析先列目录再读取五个核心模块。六次请求均成功，removedTurns 均 0；估算值不是真实 API Usage。真实运行全部走 AgentRuntime；普通与流式链路以及实际历史裁剪由 Mock 集成验证。模型架构说明中“持久化”实为内存保存，LLMClient 知晓工具协议但不执行工具，应以源码为准。

## 核心复盘与边界

History 不等于 Context；预算由程序决定，模型只看到当次选中的连续历史。通过依赖注入、组合根与可加成本模型实现低耦合；通过循环不变量、快照、故障注入验证行为而非只追求覆盖率。

剩余问题：估算误差与输出长度未强制限制、当前长任务无法压缩、完整内存历史持续增长、工具协议未完整校验、并发及外部副作用未解决；LLMClient 覆盖率偏低，测试类型检查和覆盖率范围待完善。真实历史裁剪尚未触发。下一日 Reliability：超时、取消、重试及可靠性边界，不提前实现。
