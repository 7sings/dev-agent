# 当前学习状态（交接快照）

更新日期：2026-11-27。Day 1–3 已完成开发与实测；下一阶段为 Day 4。当前文档依据学习对话、原 README 和用户测试报告整理，尚未直接核对本地仓库。

## 最新架构与接口

- `LLMClient`：`complete({messages, tools?, toolChoice?})` 返回完整 assistant message；`chat()`、`streamChat()` 用于纯文本。OpenAI SDK 接入 DeepSeek。
- `ChatSession`：管理历史，`sendWithTools()` 调用 AgentRuntime，正常返回后提交消息；保留纯文本与流式接口。
- `AgentRuntime(llm, registry)`：`run(messages, options?)` 返回 `{content, messages, iterations, toolCalls}`；`maxIterations` 默认 10，必须为安全正整数。
- `ToolRegistry`：注册、查找、Schema 收集与分发；工具名称必须与 Schema 一致。
- `Tool`：当前以 `execute(args: unknown)` 加手写运行时校验；工具参数不可信。
- `executeToolCall()`：把成功/失败包装为 `{success:true,data}` / `{success:false,error}` 的 JSON，作为 `role: tool` 消息返回；保留 `tool_call_id`。
- `SafePath`：输入相对项目根目录，限制 `src`，两次路径检查（逻辑与真实路径）；只针对可信本地工作区。
- 工具：`get_current_time`、`list_directory`、`read_file`；文件读取限制 64 KiB、普通文件、扩展名和常见敏感文件名。

## 最新验证

2026-11-27：7 个测试文件、109 个用例全部通过，耗时 208ms。覆盖率 Statements 77.01%、Branches 78.16%、Functions 77.77%、Lines 76.60%，含测试 helper。AgentRuntime 语句覆盖 97.36%，SafePath 四项 100%。

真实 DeepSeek CLI：目录探索 2 轮/1 工具；跨文件分析 4 轮/6 工具（主动读取额外依赖）；拒绝根目录 `.env` 2 轮/1 工具。真实可修复错误的自主恢复尚未验证，Mock 已覆盖。

## 未确认事项与技术债

- `npx tsc --noEmit` 最新结果、Git 提交、实际工作区与文档一致性尚未确认。
- 模型分析可能误判 ChatSession 对 Registry 的依赖；应以最新源码为准。
- 文件访问控制不是生产级沙箱；存在竞态、敏感信息识别不足等局限。
- 纯文本/流式会话和 LLMClient 测试覆盖偏低；覆盖率报告目前含 helper。
- 无流式工具调用、Token 预算、上下文压缩、持久化、超时、取消与并发会话控制。
- 日志仅供本地调试，避免记录敏感参数及文件正文。

## 下一任务：Day 4

先阅读最新 `src/tools/types.ts`、`registry.ts`、三个工具实现及对应测试，再讲 TypeScript 静态类型、JSON Schema 和运行时校验的关系；逐步引入 Zod，设计可复用工具参数校验与类型推导。保留现有工具协议、权限检查和已有行为，除明确需求变化外保持回归测试通过。

教学约定见 `../AGENTS.md`；每日按一个 Task 推进，不一次给出所有核心实现。历史过程见 `learning/`。
