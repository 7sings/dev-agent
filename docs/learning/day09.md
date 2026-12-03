# Day 9：Conditional Routing、Graph Loop 与 Command

日期：2026-12-03

## 目标与完成情况

在 Day 8 的 State、Reducer、Superstep 和 Streaming 基础上学习动态路由、循环与终止控制，并实现无真实 LLM 的 Graph-based Agent 原型。沿用讲解、可视化、代码骨架/TODO、学习者实现、互动思考、Review 与测试的教学方式；通过增加知识深度和实践场景充实内容，而非减少引导。

## Task 1：Conditional Routing

文件：`src/playground/langgraph-routing.ts`。

- classifyIntent 使用大小写无关的关键词分类，review 优先于 search，默认 chat；Intent 类型由 Zod 推导。
- routeIntent 读取来源节点更新后的状态，检查 intent 存在，通过 PathMap 将业务语义映射至 codeReview/codeSearch/generalChat，均连接 END。
- 路由函数不是注册的业务 Node，不增加 executedNodes；每次正常执行两个节点。
- 实验证明来源节点的 Reducer 更新对路由可见；不代表同一 Superstep 的并行节点可见彼此的未提交更新。
- 静态边与条件边可叠加，不互相覆盖；故意双写 LastValue result 触发冲突。
- 初始日志/计数累加、缺失意图异常、重复及并发 invoke 隔离均通过。

## Task 2：Graph Loop

文件：`src/playground/langgraph-loop.ts`。

- executeTask 根据 succeedAt 模拟成功，返回 attempts: 1 增量；pending 表示任务仍在进行，finalizeFailure 设置 failed。
- routeNext 优先检查 success，再检查 attempts >= maxAttempts，最后决定 retry。
- 最后一次成功有效；最后一次失败不再调度下一次。业务预算与框架 Superstep recursionLimit 分层。
- 死循环实验 recursionLimit=5，实际执行 5 次 Node 后抛 GraphRecursionError；不将该计数泛化为所有 Graph 的节点数。
- values 快照 attempts 序列 [0,1,2,3,3]；验证默认预算、边界、状态隔离和低 recursionLimit。

## Task 3：Command

文件：`src/playground/langgraph-command.ts`。

- Command 同时表达 update 与 goto；ends 声明可能的目标，不主动调度；移除原条件边。
- Node 内 state 仍是输入视图，路由须使用 attemptNumber = state.attempts + 1；Conditional Edge 可读取来源节点更新后的值。
- 实现最初用 attemptNumber > maxAttempts，造成额外尝试；修复 >=，成功判断优先，正常初始状态下保持预算不变量。
- Case 8 首次失败：实际 command.goto 为 ['finalizeSuccess']，原断言预期字符串；改为 deepEqual 数组，业务代码不变，复测全过。本地实验确认规范化结果；未核对本地 SDK 实际源码，官方主分支不等于安装版本。
- Command 与静态边叠加、goto 多目标 Fan-out、Reducer、Streaming、并发隔离及 recursionLimit 均验证。
- 差分测试使用独立 Conditional Edges 参考 Graph，maxAttempts 1–5 × succeedAt 1–7 共 35 组完整最终 State 一致；不证明任意输入等价，且独立预期结果测试仍必要。

## Task 4：Mock Agent Loop

文件：`src/playground/langgraph-agent.ts`。

callModel → routeAgent → executeTools → callModel；最终答案/预算耗尽分别进入 finalizeSuccess/finalizeFailure → END。

- ModelResponse 使用 Zod 可辨识联合（tool_call / final_answer）；response 覆盖，observations/logs 数组拼接，iterations 数字累加，仅模型节点计数。
- Mock LLM 根据成功的 Observation 决策，search_code 的 content 作为 read_file 的 path，也用于生成最终答案；仅工具名匹配成功不足以证明一般真实任务已完成。
- simulateToolError 首轮产生不存在的 search_files；未知工具返回 isError=true 的 Observation，保留错误日志，模型按规则重新搜索。非法 response 则 throw。
- 成功优先；本实验最后一轮若仍请求工具，因无后续模型预算而不执行工具。第一周真实 AgentRuntime 最后一轮仍可能执行工具，Day 10 迁移时必须明确该差异，不能直接宣称等价。
- 正常 3 次模型/2 次工具；恢复 4 次模型/3 次工具（含 1 次错误），边界预算与失败路径均覆盖。Streaming 验证错误先提交，随后模型恢复决策。
- Mock 固定搜索 useState 和模拟内容，不理解任意输入；executeTools 不校验 args、不读取文件；单工具响应无 tool_call_id、真实消息协议、多工具并发、取消/超时/重试和持久化均未接入。

## 工程复盘

- 字面量类型拓宽：对象返回字段 status 被推导为 string；显式 Partial<State> 修复当前 Schema，通用场景应区分 State 和 Update 类型。
- Reducer 是更新语义而非数据类型；拼接空数组不会清空历史。讨论 append/clear/replace 操作型 Reducer，未实现。
- State 描述数据，Edge 决定控制流；保留旧 tool_call 不会在当前路径自动重复执行工具。恢复、重试和外部副作用仍需幂等保障。
- 迁移选择 B：保留 LLMClient、ToolRegistry、ChatSession、MCP、Skills、ContextManager、可靠性模块，逐步迁移编排层。Command 适合节点同时决定更新与跳转，独立条件边利于分离职责。
- 源码探索讨论 Command.goto 规范化与调度；尚无本地 SDK 源码核验记录，不把简化伪代码当实际实现。

## 验收与收尾

2026-12-03 学习者本地验收：Routing 12/12（40.58ms）、Loop 16/16（39.95ms）、Command 15/15（95.70ms）、Agent 30/30（31.96ms），共 73/73 Playground；Command 35 组差分输入全部匹配。正式 Vitest 21 文件 435/435（479ms）；npm run typecheck 通过（src 范围，包含 Playground，不含 tests）。覆盖率未重新运行，沿用 2026-12-02 历史报告。远程 main 四个 Playground 已静态评审，无阻塞性问题；保留教学注释、重复辅助函数、Command 未使用 Route 类型，不改核心代码。

| 实验 | 通过数 | 耗时 |
|---|---:|---:|
| Routing | 12/12 | 40.58ms |
| Loop | 16/16 | 39.95ms |
| Command | 15/15 | 95.70ms |
| Agent | 30/30 | 31.96ms |
| Vitest | 435/435 | 479ms |

正式测试与 Playground 分开统计。测试结果来自学习者本地日志/截图，不是远程重新运行。当前收尾只更新文档，无代码改动。本地未提交状态不可见。

## 下一课：Day 10

先读取 AGENTS.md、progress、roadmap 及真实 AgentRuntime/ChatSession/LLMClient/Registry 和测试。先确定接口与行为基线，再新增 GraphAgentRuntime，保留原实现和 CLI 默认路径。重点比较消息协议、迭代与工具预算、失败/取消传播、上下文裁剪及历史提交语义；使用 Mock 差分与独立预期测试。一次推进一个 Task，继续代码骨架与互动教学。不提前实现 Checkpoint/HITL。
