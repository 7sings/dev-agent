# Day27 · 工具参数流与生成预览

## 27-A · 2027-01-02

旧版累加器收到了工具参数，却只向外返回正文。现在 append 同时返回 contentDelta 和 toolCallDeltas，finalize 继续还原完整消息。

LLMClient 逐片通知，可靠性层为每次尝试编号，Graph 生成 tool_call_delta。消费者按 iteration、attempt、delta.index 区分模型轮次、请求尝试和工具调用。后续片段可以省略名称和 ID。已经展示正文时仍禁止重试。

在 tests/core/llm-streaming.test.ts 中，模拟流先发送两个创建请求的首片。生成器在发出尾片前检查 Session 监听器、审批次数、历史和临时目录，再反序补齐参数。拒绝审批后核对最终参数和正文。另用 stream-reliability.test.ts 验证重试编号。

源码和三个改动测试文件通过严格类型检查。专项 30 项、全量 93 个文件 2576 项通过。未调用真实模型，尚未验证供应商的分片节奏。CLI 暂不展示参数，下一节处理增量 JSON。
