# Day 8：LangGraph Fundamentals

日期：2026-12-02

## 目标与范围

理解声明式状态图、字段更新策略、并行调度与流式事件。使用独立文本处理 Playground，不调用真实 LLM，不重构第一周的 AgentRuntime。

## 实现与复盘

### Task 1：StateGraph

`src/playground/langgraph-basic.ts`：StateSchema + Zod，使用 addNode、addEdge、START、END、compile、invoke 串联 normalize → analyze → summarize。节点返回局部更新，未更新字段保留。normalized 使用 undefined 判断而非真假判断，允许空字符串；summarize 检查上游统计结果。

### Task 2：Reducer

logs 使用 ReducedValue、空数组默认值和不可变数组拼接；executedNodes 使用默认 0 与数字累加。节点返回增量 1，而非当前计数加 1。后者经过累加 Reducer 会产生 0 → 1 → 3 → 7；随意返回 ...state 也会导致重复累加。普通字段在串行节点间默认覆盖。

### Task 3：Parallel Execution

`langgraph-parallel.ts` 将 analyze 拆成 countCharacters/countWords，normalize 分发，数组形式 addEdge 等待两者完成，再执行 summarize。两个节点各 sleep(1000)，实际演示约 1024.48ms；对比的是理论串行延迟 2000ms，并非实测串行基准。这里是异步并发而非多线程计算。

Superstep 包含计划、执行和更新阶段；并行节点读取同阶段状态，Reducer 合并更新。将 executedNodes 临时改为普通字段后，两个节点均结束但 _applyWrites 阶段抛出 InvalidUpdateError（INVALID_CONCURRENT_GRAPH_UPDATE），LastValue 收到 [1,1]。恢复 Reducer 后测试通过。外部工具副作用不会因状态合并失败自动回滚。

数组拼接不满足交换律，不应把并行日志合并顺序当作实际完成顺序；依赖关系用 Edge 表达。

### Task 4：Graph Streaming

`langgraph-stream.ts` 复用并行图；updates 输出局部增量，values 输出状态快照，custom 通过 config.writer?.(event) 主动发出通知。ProgressEvent 包含 type/node/progress，可选 message；循环发送 0/25/50/75/100。多模式 stream 返回 [mode, chunk]。

单独实验：updates 的 countCharacters 在 1010.57ms 到达，values 的并行合并在另一次运行的 2012.44ms 到达。多模式运行共 13 个事件（5 custom、4 updates、4 values）；关键时间点：

| 时间(ms) | 事件 |
|---:|---|
| 10.65 | custom 0% |
| 511.41 | custom 25% |
| 1012.43 | countCharacters updates |
| 1012.78 | custom 50% |
| 1514.55 | custom 75% |
| 2015.43 | custom 100% |
| 2017.55 | countWords updates |
| 2017.80 | 并行 values，计数 3 |
| 2018.62 | 最终 values，计数 4 |

values 计数为 0 → 1 → 3 → 4。进度通知、节点产出、状态提交、最终任务成功是不同概念；不能用 progress === 100 判断任务成功。已发送 custom 事件不会因节点异常自动撤回，故障注入测试已验证。

### Task 5：验收

以下是学习者本地运行报告，不是 AI 在远程环境重新执行的结果。

| 项目 | 结果 |
|---|---|
| Basic 原 6 个用例 | 已注释，运行结果未确认 |
| Basic/Reducer 11 个用例 | 已提交，运行结果未确认 |
| Parallel Playground | 9/9，7086.48ms |
| Streaming Playground | 9/9，927.32ms |
| npm run typecheck | 通过 |
| npm test | 15 个文件，351/351，406ms |
| Coverage | 当日未重跑 |

Parallel 验证业务结果、计数、日志、汇聚顺序、空输入、初始值、并发 invoke 隔离、冲突及状态可见性。Streaming 验证三模式、进度序列、节点增量、values 计数、事件顺序、自定义事件与 State 隔离、invoke 一致性、重复执行隔离及异常传播。

## 收尾与边界

学习者源码提交 0968b11；远程三个 Playground 已静态评审，无阻塞性问题。经授权仅清除 Streaming 中未消费的旧 Stream 及注释消费循环；保留教学结构、TODO 注释、重复定义及现有测试，不做额外重构。收尾修改后尚未重跑测试。

可选优化：补齐 Basic 边界测试、缩短 Parallel 模拟延迟、Streaming Case 7 避免依赖并行日志顺序。现有图未接入 CLI，无动态路由、真实模型节点、Checkpoint 或 HITL；字符统计为 JavaScript string.length（UTF-16 code units），非 grapheme 计数。

## 下一课

Day 9：Conditional Routing。先用无 LLM 的小图学习条件边、动态分支、循环及终止控制，再在 Day 10 学习 Graph-based Agent。保持一次一个 Task 的教学节奏。

## 当日补充：MCP & Skills 正式单元测试

2026-12-02 MCP & Skills 补充验收（提交 3918603）：新增 6 个 Vitest 文件、84 个用例，专项 84/84（209ms），完整回归 21 文件、435/435（491ms）。V8 总覆盖率 Statements 94.25%、Branches 90.09%、Functions 95.45%、Lines 94.16%（含 tests/helpers）；client、adapter、manager、project-server、loader、load-skill 四项均 100%。首次运行 83/84，project-server 注册 Mock 在测试阶段调用记录为空；改为模块初始化时保存注册快照后全过。仅 Mock 与临时文件系统测试，不证明真实 RPC 中断、子进程退出、权限安全或完整 Skill 审查。新增测试后未收到新的 typecheck 结果。

后续优先补充 LLMClient 的 SDK Mock、响应校验、流式结束和异常传播测试；不为覆盖率数字继续添加重复用例。Day 9 路线不变。
