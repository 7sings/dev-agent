# Day23：Runtime Migration

日期：2026-12-23

## 学习目标

以行为契约为迁移依据，收敛 Runtime 架构，为后续受控文件创建、Checkpoint 与 HITL 减少重复维护。保留 AgentRunner 抽象。

## 实践

1. 定义验收矩阵：基础对话、多轮工具、发现及当轮权限快照、MCP/Plugin/Skill、上下文、流式事件、取消/超时/重试、迭代预算、Session 历史提交、Subagent。
2. 事件语义：model_end 表示模型响应结束；即使随后拒绝最终轮次的非法工具请求也要发出。事件回调可同步取消任务，检查 Signal 后才继续状态处理。Runtime 和 Session 各自负责取消契约及历史提交。
3. Graph invoke 失败时若外部 Signal 已取消，重新抛出原始取消 reason，否则保留原异常。重用 Legacy 可靠性测试发现 Graph 将字符串取消原因包装为 Error。
4. 固定 day22-v3 真模型对照，交替执行顺序；通过之后设 Graph 默认，再移除 Legacy CLI 与评测入口，迁移回归测试，退役 Legacy 类。公共类型仍在 agent.ts，原手写实现与对照脚本可通过 Git 历史查看。

## 真实评测（迁移前）

基于 159a547 的临时副本，四组固定规则/配置，交替先跑 Legacy 和 Graph。MCP 启动方式统一改成 node --import tsx 以适配执行环境。八份 JSON 在实验临时目录保存，未提交完整模型输出。

| 组 | Legacy 秒 | Graph 秒 |
|---|---:|---:|
| 1 | 54.24 | 62.48 |
| 2 | 57.32 | 54.40 |
| 3 | 54.73 | 57.21 |
| 4 | 84.10 | 68.51 |
| 累计 | 250.40 | 242.61 |
| 中位数 | 56.03 | 59.84 |

双方均 16/16 Case、64/64 Check，0 执行异常；模型轮次均 64，工具次数 Legacy 63、Graph 72（差异中 8 次来自源码查询）。真实 Usage 未采集，样本量有限，不能证明普遍等价或性能优势。基于已有确定性契约与维护成本决定迁移。

## 验收与收尾

- Day22 起点 2298/2298；修复完成 2304/2304，Legacy 测试替换为 Graph 验证 76/76，差分 18/18、可靠性 30/30、父子集成通过。
- CLI 已验证默认 Graph、显式 Graph、退役前显式 Legacy 与非法值。退役后仅接受 graph，历史评测报告仍能表达 legacy。
- 退役后 75 文件、2288/2288，源码以及迁移测试与评测脚本类型检查通过；Graph 契约 Playground 16/16、可靠性 15/15、Subagent 父子集成通过。移除重复双 Runtime 执行项，保留独立行为断言，差分历史由 Git 保留。另补跑 Graph Runtime 基础 Playground，发现 Case 13 的旧断言仍期待 not registered（迁移前亦失败）；动态激活契约先拒绝未暴露工具，按现有 Tool is not active 协议修正断言并通过 33/33。退役后 CLI 启动再次验证默认 Graph、显式 Graph、拒绝 legacy 和非法值；TODO 数据相关 Subagent Playground 22/22 与 24/24 通过。未重测覆盖率或请求额外真实模型。
- 清理代码中已完成的 TODO 步骤标记，保留解释和测试输入。
- 下一阶段 Day24：隔离目录内最小 create_file，明确权限、路径、内容、拒绝覆盖、预算与取消边界，正式 HITL 在 Day25 接入。
