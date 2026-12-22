# Day 22 — Agent Evaluation

日期：2026-12-22。第四周起步。学习者亲自实现核心模块，AI 辅助设计、Review、测试与装配脚本；代码已推送 main（72a8bda9）。本日目标为后续 Graph Runtime 迁移建立可核验的基础，不修改 Runtime 行为、不开放文件写入。

## 1. Task 1–2：评测数据结构、执行与统计

模块位于 `src/evaluation/`。

- types.ts：EvaluationCase 包含 id/name、messages、checks；EvaluationCheck 是同步 evaluate(AgentResult) → CheckVerdict，失败包含 reason。EvaluationResult 判别联合：completed（含原始 output、score、passed、checkResults）与 execution_error（含 error、passed=false）。区分模型正常结束但未达标和 Agent 执行异常；Evaluator 自身错误不能伪装成 Agent 失败。
- evaluator.ts：空 checks 拒绝；依次运行所有 Check，正常判失败也继续收集原因；score=通过数/总数，全部才通过。原始输入不修改。Check 抛错直接传播。
- checks.ts：requireContent 为字面子串；requireToolCall 查 assistant 的 function tool_calls；requireSuccessfulToolCall 在每条 assistant 开始清空目标 ID 集合，随后按 tool_call_id 关联同批 tool message，非 tool/assistant 消息也清空。合法结果为对象、success===true 且存在 data（0、false、null、空字符串仍合法）；坏 JSON、未关联或失败结果跳过，继续寻找成功项。单遍算法防止跨轮复用 ID 的误关联。
- runner.ts：先检查取消与空 checks；structuredClone([...messages]) 隔离输入；performance.now 只计 Agent run，不含评测和拷贝；普通执行异常记录 execution_error，取消优先向上传播（即使 Agent 忽略取消后正常返回）；评测在 try/catch 外。Suite 按顺序 await，每个 Case 前后检查取消，普通执行失败不阻断剩余 Case，Evaluator 错误/取消则中止。
- report.ts：total/completed/passed/checkFailed/executionErrors、passRate/averageScore/averageDurationMs/totalDurationMs。通过率和平均分均以总样本数为分母（执行异常按零分），不舍入原始数值；空集 null 平均值，totalDurationMs=0。

专项学习者报告：Evaluator 6/6、初版 Checks 19/19、Runner 10/10、Suite/汇总 8/8；初版四文件 43/43。深拷贝与 Day20 ContextManager 的结构共享适用不同契约：本次要求隔离可变输入，不仅是函数自身不修改原对象。

## 2. Task 3–4：固定 Dataset 与真实对照

`dataset.ts` 当前四例（day22-v3）：

| Case | 核心任务 | Check |
|---|---|---:|
| direct-answer | 17+25，仅返回42，无工具 | 2 |
| source-query | 使用 read_file，说明 Graph + 流式的 npm scripts 启动方式 | 4 |
| dynamic-mcp-discovery | 发现 project-info MCP，查询 dev / typecheck | 5 |
| skill-plugin | demo-plugin-check Skill → 工具发现 → echo 自检 | 5 |

源代码查询检查 read_file 成功、AGENT_RUNTIME=graph、AGENT_STREAM=1、npm run dev 三个文本片段，不能保证读取了准确文件或返回的是一条正确可执行命令；MCP/Skill 例校验工具成功、相对顺序、目标文本，不验证实际参数和完整证据。不是任意 Code Review 质量评测。

`scripts/evaluate-agent.ts` 独立装配真实 LLMClient、Registry、McpManager、PluginManager、SkillRegistry；仅启用 `scripts/evaluation-mcp.json` 内 project-info、demo-plugin 与项目 Skills，排除 Chrome、第三方 Filesystem MCP 和用户目录 Skills。注册前置依赖校验后，两 Runtime 使用同一初始六工具、同一 System Prompt 与 Dataset，独立 ContextManager；依次 Legacy → Graph。finally 尽力关闭两个 Manager（allSettled 未单独报告清理失败）。不经 CLI/ChatSession。每次模型请求可能产生计费，读取既有 .env 配置，不记录密钥。

固定参数：maxIterations 18、llmTimeoutMs 180000、llmMaxRetries 2、toolTimeoutMs 10000、reserveFinalIteration false、streamingEnabled false；Context 327680/40960/20480，常态工具内容上限16384、压力上限4096。CLI main 仍默认 legacy，默认轮次10；评测18是脚本独立配置。

运行：
```bash
npx tsx scripts/evaluate-agent.ts
```

## 3. Task 5：轨迹评测

requireToolSequence(names) 检查 assistant function 调用意图的相对顺序（子序列，不要求连续或禁止额外工具），从 0 开始线性扫描，匹配完提前返回；重复名称需分别匹配，空配置在创建时拒绝。浅拷贝必须在工厂函数创建 Check 时，而非 evaluate 内；匹配索引每次 evaluate 初始化。失败指出预期工具与 1-based 序列位置。新增 10 项测试，Checks 共29/29。
动态 MCP、Skill + Plugin 各增加一个序列 Check，从14增到16。成功检查和序列检查独立，不能证明匹配的每次调用都成功、同轮结果存在执行依赖或者没有其他违规操作。

## 4. Task 6：报告生成与持久化

- EvaluationOptions 单独定义可持久化、已生效配置，不复用含 Signal/回调的 AgentOptions。metadata 含 schemaVersion=1（结构）、ruleVersion=day22-v3（评测规则）、codeVersion=当前 Git HEAD 或 HEAD-dirty（被评测代码）、createdAt UTC、modelId、runtime、evaluationOptions。区分三种版本；dirty 不能唯一标识代码状态，模型 ID 不等于权重版本，未记录完整供应商/采样、工具 Schema 或依赖版本。
- createEvaluationReport 深拷贝 metadata 和 runs（structuredClone([...runs]) 获得可变数组）后汇总，原数据修改不影响报告。新增4项测试，Suite/Report 共12/12。
- saveEvaluationReport 仅负责 JSON.stringify(report, null, 2)、resolve/dirname、mkdir recursive、writeFile UTF-8 + wx。不硬编码目录，不先检查文件存在，拒绝覆盖并传播异常。并发同路径排他创建，但不保证写入中断时文件完整；不作原子 rename 或 fsync。临时目录真实测试5/5（含并发、已存在和父级错误）。
- 入口以同一显式配置作为执行与报告来源；共享时间戳+UUID的实验 ID 区分 -legacy.json / -graph.json。每个 Runtime 正常完成 Suite 后保存，打印 Case、Summary 和失败原因；不按评测失败置非零退出码，不保存中止时未完成的 Suite。执行异常仅保留错误与耗时，不含部分轨迹。报告内含完整消息/源码与工具结果，`/evaluation-results/` 已加入 .gitignore，仍需注意本地权限与脱敏；不上传真实报告。

## 5. 真实实验结果（学习者本地日志）

| 实验 | Check/每 Runtime | Legacy 通过率 / 总耗时 | Graph 通过率 / 总耗时 |
|---|---:|---|---|
| 初版 | 14 | 4/4 / 47.32s | 4/4 / 45.55s |
| 新增顺序约束 | 16 | 4/4 / 41.88s | 3/4 / 51.71s |
| 明确 npm scripts 约束 | 16 | 4/4 / 63.40s | 4/4 / 52.74s |
| 最终报告版（day22-v3） | 16 | 4/4 / 55.34s | 4/4 / 59.10s |

第二次 Graph source-query 得分0.75（缺 npm run dev；其余三个 Check 通过），新增轨迹检查并未失败。旧 Prompt 未明确 npm scripts，可能遗漏命令或用了等价 npx tsx，原始回复未保留，无法确认根因。明确要求使用 npm scripts 并禁止直接 tsx，是对任务约束与规则对齐，不能仅为了提高通过率修改标准。Dataset 改变后禁止将各轮混为严格 A/B 数据。

最后一次（2026-12-22 17:05 CST 开始，报告时间戳为 UTC）：

| Case | Legacy 轮次 / 工具 / ms | Graph 轮次 / 工具 / ms |
|---|---|---|
| direct-answer | 1 / 0 / 1936 | 1 / 0 / 1811 |
| source-query | 10 / 11 / 37348 | 5 / 7 / 40154 |
| dynamic-mcp-discovery | 3 / 3 / 7184 | 3 / 3 / 7251 |
| skill-plugin | 4 / 3 / 8875 | 4 / 3 / 9888 |

两者均 completed=4、passed=4、checkFailed=0、executionErrors=0、passRate=1、averageScore=1。Legacy 总18轮/17调用、55342.31ms；Graph 总13轮/13调用、59103.89ms。Graph 此次轮次较少而用时更长，不能归因为图编排开销；输出长度、工具和网络耗时、模型随机性均未控制。source-query 最耗时。日志显示两份 JSON 已保存（同一时间戳+UUID），未读取本地报告内容；实际模型 ID、报告 codeVersion 与完整响应未由日志提供。真实实验小样本、固定先后执行、未重复同一干净版本足够次数、无实际 Usage；不视为严格性能 Benchmark 或 Runtime 等价证明。

## 6. 测试与未完成边界

| 文件 | 学习者分次通过数 |
|---|---:|
| evaluator.test.ts | 6 |
| checks.test.ts | 29 |
| runner.test.ts | 10 |
| suite.test.ts | 12 |
| persistence.test.ts | 5 |
| 合计 | 62 |

Day21 全量2236/70文件，若其余测试无变化，预期新增后2298/75文件；最终 npm test、npm run typecheck、独立 tests/scripts 类型检查和覆盖率尚未取得结果，AI 未独立执行。tsconfig 仅 src/**/*.ts。没有新增 Runtime 写入、流式或授权逻辑。实际 Usage、估算聚合、分阶段延迟、更多事实/参数/顺序/安全评测、失败部分轨迹、自动批量重复及报告读/比较/脱敏/保留期待扩展。

## 7. 复盘与后续思考（仅讨论）

- 数据集从同事真实高频任务收集，也要覆盖历史失败、边界、复杂和低频高风险任务。执行效果、效率（路径/耗时/轮次）、成本（实际 Token/请求次数）、安全分开评估；轮次不等于 HTTP 请求次数（重试）。聚合通过率可能掩盖局部退化；加权表达优先级、分类统计发现局部退化、硬门槛保证底线，三者不可互相替代。
- Eval-Driven Development：先固定 Dataset/规则与实验变量，再改一项因素，多次实验、追溯原始证据与失败原因；确定性规则优先（编译、测试、授权与工具协议），语义相似度不能代替事实正确性。
- LLM-as-a-Judge：为开放性任务提供明确 Rubric、参考答案/真实证据、结构化评分及理由；不同模型可减少关联错误但不保证正确，人类标注样本校准 Judge（混淆矩阵、错误放行/拒绝率）。人工质量评判与高风险操作的人工审批不同；AI Judge 不替代程序权限/安全门槛。若未来 Judge 超时，考虑新增 evaluation_error 并保留 AgentResult 方便重评、单列有效评测覆盖率；当前仍为同步规则，未实现 Judge、加权/分类、硬门槛或异步状态。
- Day23 优先任务：明确双 Runtime 行为契约验收和迁移范围，核对确定性 Mock/差分、Session、流式、取消/超时/重试、迭代边界、工具动态激活快照和 Subagent；结合真实固定规则重复评测后再设 Graph 默认及退役 Legacy。保留 AgentRunner 抽象，不提前写入或接入审批。
