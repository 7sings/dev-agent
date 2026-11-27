# Day 2 — Function Calling

## 实现过程

1. 在 playground 中用真实 DeepSeek 验证工具调用：传入工具 Schema、获取 `tool_calls`、本地执行、回填 tool message、再次请求模型。
2. 定义统一 Tool 接口，实现 Map 注册中心；注册时检查重复名称和 Schema 名称一致性。
3. 实现 `get_current_time`，通过 `Intl.DateTimeFormat` 处理 IANA 时区，手写参数校验。
4. LLMClient 增加 `complete()`，返回完整 assistant message；保留原始模型响应字段，纯文本 `chat()` 负责校验文本。
5. `sendWithTools()` 支持一次工具调用批次（可包含多个工具），第二次模型请求生成最终回复。
6. 使用临时消息数组，成功后提交；失败不污染已提交历史。

## 关键理解

- 模型负责选择工具和生成参数，程序负责真正执行；Schema 不是运行时校验。
- 工具响应可有 `content: null`，必须先判断 `tool_calls`。
- 工具消息通过 `tool_call_id` 对应模型的工具调用，完整 assistant message 需要保留。
- TypeScript `unknown` 要求调用方先验证输入；避免让 `JSON.parse` 的 `any` 扩散。
- 会话状态回滚不代表已执行的外部副作用回滚。

## 测试

Vitest + V8 Coverage。2026-11-26：3 个文件、32 个测试通过（Registry 9、时间工具 19、Session 4）。整体覆盖率 Statements 55.55%、Branches 59.45%、Functions 64.70%、Lines 55.05%。

测试方法：`vi.fn`、`vi.spyOn`、`mockResolvedValueOnce`、`mockRejectedValueOnce`、参数化测试、Fake Timers、故障注入。核心业务真实执行，依赖可被 Mock；异常测试应验证预期失败原因，而非只断言抛错。

## 局限与下一步

当时仅支持单批次工具调用，没有独立 Runtime、迭代预算或工具错误反馈机制。Day 3 先保持行为完成重构，再增加 Agent Loop。
