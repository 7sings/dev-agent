# Day 6 — Reliability Engineering

日期：2026-11-30

## Task 1：Timeout 与 Cancellation 原理

Promise.race 只决定外层 Promise 的结果，不能自动停止未获胜的异步工作。AbortController 是一次性的；abort 同步通知监听器，signal.aborted 与 reason 保持状态，迟到的监听器不会补收到事件。协作式取消需要入口检查、底层 Signal 支持及异步边界检查；正常完成和异常均需清理监听器与定时器。

## Task 2：可靠性基础模块

新增 src/utils/reliability.ts。abortableSleep 使用 timer 与 abort listener，预取消直接 reject reason，成功/取消均 cleanup。Playground 8/8。

withTimeout(task, {timeoutMs, signal?}) 中 options.signal 是外部任务取消信号；内部新建 Controller，通过 task(internalSignal) 注入。外部取消向内部传播，局部超时不反向取消外部；内部 abortPromise 与 taskPromise 竞争，保证非协作任务也可结束等待。Promise.resolve().then 延迟启动任务，使 race 先建立观察，并检查启动前取消；return await 保证 finally 在结果确定后清理。TimeoutError 保留 timeoutMs。超时参数为 1 到 2147483647 的安全整数。Playground 13/13，含同步抛错、非协作任务、预取消及监听器清理。

## Task 3：Retry

retry(task, options) 的 maxRetries 不含首次执行，允许 0；shouldRetry(error) 注入策略。尝试前、成功后和 catch 优先检查外部取消；耗尽时传播最后一次原始异常。退避 Math.min(maxDelayMs, initialDelayMs * 2 ** attempt)，通过 abortableSleep 取消等待。retry 自身不强制中止非协作任务，结合 withTimeout 使用。

修复重试次数 off-by-one、错误对象重新包装、0 次重试与定时器上界校验。Playground 13/13，实测退避 20、41、51、51ms（理论 20、40、50、50）。累计 34/34。正式测试用 Fake Timers 验证精确退避，而非依赖真实调度精度。

## Task 4：核心模块集成

LLMClient.complete 增加 signal、maxRetries 可选参数，传至 SDK create 的第二个参数，完整 assistant message 保留。AgentRuntime 负责策略，模型请求使用 retry(() => withTimeout(task))，每次独立内部 Signal，SDK maxRetries=0 避免嵌套重试。默认单次模型 60s、重试 2 次、工具 10s、退避 500ms 至 5000ms、迭代 10。可重试错误为 TimeoutError、APIConnectionError、HTTP 408/429/5xx；未知或其他 HTTP 错误不重试。每轮 prepare 一次，失败请求不提交消息、不重放先前工具。

关键踩坑：忽略 withTimeout 回调的内部 Signal 会让局部超时无法通知 SDK；误将 toolTimeoutMs 传给模型、忘记调用 isPositiveInteger、遗漏 HTTP 500 或 undefined 状态、把每轮取消检查放在循环外。修正后外部 Signal 统一传给 retry/withTimeout，内部 Signal 传给实际任务。

Tool、ToolDefinition、ToolRegistry、defineTool 增加可选 Signal，保留 Zod 输入校验。read_file 向 readFile 传递 Signal，在路径解析、stat、读取后检查；list_directory 在异步边界检查。catch 优先传播 signal.reason，避免普通错误包装吞掉取消原因。read_file 的路径解析和 stat 拒绝仍在内部 catch 之外；外层 withTimeout 负责 Agent 路径的取消。get_current_time 不增加额外检查。resolveSafePath 内部不改造。

executeToolCall 使用 withTimeout，不自动重试工具；普通失败或局部超时返回结构化失败消息，外部取消直接 reject，保留 tool_call_id 协议。模型仍可能主动再次调用工具；超时不证明副作用未发生。取消检查点较分散，讨论了 abortableStep 与 Middleware，但当日不引入新抽象。

ChatSession.sendWithTools 透传 AgentOptions，入口和提交历史前检查取消。CLI 每次任务新建 currentController，finally 清除引用；shutdownController 管理 question 等待和退出。监听器在循环前注册；执行中 Ctrl+C 取消任务，空闲 Ctrl+C 退出；close 通知两个 Controller。普通 send/streamSend 不纳入自研可靠性改造。

## Task 5：测试与真实 CLI 验收

源码提交 ded2072。首次 npx tsc --noEmit 通过，旧测试 217/226（313ms）；9 个失败全部为新增 Signal 实参导致精确调用断言不匹配。适配四个测试文件：defineTool/registry 无 Signal 时显式匹配 undefined；Agent/session 使用 expect.any(AbortSignal)，不放宽原业务参数和调用次数断言。

测试提交 f17c546：新增 tests/utils/reliability.test.ts 与 tests/core/reliability-integration.test.ts，另修改上述四个文件；仅测试目录。Fake Timers 验证精确时间、超时、退避、清理、取消优先级；Mock 验证 HTTP 分类、独立内部 Signal、局部超时继续、全局取消停止、工具不重放、历史保留。学习者本地最终 13 个文件、284/284 通过（新增 58），323ms；npx tsc --noEmit 通过（src 范围）。

| 模块 | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| All files | 91.64% | 86.62% | 93.33% | 91.47% |
| reliability.ts | 100% | 95.45% | 100% | 100% |
| agent.ts | 97.14% | 92.3% | 100% | 97.01% |
| session.ts | 96.77% | 100% | 85.71% | 96.77% |
| llm.ts | 12% | 0% | 25% | 12% |
| context-manager.ts | 100% | 100% | 100% | 100% |
| token-estimator.ts | 100% | 100% | 100% | 100% |

覆盖率含测试 helper；不能证明所有行为正确。真实 DeepSeek CLI 日志（北京时间约 18:19）：

| 场景 | 模型轮次 | 工具调用 | 估算输入 Tokens |
|---|---|---|---|
| 时间查询 | 2 | 1 | 348、533 |
| 分析 src/core | 第 3 轮取消 | 6（目录 + 5 文件） | 611、819、7804 |
| 取消后时间查询 | 2 | 1 | 592、726 |

取消输出 Task cancelled，CLI 继续；/history 仅包含首次成功对话，第二次成功查询正常，空闲退出输出再见及输入流关闭，无异常堆栈。所有 removedTurns=0。5 个主要 CLI 验收场景通过。实际网络超时、真实重试、工具执行中取消、Ctrl+D 未单独实测；客户端结束等待不代表远端立即停止推理或计费。

## 复盘与下一步

局部失败可以反馈模型恢复，全局取消必须向上传播。策略与执行分离，外部和内部 Signal 分别管理任务生命周期与单次尝试。历史提交保护不是副作用回滚。暂不追求全覆盖，不追加功能；保留整体 Deadline、Jitter、Retry-After、429 细分、幂等性、SDK 底层测试、普通/流式可靠性、取消检查点抽象等技术债。abortableSleep 本身未校验 ms；agent.ts 未使用的 SDK 内部导入暂未清理。下一阶段 Day 7 Integrated Practice，整合第一周能力。今日结束。
