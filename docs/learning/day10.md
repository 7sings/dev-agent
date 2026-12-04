# Day 10 — Graph-based Agent

日期：2026-12-04

## 目标与设计选择

将真实 Agent 的编排从 for Loop 迁移到 LangGraph，保留旧 Runtime 与默认 CLI 入口。先验证行为一致，再抽取公共可靠性能力。区别于 Day 9 Mock Agent，最后一个模型轮次若请求工具，仍执行整个工具批次，再抛出预算耗尽异常，以保持 legacy 语义。

## 实现过程

1. AgentRunner：在 agent.ts 定义统一 run(messages, options?) -> Promise<AgentResult>；ChatSession 依赖接口而非具体类，成功且未取消才提交历史。
2. GraphAgentRuntime：StateSchema + ReducedValue；messages 追加，iterations/toolCalls 累加，response/content 覆盖，maxIterations 默认 10。z.custom 只提供类型约束，不完整验证消息协议。Runtime Context 存放本次工具 Schema、超时、重试配置；signal 从 NodeConfig 传递。构造时 compile 一次，invoke 数据独立。
3. callModel：每轮 prepare 完整工作历史得到模型输入视图；成功才返回 assistantMessage、response、iterations: 1。模型请求失败不提交节点增量。
4. executeTools：按顺序执行本轮 tool_calls，保留 tool_call_id，返回整个批次的消息与数量增量；普通错误反馈模型，外部取消终止批次。已执行的外部操作不会因节点失败而自动回滚。
5. 条件路由：callModel -> executeTools / finalizeSuccess；executeTools -> callModel / finalizeFailure。空答案拒绝；最后一轮有工具仍执行。recursionLimit = 2 * maxIterations + 5（工程余量，安全整数校验），框架步数与业务预算分离。
6. agent-support.ts：resolveAgentOptions、completeWithReliability、executeToolCall；两种 Runtime 共用配置校验、retry(withTimeout)、SDK maxRetries=0、工具单次超时及结构化错误。重试不增加决策轮次，不自动重试工具；内部/外部 Signal 区分局部超时与任务取消。
7. CLI：AGENT_RUNTIME=legacy（默认）或 graph；非法值拒绝。共享 ContextManager、Registry、MCP、Skills 与会话，CLI LLM 超时仍为 180s。

## 本地验收（学习者报告）

| 测试 | 通过 | 耗时 |
|---|---:|---:|
| 早期单节点实验（已被完整 Loop 替代） | 13/13 | 23.70ms |
| Graph Agent Loop（最终版） | 33/33 | 78.83ms |
| LLM Reliability（两个 Runtime 各 15） | 30/30 | 8278.82ms |
| Tool Reliability & Differential | 18/18 | 361.85ms |
| 原有正式 Vitest（21 文件） | 435/435 | 514ms |

当前版本 81 个 Playground 用例与 435 个正式用例合计 516 次通过，分次运行，不包含早期 13 个。差分比较结果、请求快照、工具执行顺序、错误类型与文案；另断言业务预期。模型/工具取消均验证原始 reason 对象身份及底层感知（各两个 Runtime）。最终正式回归及覆盖率见下方收尾记录；Day 10 最终 typecheck 输出仍未收到。

## 真实 CLI（AGENT_RUNTIME=graph）

- 普通对话：1 次模型，无工具。
- 目录查询：2 次模型、1 次 list_directory。
- 取消机制分析：4 次模型；搜索、读取多个真实文件，最终估算输入 26184，得到综合报告。
- MCP：project-info dependencies 成功，历史裁剪 removed turns=3；filesystem 已建立连接。
- Skill：load_skill frontend-review 成功，读取目标及依赖源码后重复搜索，第 6 轮 ContextManager 拦截请求，未得到完整 Review。
- 后续任务：Review 失败后可继续发起任务；第 3 轮主动取消，CLI 输出 Task cancelled。未单独验证退出与 MCP 子进程实际关闭。

### Review 超限复盘

CLI 本地预算 32768 - 4096 - 2048 = 26624（含工具 Schema），不是模型真实上下文规格。Review 各轮估算输入 5421 -> 6081 -> 10269 -> 20042 -> 26105；第 5 轮已裁剪 4 个历史轮次，剩余估算空间 519。随后又发起四次 core 搜索，第 6 轮报 Model context is not enough，未发出该轮模型请求。ContextManager 保护 system 与完整当前轮，即使删除历史也无法容纳不断增长的工具链；不是已观察到的模型 API 超限或 Graph 独有回归。失败不等于工具副作用回滚。

改进候选：Skill 约束探索范围与停止条件（软约束）、按行读取、工具结果预算及去重、当前轮安全压缩（保持工具协议和证据）、独立 Subagent 上下文。Day 13 与第三周 Context Engineering 结合实际问题；Checkpoint 不自动压缩上下文。尚未实现这些改进。

## 收尾与测试策略

已对远程 main 的 Runtime、公共模块、CLI、Session 与现有测试进行静态核对。新增 tests/core/graph-agent.test.ts，16 个正式 Vitest 用例：接口/消息、差分与工具顺序、预算边界、并发隔离、重试不重放工具、局部超时、取消原因及历史提交、当前轮超限和恢复。使用真实 Graph 与 Mock LLM/工具、固定成本估算器，Fake Timers 验证部分可靠性行为；不请求真实网络。新增测试首次 450/451：差分测试在执行结束后复制 Mock 参数，而 legacy 使用同一可变消息数组。修复提交 d1083d6 在调用时深拷贝请求并断言消息长度 [2,5,7]，不降低比较标准。复测 22 文件 451/451（710ms），Graph 专项 16/16（51ms），当前版本正式及 Playground 合计 532 次通过（分次运行）。

### 最终覆盖率（2026-12-04）

| 模块 | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| All files | 94.06% | 89.28% | 96.07% | 93.97% |
| agent.ts | 100% | 100% | 100% | 100% |
| agent-support.ts | 95.45% | 90.32% | 100% | 95.23% |
| graph-agent.ts | 92.06% | 82.75% | 100% | 92.06% |
| llm.ts | 12% | 0% | 25% | 12% |

报告包含 tests/helpers；覆盖率运行的测试计数及耗时未在截图展示。agent-support 未覆盖行 112、215；graph-agent 未覆盖行 187、323、350、364、422。不为覆盖率强行访问私有节点，后续优先补 SDK 边界测试及真实业务风险。原有测试保留。源码仍有已完成 TODO、无用 import、重复默认值等非阻塞清理项；未修改业务实现。

下一步：git pull；正式测试与覆盖率已记录，补确认 npm run typecheck。Day 11 Persistence & Checkpoint，继续保留 legacy，并讨论持久化状态、thread、恢复与副作用重放边界。
