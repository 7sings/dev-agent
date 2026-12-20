# Day20 — Context Engineering

日期：2026-12-20。目标：让模型得到足够的证据而不被完整历史、超长工具结果和无效探索拖垮；先实现确定性控制，再评估更复杂的语义压缩。学习者实现核心代码，AI 解释、Review 和辅助测试。主线源码提交：`8f28b19c`、`c10ccf39`（已核对 main）。不将实验分支功能视作主线功能。

## 1. Task 与实现

| Task | 实现 | 验收 |
|---|---|---|
| 1 Current Turn Pruning | `truncate-text.ts`、`tool-result-pruner.ts`、ContextManager 压力裁剪 | 完成；11/11、6/6、Context 专项 59/59 |
| 2 Tool Output Budget | 常态单条预算 + 当前轮压力预算，历史轮次也受常态预算约束 | 完成；Context Pruning 12/12（含 Task1 的 6 项） |
| 3 Partial File Reading | `line-range.ts` 复用 Day19 `buildLineStarts`；read_file 按行返回 | 完成；12/12、read_file 34/34 |
| 4 Exploration / Finalization | experiment 提示词实验；两个 Runtime 可选预留最终模型轮次 | Mock 契约通过；DeepSeek 真实回答兼容性失败；未实现确定性重复探索检测 |

### 文本与工具结果裁剪

- `truncateText(text, maxLength)`：非负安全整数；预算含固定省略提示，奇数正文预算头部多 1；极小预算仅保留可容纳的提示，0 返回空字符串；修复 `slice(-0)` 会返回完整原文的边界。使用 UTF-16 代码单元，不是 Token 或 UTF-8 字节；暂不保护代理对边界。
- `pruneToolResults(messages, maxContentLength)`：只裁剪超限的字符串 tool content，保留 role/tool_call_id 与顺序；实际更新对象使用浅拷贝，未更新对象结构共享，调用方不得修改共享对象。原始历史不改动；非字符串内容暂不裁剪。
- 工具业务结果可能是 JSON，文本裁剪不保证 JSON 仍可解析；因此只在模型请求视图构建时执行，Runtime 先消费完整结果（例如 search_tools 发现/激活），Session 保留完整结果。不是工具执行/I/O 或历史存储预算。

### 两级预算与不变量

`ContextOptions.maxToolOutputLength` 默认 16384，`maxToolContentLength` 默认 4096，均为非负安全整数。先常态裁剪当前轮；若 system + 当前轮估算仍超出消息预算，以两者最小值从原始当前轮重新裁剪；重新估算，仍超限则按原异常失败。逆序选择可容纳的连续历史轮次，每个候选轮先执行常态裁剪。未保留的轮次不计入 `prunedToolResults`，同一消息不重复计数。最终发送的数据必须与估算数据一致；更新的是临时 MessageGroup 的消息数组而非 Session 原始数组或对象。保护 system、用户指令及工具调用结构，但不是完整协议验证器。预算是启发式估计，不能保证真实 API Token 上界。

### 按行读取

`sliceLineRange(content, startLine, limit)` 复用 LineMap，1-based 行号、包含 endLine、字符切片 [start,end)，保留 LF/CRLF/CR 和原始文本。空文本及尾随换行后空行按逻辑行计算。非法范围拒绝，超出末尾截到末尾；返回 content/startLine/endLine/totalLines/hasMore。read_file 默认 1/200，limit 最大 500；保持 SafePath、64 KiB 文件上限、扩展名和敏感文件名检查及 Signal。仍读取整个受限文件后切片，不能等同流式局部 I/O；超长单行仍可能产生大结果。修复 spread 后重复赋 content 导致完整文件覆盖裁剪结果的错误。更新旧返回结构断言是明确契约变更。

### 预留最终轮次

`AgentOptions.reserveFinalIteration` 默认 false，布尔校验；启用时 maxIterations=N 中最后一次逻辑模型轮次不提供 tools/toolChoice，前 N-1 轮可探索；重试不计入迭代。临时 System 收尾提示置于开头、参与预算，不写回原始历史；没有 ContextManager 时也使用临时请求。最后一轮若返回结构化 tool_calls，拒绝执行并抛异常；正常文本可提前返回。Legacy 与 Graph 使用相同语义，Graph 不改拓扑，初始化 State 透传选项，判断 iterations === maxIterations - 1。默认关闭时保留原有最后一轮仍可执行工具、然后预算耗尽失败的契约。CLI 主线未默认开启，不能保证模型最终文本正确或完整。

## 2. 真实实验（experiment 分支与本地 CLI）

Day19 结束后学习者将最小语义代码工具放在 experiment：本地 Ollama bge-m3，恢复 `.cache/code-retrieval-demo.json`（配置指纹匹配），启动增量更新，RAG_EXPERIMENT=1 启用；与 ripgrep 并存，非自动检索注入。main 尚未正式集成。对同一自然语言问题“这个项目是如何让模型只看到当前任务需要的工具，并在运行过程中发现其他工具的？”比较三次日志：

| 指标 | Day19 基线 | Day20 裁剪/按行读取 | Day20 + 探索提示词 |
|---|---:|---:|---:|
| 模型轮次 | 6 | 10 | 5 |
| 工具调用 | 17 | 26 | 13 |
| list_directory | 2 | 9 | 1 |
| read_file | 13 | 16 | 11 |
| semantic_search_code | 0 | 0 | 0 |
| 最后一轮估算输入 | 21188 | 18518 | 16924 |
| 结果 | 完成 | maxIterations 耗尽 | 完成 |

- Day20 第一次日志出现按行分页，不应将同一路径的连续分页等同无效重复；末轮工具结果未进入下一轮模型输入，18518 仅是第 10 轮请求估算。
- 在 experiment 本地提示词引导优先定位相关代码、已有足够证据即结束、缺失信息确实影响正确性才继续搜索后，第二次探索更少。相对 Day19，工具调用减少 23.5%，最后一轮估算减少 20.1%，各轮累计估算 62921 → 41781（约 33.6%）。仅三次观察；模型随机性、代码及 Schema 变化、索引变化等未控制，不能归因或证明普遍效果；非实际计费 Token，未测缓存和输出成本。提示词是否已提交到 experiment 未确认。
- 三次均未调用语义工具；案例有明确技术标识，不能以单例证明 RAG 无效。ActiveToolSet 是工具可见性/执行快照控制，不是独立权限授权系统。

### DeepSeek 最终轮次兼容性（未解决）

本地 CLI 临时使用 maxIterations=2 且 reserveFinalIteration=true，模型为官方 API `deepseek-v4-pro`；第 1 轮正常调用 3 个只读工具，第 2 轮 `[Active Tools] []`，未继续执行工具，但正文返回原始 DSML 工具调用标记而非最终答案。加强提示、显式 `tool_choice=none`、切换 `deepseek-flash` 均据学习者报告复现。结构化 tool_calls 拦截有效的 Mock 契约与实际文本输出异常是不同问题；未捕获完整原始响应/trace，不能确认根因。相关公开报告：[DeepSeek-V3 #1807](https://github.com/deepseek-ai/DeepSeek-V3/issues/1807)（报告请求同时含 tools 与 none，本例也测试了省略 tools，不能确认同一根因）。恢复原通过测试的省略参数策略，main 未默认启用 CLI 预留功能。不要解析或执行文本 DSML；后续在 Provider/Evaluation 阶段研究响应验证、证据视图普通对话收尾或其他供应商，严格保留预算；未实现/未验证这些替代方案。

## 3. Bonus：架构讨论（未实现）

- Compaction 与确定性 Pruning：摘要是有损派生视图而非事实源，完整事件保留，摘要关联 source_id，可按需回溯原文；区分观察/推断/假设、验证状态及纠错，不把程序结构检查等同语义证明。分段摘要及回溯重建可降低反复摘要退化，需权衡额外模型成本。
- Prompt Caching：稳定前缀、顺序和追加式历史可提高前缀复用机会；动态 Schema、历史裁剪可能减少 Token 却降低缓存命中，需用实际 Usage 评估。缓存不缩小上下文窗口；未实现专门缓存控制或计量。
- Context Offloading：ArtifactStore 保存完整结果并返回 ID/摘要，按可信 Session 身份定位，info/search/read 有界、保留期可选；过期标记需另有清理周期，避免 ID 探测泄漏、递归 spill 或读回后再次超预算。详细候选方案（含摘要校验、ID 隔离、TTL、防递归）由学习者借助 Antigravity 获得并在会话中讨论，非独立推导或已实现能力。学习者自主选择局部读取、搜索、防递归作为 MVP 优先项；讨论另一取舍是基础 Session 隔离优先于搜索，保持最小复杂度。
- 索引一致性面试回顾：文件系统为源数据，索引可过期；Read Your Writes、dirty 文件 fallback、Hash/版本校验、异步锁、AbortController、原子提交的职责不同；取消是性能优化，提交前校验才防止迟到任务覆盖新状态。未实现后台队列/dirty overlay。

## 4. 验收与下一步

学习者本地最终报告：67 文件、2203/2203（1.67s，16:41:50）；Task1 后 66 文件、2169/2169（1.78s）且 npm run typecheck 无报错输出；最终全量之后未收到最新单独 typecheck 报告，tests 独立类型检查/覆盖率未重测。Legacy 专项 28/28，Graph 专项 21/21（合计 49/49）；新增最终轮次测试 9 项。AI 核对远程源码与提交，未独立运行测试。Task2 测试一次因 AI 预期手算多保留 1 个尾字符失败，依据原契约修正后 12/12，而非修改业务逻辑。Day19 独立最后全量 2146 未单独报告，今日累计报告覆盖既有测试。

Day21 Integrated Practice：先确认 Git、最新源码 typecheck；选择一个真实有界的代码审查任务和验收标准，复用 Skills、动态工具、精确搜索、局部读取及 ContextManager。经学习者确认后再决定是否从 experiment 迁移最小语义工具或用实验分支运行；Subagent 仅按需求启用。记录证据质量、工具调用、输入估算/真实 Usage（若可用）、延迟、取消与失败；基线与改进保持同口径，至少明确模型/配置及随机性。不要为集成一次性引入混合检索、自动 Compaction/ArtifactStore、重复探索硬检测或供应商适配；将未解决问题纳入第四周评测与可靠性候选。
