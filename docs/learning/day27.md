# Day27 · 工具参数流与生成预览

## 27-A · 2027-01-02

旧版累加器收到了工具参数，却只向外返回正文。现在 append 同时返回 contentDelta 和 toolCallDeltas，finalize 继续还原完整消息。

LLMClient 逐片通知，可靠性层为每次尝试编号，Graph 生成 tool_call_delta。消费者按 iteration、attempt、delta.index 区分模型轮次、请求尝试和工具调用。后续片段可以省略名称和 ID。已经展示正文时仍禁止重试。

在 tests/core/llm-streaming.test.ts 中，模拟流先发送两个创建请求的首片。生成器在发出尾片前检查 Session 监听器、审批次数、历史和临时目录，再反序补齐参数。拒绝审批后核对最终参数和正文。另用 stream-reliability.test.ts 验证重试编号。

源码和三个改动测试文件通过严格类型检查。专项 30 项、全量 93 个文件 2576 项通过。未调用真实模型，尚未验证供应商的分片节奏。CLI 暂不展示参数，下一节处理增量 JSON。

## 27-B · 2027-01-02

选择现成解析器。验证 stream-json 3.7.0 的同步 jsonParser 可以在字符串结束前产出 stringChunk。其类型声明缺少该导出，项目锁定版本并补充声明，升级时需要复测。关闭键分片和完整字符串打包，只提取顶层 content 字符串。

CreateFilePreview 每个请求使用一个实例，按模型轮次、尝试次数和调用索引隔离状态。工具名和 ID 齐全后才处理缓存片段。跨片的高代理项暂存到下一片。解析出错时停用该调用的预览，已发出的部分仅作临时显示，审批仍须使用完整参数。

tests/core/create-file-preview.test.ts 覆盖字符串未闭合、逐字符和所有二段切分位置、转义、嵌套、延迟身份、交错、重试、重置和解析错误。7 组专项测试通过，源码及新增测试通过严格类型检查，全量 94 个文件 2583 项通过。尚未接入 CLI 或调用真实模型。

## 27-C · 2027-01-02

按 B 方案，分片创建请求依次入队，只有队首可以显示。解析器报告顶层 fileName 和 content 结束状态。首行先于文件名到达时使用文件编号和纯文本。已知扩展名时复用 Shiki 逐行高亮。文件名与代码分别转义，末行无换行也能显示。

每次重试开始时发送 model_retry，使下一次只返回正文时也能清空旧队列。失败或取消丢弃未输出的半行，已展示内容无法撤回。单包完整返回直接交给审批视图，编辑继续以完整 Diff 为准。生成中预览不触发写入或审批。

模拟流首片返回两个文件，放行尾片前检查首行可见、第二个文件不可见、历史未变、目录为空、审批次数为零。尾片逆序完成，验证审批前顺序显示。另测高亮、控制字符、取消、重试、解析失败和整包。源码与四份相关测试通过严格类型检查，全量 95 个文件 2589 项通过。没有发起真实模型请求。

### 27-C 回归修复 · 中文文件名

实际日志中第 6、7、9 轮均出现创建预览，但未进入审批。原文件名规则拒绝“测评报告.md”，上层只回传通用错误，模型重新生成了报告。现允许汉字，每段限制 255 个 UTF-8 字节，保留原目录、敏感路径和禁止覆盖检查。创建审批准备失败时输出固定原因，不转发异常原文。写入日志省略文件正文，正式审批仍独立展示。

临时目录回归覆盖中文报告批准后写入、拒绝非法路径及日志脱敏。未向真实模型发送报告或日志。

## 27-D · 2027-01-02

扩展 `AgentEvent` 增加 `tool_start` / `tool_end`（区分 `direct` 与 `approved` 执行来源）以及 `approval_start` / `approval_end`（区分 `completed` 与 `aborted` 状态）。新增 `src/core/trace.ts`（`RunTrace`、`createRunTrace`、`formatTraceSummary`），用同一条 `traceId` 关联模型、重试、工具和审批，分开记录首个参数分片、首个可见代码行、收流耗时、审批等待与实际执行耗时，仅保留计数、字节数和时间戳，不保存任何原始参数或正文。

CLI 接入 `RunTrace`，支持 `AGENT_TRACE=1` 自动打印和 `/trace` 命令随时查看上一轮摘要。`tests/core/trace.test.ts` 用可控时钟验证了重试隔离、脱敏与耗时拆分，并用同一组 `create_file` 输入对比了整包与分片回放。

## 27-E · 2027-01-02

新增 `src/core/usage.ts`，统一规范化 OpenAI / DeepSeek 兼容的 `usage`（含 `cached_tokens` / `prompt_cache_hit_tokens`），缺失字段严格保留为 `null`（不以 0 冒充）。汇总结果将供应商实际 token 与 `ContextManager` 启发式估算分列；成本折算仅在提供合法 `ModelPricing` 且实际输入输出 token 完整时计算，否则返回 `null`。

`LLMClient.complete` 与 `streamComplete` 接入 `onUsage`（流式自动传 `stream_options: { include_usage: true }`），经 `completeWithReliability` 与 `GraphAgentRuntime` 状态累加回传到 `AgentResult.usage`、`model_end` 事件、`RunTrace` 与 `EvaluationReport`（`usage` / `cost`），`scripts/evaluate-models.ts` 同步展示实际/估算用量与成本。`tests/core/usage.test.ts` 覆盖了规范化、部分缺失、缓存折扣成本、流式/非流式采集与固定样本报告。
