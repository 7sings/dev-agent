# Day 14：Integrated Practice（2026-12-10）

## 实现与验证
- Task 1：基线 22 文件、451/451，typecheck 通过。
- Task 2：Subagent Playground 22/22、边界测试 24/24，共 46/46。
- Task 3：createScopedRegistry 通过可信白名单构建独立 Registry，复用 Tool 实例，拒绝缺失及重复名称；不是安全沙箱。createSubagentTool 使用 Zod strictObject 校验 task（trim、1–8000），独立 system/user messages，透传当前 Signal，仅返回 content/iterations/toolCalls，拒绝空答案。
- 正式测试新增 Scoped Registry 16、Adapter 26、父子 Graph 集成 9，共 51。Mock 模型集成：父子各 2 次决策、1 次工具；父级只接收子任务报告，子任务原始消息不泄漏。未验证真实 LLM 多 Agent 或 CLI 默认注册。
- 学习者最后提供的本地报告：25 文件，501 passed / 1 skipped（502），1.34s；此前 typecheck 通过。未独立重跑或重测覆盖率。远程读取时 Case 08 尚未 skip，调试日志仍存在；本地与远程状态需同步核对。

## 上游取消传播缺陷
LangGraph 1.7.6/1.7.7 嵌套 Graph 中，显式局部 Signal B 在 Config 合并后仍存在，但 PregelRunner._initializeAbortSignals 使用 previousSignals.externalAbortSignal ?? signal 优先选择继承的 A，导致 B 不进入组合取消链。最小复现不依赖 LLM。临时组合 A/B 的依赖补丁验证最小复现及 Case 08 通过；不作为业务层正式修复。AsyncLocalStorage 负责上下文传播，ensureLangGraphConfig 负责浅合并，Runner 决定执行信号。Promise.race 只停止等待，底层任务必须响应取消。
官方 Issue：https://github.com/langchain-ai/langgraphjs/issues/3553 。学习者报告上游已修复，等待 npm 发布；尚未独立核验修复提交。发版后升级、恢复 Case 08、清理调试日志并全量回归，不掩盖失败。

## Task 4：架构设计（未实现）
- Global Budget：根任务共享预算，局部迭代限制；每次实际模型请求（含重试）前原子扣减，父级预留，持久化消费记录，恢复重建共享管理器；跨进程需原子存储。Token 预留与结算、全局 deadline 待实现。
- Checkpoint：每个子任务独立可寻址；稳定委派 ID（parentTaskId + toolCallId）查找并复用已完成结果，原子 claim 防重复启动；运行时依赖重建。外部副作用仍需幂等。
- HITL：子任务暂停向上传播，父子状态持久化并释放资源；审批定位具体任务及 interrupt，恢复子任务再恢复父任务。中断不能被普通工具异常吞掉。授权先于审批，审批绑定工具、调用身份及规范化参数，恢复重新校验。
- 正式 Runtime 尚未接入 Checkpoint/HITL/Global Budget；legacy 默认不变。

## Task 5：第二周复盘
Day 8–14：State/Reducer、Superstep、条件路由与 Command、Graph Runtime、Checkpoint/Replay、Interrupt、Subgraph/Subagent、取消传播。三轮选择题成绩按会话记录 5/10、10/10、9/10（24/30）。重点巩固：同轮状态更新正常传播下不可见；Command 不覆盖静态边；完整快照与 Pending Writes 不同；恢复重放节点而非 JS 调用栈；停止等待不等于停止底层任务；Config 中存在值不等于 Runner 最终使用。选择题不是独立编码验收。

## 后续
Day 15 MCP Engineering：先审查当前配置、发现与权限边界，再做白名单、名称约束、取消透传和生命周期回滚，Mock 与真实 stdio 验证。Day 12 收尾专项复测仍无独立日志。第三周重点解决真实 Review 的当前轮上下文超预算。
