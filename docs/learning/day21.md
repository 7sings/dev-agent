# Day 21 — Integrated Practice & Streaming Function Calling

日期：2026-12-21。第三周收尾。学习者实现核心代码，AI 辅助设计、Review 与测试；最终源码已推送 main（98275332）。

## 1. 目标与真实任务验收

先复用已有能力做范围明确的只读任务，记录完成状态、工具轨迹、证据质量与输入估算；不扩大文件访问权限，不直接合并 experiment。上午/下午实际观察说明：工具可用不代表模型选择合适，能结束也不代表答案正确。随后针对发现问题优化关键词工具发现，并补上 CLI 等待体验所需的流式 Agent 链路。

### 代码检索对照

相同任务尽量保持模型、配置、语料、提示与预算一致。本日为探索性单次观察，分支及模型随机性未控制，未记录完整响应和实际 Usage，不是严格 A/B 基准。

| 任务 / 配置 | 轮次 | 语义调用 | 最后一轮输入估算 | 结果 |
|---|---:|---:|---:|---|
| 文件访问工具只读 Review，main，无语义 Tool | 10 | 0 | 40364 | 完成 |
| 同一 Review，experiment，语义 Tool 可用 | 10 | 0 | 32344 | 耗尽迭代 |
| 索引一致性分析，experiment，语义 Tool 可用 | 7 | 0 | 22530 | 完成 |
| 索引一致性分析，附加先使用语义 Tool 的指令 | 10 | 2 | 29037 | 耗尽迭代 |

- Review 范围为 safe-path、read-file、list-directory、search-code 及直接依赖。Skill、源码定位、按行读取均有真实调用。main 最后一轮才输出结果，未开启最终轮次预留。报告中尾随换行被标为 P1 缺陷，但 LineMap/LineRange 明确采用逻辑行约定，末尾空行及空文本是预期行为，且该例 hasMore 应为 false。应区分契约与 Bug；根链接、TOCTOU、目录预算等是真实值得核验的风险，不能把整个报告视作已验证结论。
- 索引一致性报告理解了 diff、先 embedding、copy-on-write、同步提交 Manifest 与拒绝重入锁。快照持久化与内存提交不构成跨对象事务。取消在提交前生效，但提交点之后不能保证回滚。报告对 CLI 快照调用点仍需以真实源码重新核验。
- experiment 启动日志：added 4、modified 7、deleted 0、unchanged 94、embeddedChunks 85、totalChunks 714。恢复旧快照后进行增量更新，无须因普通文件变化强制全量重建；该实验入口未保存更新后的快照，重复启动可能重算这些变化。配置/模型改变仍须兼容性检查与重建。
- 强制语义检索未替代目录探索与精确阅读；累计输入估算由 82123 增至 151832，且完成状态变差。估算是每轮输入相加，不是 API 计费量。未保存语义返回片段，无法断言是召回质量还是模型使用策略的问题。不要泛化为 RAG 无效。
- 学习者确定的策略：RAG 用于不熟悉代码时找语义入口，grep 精确定位符号/文本，read_file 核实证据。以模型决策为主、Harness 辅助为辅；不是所有问题都必须走 RAG。

### 停止策略讨论（未实现）

先识别单次 run 内规范化后的精确重复工具调用，区分只读且结果稳定的操作与有副作用、外部变化的操作；通过结构化错误/重复反馈引导模型，必要时停止探索并强制收尾。收尾可考虑独立证据视图、普通文本请求，不复用易诱导工具调用的协议历史。Day20 reserveFinalIteration 仍可选、默认关闭，DeepSeek DSML 兼容性未解决；本日未新增 LoopDetector、独立 Finalizer 或 Provider 适配。

## 2. Tool Discovery：分词与评分

文件：src/tools/search-tools.ts。此前整句连续子串匹配，对自然语言长查询召回不足。此次保持 Tool 接口及激活协议不变，仅改检索算法：

1. trim、lowercase；空查询返回空。
2. 按空白拆词、Set 去重。
3. 名称精确匹配 +10；每个关键词命中名称 +3，否则命中描述 +1；零分排除。
4. 对全部候选按分数降序排序，再取 limit；只返回原始名称与描述，不将内部 score 暴露给模型。

验证：原专项 20/20，新增 5 项后 25/25。分词不是语义理解；常见词、短子串、中文长句、候选过多、跨语言和阈值仍是问题。

真实任务：读取 package.json 声明的 scripts/生产与开发依赖、结合 src/index.ts 分析启动和 Runtime 切换。read_file 限制 src，不能突破权限读根配置；模型通过 search_tools 找到 mcp_project-info_get_project_info，再按 basic/scripts/dependencies 获取真实信息。

| 配置 | 轮次 | search_tools 次数 | 首次目标激活 | 新激活工具 | 最后输入估算 | 结果 |
|---|---:|---:|---:|---:|---:|---|
| 原匹配（experiment，RAG 关闭） | 8 | 6 | 第4轮 | 1 | 13506 | 完成 |
| 多词评分（main） | 10 | 3 | 第4轮 | 8 | 23772 | 耗尽迭代 |

新算法减少了发现调用，但同时激活无关 filesystem/Chrome 工具、扩大 schema 与探索空间，且后续进行了超范围依赖扫描。不能仅凭工具发现次数下降判定体验改善。分支不同、Skill 选择不同、未重复采样，因果结论待验证。第一份完成报告把 TypeScript 归为纯开发依赖也不准确：RAG 的 typescript-parser.ts 在运行时导入 TypeScript；应区分默认 CLI、实验 CLI、独立索引脚本及部署方式，而非只看 tsc。tsx 在 devDependencies 与当前 dev 启动方式的部署约束是真实问题。

## 3. Streaming Function Calling

需求：复杂 Agent 任务长时间等待时，不知道模型正在运行还是卡死。先不引入新框架或 Provider 协议，以 OpenAI 兼容 ChatCompletionChunk 为输入，保留完整 assistant message 与原有工具执行/历史提交契约，新增可选实时事件。

### Task 1：StreamAccumulator（src/core/stream-accumulator.ts）

每次模型请求（每次重试亦独立）创建一个 accumulator，而不是每个 chunk 一个或整个 Agent run 共用。

- 外层 choice.index 选择 0 号候选，不能假定数组第0项；无目标 choice 时忽略，包括结束后空 choices 的 usage chunk。
- content/refusal 增量拼接；工具调用按内层 tool_call.index 聚合，id/name 在出现时记录，冲突拒绝；arguments 是分段字符串，拼接而非独立 JSON.parse。
- 校验 index 非负安全整数；finish_reason 非 null 后拒绝更多有效 choice。仅 stop/tool_calls 允许 finalize，length/content_filter/缺少结束原因不视为完整响应。按实际 Map index 排序，检查每个调用的 id/name，不要求 index 连续。
- append 返回本次正文（展示用途）；finalize 返回完整 ChatCompletionMessage（执行用途）；空 content/refusal 为 null，无调用则省略 tool_calls。参数 JSON 及 Zod 校验仍在执行层。

专项 15/15。

### Task 2：LLMClient.streamComplete（src/core/llm.ts）

新 StreamingChatOptions 扩展 ChatOptions，含 onTextDelta。SDK stream: true，透传 messages/tools/tool_choice、signal 和 maxRetries。for await 消费分片，调用 append，非空正文通知回调；请求前、每个 chunk 及流结束后检查取消，最后 finalize 并返回完整消息。原 complete/chat/streamChat 保留。

专项 7/7。尚未展示 reasoning、refusal 或参数增量，不把流式输出当作即时执行工具。

### Task 3：可靠性（src/core/agent-support.ts）

completeWithReliability 无 onTextDelta 时沿用 complete，有回调时用 streamComplete。共享 retry(withTimeout)、每次请求 SDK maxRetries=0；每次尝试的 internalSignal 在正文通知前检查，空增量忽略。逻辑模型调用跨重试共享 hasEmittedText，首次非空正文先置 true 再通知（包括回调抛错场景），之后不重试，避免终端出现两次生成的混合正文。此前允许按原错误分类重试；外部取消优先。局部展示不能回滚，失败的完整助理消息不会进入历史，工具不执行未完成调用。

专项 6/6。

### Task 4：Runtime Events 与 CLI

src/core/agent-events.ts：判别联合 AgentEvent（model_start、text_delta、model_end），均携带 1-based iteration；text_delta 携带 delta，model_end 携带 hasToolCalls。回调可选，同步通知。两种 Runtime 都发送同一协议，成功才发 model_end，异常/取消不保证发结束事件。Graph 通过 Runtime Context 传递事件回调（不是 State/Checkpoint 数据）；工具调用及路由仍基于完整 assistant message。

src/index.ts：AGENT_STREAM=1 开启，默认非流式。model_start 重置本轮展示标记并打印 Generating...；首次正文打印助手前缀，后续 stdout.write；model_end 有正文才换行；最后仅未打印正文时补输出完整结果，避免重复。CLI 不直接识别 OpenAI chunk；Session 不依赖 stdout。异常时未单独关闭 lineOpen，取消/失败提示可能接在半行正文后；记录为体验加固项，不改变成功提交机制。

```bash
AGENT_STREAM=1 AGENT_RUNTIME=legacy npm run dev
AGENT_STREAM=1 AGENT_RUNTIME=graph npm run dev
```

真实 CLI 验证：
- legacy 代码索引问答 9 轮完成；工具决策阶段常无正文，只有 Model Generating 提示并不证明流式失效。无工具事件循环问答打印多个 text_delta，确认真实 SDK 分片传递与即时显示。
- graph 北京时间查询：第1轮调用 get_current_time，第2轮回答。事件调试得到 model_end 1 hasToolCalls=true、model_end 2 hasToolCalls=false；补齐事件链路后学习者确认正常。远程源码同时具备三类通知。
- graph 手写 Promise 问答中途 Ctrl+C，部分正文可见，任务取消；学习者确认 /history 未污染，后续问答仍正常。清除原 Graph abort 时打印 System Prompt 的调试日志。客户端取消不证明服务端停止推理/计费。
- 以上为本地真实测试，不等同所有模型的 streaming/function 协议都兼容。事件级双 Runtime Mock 回归、异常行尾和供应商异常分片的进一步验证可按风险补充。

## 4. 验收与复盘

学习者最终报告：70 文件、2236/2236（1.75s，19:13:01）；相较 Day20 67 文件、2203 净增 3 文件、33 测试（搜索 5 + accumulator 15 + SDK 7 + reliability 6）。最新独立 typecheck、tests 类型检查及覆盖率未提供；AI 核对源码，未独立执行本地测试。

关键认识：
- 候选索引和工具索引不是同一个概念；一个 accumulator 的生命周期是一次模型响应。
- finish_reason 标志候选完成，而非一定是传输最后一个 chunk；等整个流消费完再 finalize。
- 展示增量与完整消息是两条路径；工具调用在结束后执行，Session 在整个任务成功后提交。流式传输不代表多工具并发，也不代表推理更快。
- 真实实验测任务是否完成及结论是否正确，不能只数调用次数或根据单次成功判断优化有效。

下一阶段 Day22：Production Engineering / Evaluation 起步。先构建范围明确的固定任务与可核验判定标准，记录成功率、事实正确性、工具选择、轮次、估算/实际 Usage 与延迟；区分确定性 Mock 契约和真实 LLM 随机性。同一模型/配置/语料重复采样，失败保留。再决定是否需要工具评分阈值、RAG 优化、LoopDetector 或独立 Finalizer，不提前增加功能。
