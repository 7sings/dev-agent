# Day 11 — Persistence & Checkpoint

日期：2026-12-05

## 目标

理解 LangGraph Checkpoint、Thread 隔离、历史查询、失败恢复、Replay、SQLite 跨进程持久化，以及接入现有 Agent 时的任务生命周期和会话一致性边界。

## Task 1–2：Checkpoint 与历史查询

- `src/playground/langgraph-checkpoint.ts`：MemorySaver、thread_id、CounterState；count/executions 累加，logs 追加，amount 覆盖。
- 实际 Thread A 输入 5、3、-2，最终 count=6、executions=3；Thread B 输入 10、20，最终 count=30、executions=2。
- getState 查询最新快照；getStateHistory 倒序返回历史；config 中 thread_id / checkpoint_ns / checkpoint_id 定位状态，parentConfig 关联父快照。
- 本单节点 Graph 的 Thread A 实测 9 个快照，step -1 至 7；每次 invoke 出现 input、loop（等待 increment）、loop（结束）三个阶段。输入阶段业务 amount 仍是上次值，随后应用新输入。该数量不是任意 Graph 的通用保证。

## Task 3：Failure Recovery & Replay

- `langgraph-recovery.ts`：prepare → execute → finalize，execute 模拟异常；失败快照保留 plan、next=['execute']、tasks 中错误信息。
- 使用相同 thread_id、invoke(null, config) 恢复；实际计数 prepare=1、execute=2、finalize=1，最终 logs 三条。
- 初次实现遗漏两个 await，导致读取空快照、提前修改 shouldFail、恢复时报 EmptyInputError；补齐 await 后验证成功。
- 模拟外部写入计数为 2，State 仅一条 execute completed。Checkpoint 不回滚外部副作用，不保证 exactly-once。稳定 taskId + toolCall.id 可作为幂等键候选，前提是外部系统支持可靠去重，键在重放中稳定且唯一；尚未实现。
- 历史 checkpoint_id Replay 测试验证后续 execute/finalize 重放，原有历史快照仍可查询。

## Task 4：SQLite 跨进程恢复

- `langgraph-persistence.ts` 使用 @langchain/langgraph-checkpoint-sqlite ^1.1.1 的 SqliteSaver.fromConnString；CHECKPOINT_DB_PATH 可注入，默认 ./checkpoints.sqlite。默认数据库及 -wal/-shm 已忽略。
- 第一次复测复用旧 thread_id，残留旧 result/toolResult 与追加 logs；说明普通字段未更新则保留，Reducer 不自动重置。
- 清理实验库后实测 PID 24532（start）与 24552（resume）：失败快照只有 plan、prepare completed，next=['execute']；新进程读取该状态，prepare=0、execute=1、finalize=1；最终 logs 完整，next=[]。验证正常异常退出后的跨进程恢复，未验证任意时刻强杀或断电。

## Task 5：任务生命周期与接口设计

- CLI 参数 start/resume + taskId；拒绝重复启动、未知任务恢复、已完成任务恢复、空/纯空格 taskId。getStateHistory 判断存在性；next 判断待执行节点。本实验串行执行，不保证多进程 check-then-act 原子性。
- 设计选择：thread_id 对应 taskId，ChatSession 继续持有成功提交的会话历史；避免 messages 与计数器跨任务累加。
- 候选接口 startTask/resumeTask/getTaskState；保留 AgentRunner.run。任务数据与运行时依赖分离，恢复时重新注入 LLM、Registry、MCP、ContextManager、Signal；超时、预算、工具版本等须制定持久化/兼容策略。
- 任务 A 失败后任务 B 成功，恢复 A 时若直接覆盖 session.messages 会丢失 B 的历史。建议记录 baseVersion，提交时原子校验版本，冲突保留任务结果；跨进程需持久化会话版本和事务/CAS。
- 正式 Runtime、会话持久化、乐观锁、幂等性、HITL 均未实现，留待后续统一设计。

## 验收记录

| 项目 | 学习者本地结果 | 耗时 |
|---|---|---|
| Checkpoint | 14/14 | 32.71ms |
| Recovery & Replay | 15/15 | 33.10ms |
| SQLite Persistence | 14/14 | 7625.09ms |
| 正式 Vitest | 22 文件，451/451 | 625ms |
| npx tsc --noEmit | 通过（src 范围） | 未记录 |

Playground 合计 43/43，7690.90ms；正式测试独立运行。未重新测覆盖率。

Persistence 测试使用 spawnSync、真实独立进程、临时目录和独立 SQLite 文件，超时 15s、输出预算 1MiB、finally 清理。首次 8/14，六个 resume 用例缺少 TEST_RESULT 输出；统一在 main 末尾调用 printTestResult 后复测 14/14。

## Review 与收尾

远程 main 与 Day 10 最终提交比较，学习者新增四个 Playground、package.json、package-lock.json 与 .gitignore，未改核心 Runtime，未新增数据库文件。收尾经授权：仅捕获预期模拟异常，其他异常传播；for await 提前退出历史迭代；删除重复 pending 判断、未用 MemorySaver import；补充缺少结构化输出时的子进程 stdout/stderr。提交 df73d66、3d44b17。上述本地验收是收尾修复前报告，修复后待学习者复跑 Persistence 与 typecheck；未独立执行。

本日不新增正式 Vitest 用例：现有实验已覆盖主要框架行为；待正式接入时测试自己的生命周期、会话冲突、工具安全和恢复契约。教学 TODO 注释保留。数据库关闭、存储权限/敏感内容、并发互斥、任务配置版本、强杀恢复仍待处理。

## 下一课

Day 12 — Human-in-the-loop：interrupt、人工审批、resume 与重放边界，先独立 Playground，再讨论与 Day 11 持久化的统一接口；保持 legacy 默认。Checkpoint 不解决当前轮上下文超限，第三周 Context Engineering 继续处理。
