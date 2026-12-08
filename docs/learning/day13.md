# Day 13：Subgraph、Subagent 与 Context Engineering（2026-12-08）

## 学习目标与结论

完成五组独立 Playground：共享 State 的 Subgraph、父子 State 隔离、Mock Subagent 与 Supervisor Delegation、并发与协作式取消、上下文隔离及结构化输出。核心实现由学习者编写；**没有改造正式 `GraphAgentRuntime` 或 `ChatSession`，没有接入真实多 Agent LLM 请求，也没有建立持久化的子任务运行时**。

**核心认识：** Subgraph 用于工作流组合；独立 State 与 Adapter 定义父子数据契约；Subagent 自有消息历史和执行循环；并发解决异步等待重叠，不等同于 CPU 并行；上下文隔离减少 Supervisor 所见数据，不必然降低系统累计 Token 成本。Checkpoint 不等于上下文压缩，`AbortSignal` 也不等于强制终止。

## Task 1：共享 State 的 Subgraph

`src/playground/langgraph-subgraph.ts`：父图与分析子图共享 `ReviewState`。子图 `countLines → detectTodos`；父图 `prepare → analyzeCodeGraph → generateReport`。直接将已编译子图注册为父图节点。父图先 `trim()`，示例为 6 行、2 个含 TODO 的行；同一行多个 TODO 只计一行，兼容 LF/CRLF，空字符串按 0 行处理。节点计数验证独立调用子图与经父图调用的执行轨迹；共享字段会进入父图 State，**不构成上下文隔离**。

## Task 2：独立 State 与 Adapter

`src/playground/langgraph-subgraph-isolation.ts`：`ParentState` 保留 `taskId/code/summary/report`，`ChildState` 独立存放 `source/lineCount/todoCount/rawToolResults/analysisMessages/summary`。父图通过异步 Adapter 映射 `code → source`，子图结束后只向父图返回 `{summary}`。`ReducedValue` 用于追加子图内部消息和工具数据。`rawToolResultChars` 初次错误地读取数组元素数（1），后改为累加各字符串长度。

学习者运行输出：`rawToolResultChars=10600`、`childStateChars=11374`、`parentUpdateChars=32`；五个节点各执行 1 次，父图最终键仅 `taskId/code/summary/report`。这些指标是字符/序列化长度，**不是 Token 或整个父图大小**。当前 `observations` 是模块级共享变量，仅适合串行实验，不可作为并发生产指标。

## Task 3：Mock Subagent 与 Supervisor Delegation

`src/playground/langgraph-subagent.ts`：子 Agent 使用独立 `messages` Reducer、`iterations` Reducer、`requestedTool/answer`；`initialize → callModel → executeTool → callModel → END`。Mock 模型先请求白名单 `count_todos`，收到工具结果后回答。`MAX_ITERATIONS=2` 为业务模型轮次预算，与 Graph 的 `recursionLimit` 兜底不同。完整正常路径为 5 条消息（system/user/assistant/tool/assistant）、2 次模型决策、一次工具结果（2 个 TODO）。此消息格式仅教学模拟：真实 Tool Calling 需结构化 `tool_calls` 和对应 `tool_call_id`，且 Mock 不代表真实 LLM 选择工具。

Supervisor 使用独立 State `task/code/report`，Adapter 显式传 `task/code`，仅返回 `report`。学习者日志：`childMessageCount=5`、`childIterations=2`、父图键仅 `task/code/report`。当前 main 中 Supervisor Adapter 的 `subagentGraph.invoke` **未显式传 `recursionLimit:10`**（子任务直接调用及并行 Playground 有设置）；后续整合应统一运行配置、预算、取消和任务身份。`langgraph-subagent.ts` 的演示代码已注释，导入不会自动运行 Supervisor 实验。尚未为超限分支建立独立自动化断言。

## Task 4：并发、失败隔离与取消

- `langgraph-parallel-subagents.ts`：同一个已编译 `subagentGraph` 使用独立输入并发调用，`Promise.allSettled` 按输入顺序返回成功/失败结果，只聚合答案、迭代数和消息数量，不返回子任务历史。学习者日志：`review-a` 成功 2 TODO、`review-b` 成功 1 TODO，均 2 次决策/5 条消息；空白任务 `review-c` 得到 `failed: Task cannot be empty`，其他任务结果保留。
- `langgraph-parallel-benchmark.ts`：每任务先等待约 200ms 再执行 Mock Agent。一次本地运行串行 425.56ms、并发 209.85ms，约 **2.03×**；这是两次异步等待重叠的单次示例，不能推导真实 LLM 性能。
- `langgraph-parallel-abort.ts`：`cancellableSleep` 使用 `throwIfAborted`、定时器清理、一次性监听和移除监听器；共享 Supervisor `AbortSignal`。学习者日志验证预取消 `AbortError`、正常完成、完成后取消不影响已完成任务，以及两个任务均在 200ms 取消后得到带任务 ID 的 `AbortError`。**尚未验证信号透传到 `subagentGraph.invoke` 内部及真实模型/工具调用**。

待工程化：并发上限、请求/工具预算、任务级指标与不可变结果、取消信号传播、失败分类、工具副作用/幂等与持久化隔离。`allSettled` 仅收集全部结果，不取消其他任务也不提供事务回滚。

## Task 5：上下文隔离与结构化输出

`langgraph-context-isolation.ts` 构造两类模拟模型消息：共享所有工具内容 vs Supervisor 仅保留摘要、三组子任务各自保留工具结果。学习者运行：共享 33,243 字符；隔离 Supervisor 197 字符（减少 **99.41%**）；三个 Subagent 分别 10,133/15,141/8,131 字符，合计 33,405；三个子任务加 Supervisor 为 **33,602** 字符。仅统计 `message.content.length`（UTF-16 code unit），不含角色/工具协议、重复多轮请求、模型输出或实际 Usage；**不能将此结果称为真实 Token 节省或总成本增长的测量**。源码仍有 `summaries[i]!` 的非空断言，后续可改为显式配对及校验。

`langgraph-subagent-report.ts`：使用 Zod 对 `Finding {file,line,severity,description}` 与 `SubagentReport {summary,findings,needsFollowUp}` 进行结构校验；按包含 TODO 的源码行生成 1-based 行号。学习者测试：2 个 TODO 位于第 2/4 行、空输入 0 个、第 1 行 TODO 定位到第 1 行，以及 `line=0` 被 Zod 拒绝。main 中非法行号测试已使用 `try/catch` 捕获预期 `ZodError`，避免预期异常导致脚本失败。Schema 校验保证结构约束，不能自动验证业务定位的正确性。

## 验证与范围

学习者提供了 Day 13 各阶段的本地成功日志；GitHub `main` 源码已逐一核对上述 8 个 Playground 文件：`langgraph-subgraph.ts`、`langgraph-subgraph-isolation.ts`、`langgraph-subagent.ts`、`langgraph-parallel-subagents.ts`、`langgraph-parallel-benchmark.ts`、`langgraph-parallel-abort.ts`、`langgraph-context-isolation.ts`、`langgraph-subagent-report.ts`。

**尚未在 Day 13 收尾中独立执行** `npm run typecheck`、`npm test` 或统一自动化 Playground 回归；当前聊天没有提供 Day 13 的这些运行结果，不应写成通过。还未检查用户本地未提交改动或完整 Git 状态。Day 12 收尾后的回归复测亦仍待确认。

## 下一课与待处理问题

Day 14：Integrated Practice。优先为上述 Playground 制作统一可复现的断言与失败退出码、运行严格 TypeScript 检查及正式 Vitest 回归，再评估向 `GraphAgentRuntime` 集成动态任务委派和结构化报告。不得在没有明确方案和测试的情况下替换 legacy 默认路径。真实多 Agent 集成至少需要：可信工具白名单、任务/资源预算、逐层取消、任务身份/并发限制、可恢复状态、副作用幂等、真实 Usage 与追踪。
