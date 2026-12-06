# Day 12：Human-in-the-loop（2026-12-06）

## 学习目标与结论

完成 Interrupt & Resume、Human Approval、Modify & Multiple Interrupts、Persistent HITL、Agent Integration Design 五个 Task。独立 Playground 验证，不改正式 GraphAgentRuntime、ChatSession 或 legacy 默认路径。

## Task 1：Interrupt & Resume

`langgraph-interrupt.ts`：MemorySaver，prepare → askHuman → finalize。interrupt 返回等待请求，Command.resume 恢复同一 thread_id；节点从入口重放，不是 await 后继续。首次计数 1/1/0，logs 仅 prepare；Before 打印两次、After 一次；最终 next/tasks 空。自动化确认恢复计数 1/2/1、最终结果、输入校验、隔离及无副作用查询。非法输入只验证不提交结果，不保证可重新输入。

## Task 2：Human Approval

`langgraph-approval.ts`：read_file allow、write_file review、未知工具 deny；checkPermission/humanApproval/executeTool/rejectTool 分离。approve/reject 字符串用 Zod 校验。拒绝属于正常业务终态。初版三个否定条件相与造成权限绕过；改为正向 canExecute 后取反。12 种 permission/decision 组合均通过；18 个 Graph 测试首次 17/18，payload toolCalls 改为 toolCall 后全过。真值表仅测试基础权限表达式，不证明 State 权限可信。

## Task 3：Modify 与 Multiple Interrupts

`langgraph-approval-modify.ts`：strict discriminated union approve/reject/modify；modify 完整替换 args，保留 id/name；保留原始 toolCall，记录 effectiveToolCall。执行前重新按工具名计算权限、校验 decision、候选请求存在及 id/name、严格参数 Schema；trim 后构造新对象，不修改原 State。Mock 工具无真实文件操作。首次漏返回 finalToolCall、直接赋值共享 args、缺少非空检查、未捕获异常/重复 taskId；修复。33 个测试首次 32/33，伪造 allow 的 write_file 仍执行；共用 getPermission 后 33/33。审批与具体参数绑定、可信摘要及真实路径授权仅设计，尚未实现。

`langgraph-multiple-interrupts.ts`：同节点依次询问姓名、年龄，三次 invoke 实测累计 nodeEntry/beforeName/afterName/beforeAge/afterAge/completed=3/3/2/2/1/1。第一次恢复获得 Alice，但 State.name 仍 undefined，前两次 checkpoint_id 与 step=0 相同，第三次提交 Alice/28，step=1。第二次中断实际 next=[] 但 tasks 仍有 interrupts，因此不能仅靠 next 判定完成；未定位 SDK 内部原因。恢复值按调用顺序重放，避免非确定性顺序及中断前非幂等操作。23 个测试首次 22/23（纯空白姓名），先 trim 后 min(1) 后全过。

## Task 4：Persistent HITL

`langgraph-hitl-persistence.ts`：SqliteSaver，HITL_DB_PATH 默认 ./hitl-checkpoints.sqlite（DB/wal/shm 忽略）。start/status/resume + taskId；hasCheckpoint 使用历史；优先检查 tasks.interrupts，再 error，再 next/tasks 为空且 status 为 executed/rejected，否则 pending。只有 not_found 能 start，只有 waiting_for_human 能 resume；CLI 先校验 decision，节点再次校验。status 不 invoke。修复遗漏 await、空 Snapshot 判存在、reject 被错误抛异常、未更新计数、旧状态输出。

实际五个进程 PID 37100/37246/37400/37544/37694，start/status/approve/start/reject；节点计数（permission/approval/execute/reject）分别 1/1/0/0、0/0/0/0、0/1/1/0、1/1/0/0、0/1/0/1，副作用计数 0/0/1/0/0。重复 start、重复审批、未知任务恢复、非法决定均拒绝；非法决定前后 checkpoint_id、interrupt.id、可观察 State 相同，自动化验证之后可合法审批。临时 DB、spawnSync、15s timeout、1MiB 输出、TEST_RESULT JSON、finally 清理。24/24。仅串行与正常退出，不证明宕机恢复、并发互斥或 exactly-once。

## Task 5：Agent Integration Design（未落地）

保留 AgentRunner.run；候选 PersistentAgentRunner.startTask/resumeTask/retryTask/getTaskState，结果区分 completed/waiting_for_human/failed，查询还需 not_found/pending 等。resume 绑定 taskId、interruptId、具体获批参数及可信记录；retry 与人工恢复分离。工具拒绝可生成对应 tool_call_id 的 tool message 反馈模型，防止重复请求绕过拒绝。正式 Graph 需处理多工具队列、迭代预算、运行依赖重建。Checkpoint 保存未完成工作历史，ChatSession 仅成功提交完整 turn；单 session 单未完成任务是当前建议，未来持久化版本 CAS 原子提交，冲突保留结果。审批摘要、幂等键与 checkpoint 解决不同问题。

## 实际测试（学习者本地，收尾前）

| 分组 | 通过 | 耗时 |
|---|---:|---:|
| Interrupt | 15/15 | 20.29ms |
| Permission truth table | 12/12 | 1.31ms |
| Human Approval | 18/18 | 33.55ms |
| Modify | 33/33 | 42.07ms |
| Multiple Interrupts | 23/23 | 40.12ms |
| Persistent HITL | 24/24 | 14544.36ms |
| 合计（分次运行） | 125/125 | 14681.70ms |

学习者报告全量回归无问题，未提供本日具体 Vitest 数量/耗时或单独 typecheck 输出；未重测覆盖率。GitHub 比较 Day 11 ad0b69a 与 Day 12 初次 push：一个提交，五个业务文件、五个测试文件及 .gitignore，无 DB/依赖/核心模块变动。

## 收尾 Review

经学习者授权提交：70b5855 移除 interrupt 模块导入时自动运行实验；f961d95/7845157 将已通过的 12 个真值表迁到独立 approval 测试（现共 30 项）；c74eabf 恢复 InformationState.name optional，保留节点 trim/min；37cdd9d 持久化审批统一 toolCall、unknown 输入、共享可信权限策略、简化历史查询、移除重复 status 查询与未使用数据/import。五个测试脚本目标合计 125 项，收尾修改后待学习者 pull 与复跑，未独立执行。旧教学用 SQLite 数据库的待审批 payload 可能仍是 toolCalls；新实验使用新 taskId，生产协议迁移未实现。

下一课 Day 13：Subgraph & Subagent；探索独立上下文与子任务，结合 Day 10 完整 Review 的当前轮超预算问题。正式持久化/HITL 集成仍待后续。
