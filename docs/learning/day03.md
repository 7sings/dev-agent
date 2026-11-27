# Day 3 — Agent Loop 与文件系统工具

日期：2026-11-27

## Task 1：抽取 AgentRuntime

将工具调用编排从 ChatSession 迁移到 AgentRuntime，后者注入 LLMClient 和 ToolRegistry，返回最终文本与完整工作上下文。ChatSession 负责状态提交，暂时保留 LLMClient 依赖以兼容纯文本和流式接口；两处引用指向同一实例，并非重复初始化。

回归测试最初 29/32 通过：在检查 `tool_calls` 前校验 `content`，导致合法的 `content: null` 工具响应被拒绝。三个失败用例均由此引起，包括 Mock 的 Network error 未触发。调整为先检查 `tool_calls?.length`，再校验最终文本，32/32 恢复。

## Task 2：多轮决策

将固定两次请求改为有界循环，每轮传递工具 Schema，追加完整 assistant 与 tool messages。`maxIterations` 默认 10，必须是安全正整数；`iterations` 为实际模型请求轮数，`toolCalls` 为工具调用数。最后一轮允许执行工具后再报超限，未来有副作用工具需重新考虑预算策略。

新增 20 个 AgentRuntime 测试，52/52 通过。重点包括多轮、多工具、边界、非法配置与每轮上下文快照。

## Task 3：错误反馈

抽取 `executeToolCall()`，解析参数、执行工具并序列化；普通工具错误转换为 `{success:false,error}`，成功为 `{success:true,data}`。返回值始终是 Message，统一执行结果只是 content 内的应用层协议。

- 捕获 JSON 解析、工具执行和序列化异常；不支持的 tool call 类型、LLM 请求错误和超限仍终止任务。
- 先序列化 rawResult 检查 undefined，再转为 JSON 兼容数据并包装；不等于严格的 JSON 数据校验。
- `toolCalls` 调整为已处理调用次数，含失败。
- 原有 8 个测试失败，符合主动改变协议后的预期；更新结果断言、错误反馈和会话提交测试，新增模拟恢复等场景，共 56 个测试。

Mock 技巧：Once 行为耗尽后 Spy 可能调用原实现，因此模型 Mock 增加默认拒绝；使用 `mockImplementation` 在每轮请求时 `structuredClone` 保存快照，避免共享数组引用影响断言。

## Task 4：只读文件工具

新增 `list_directory`、`read_file` 与 `resolveSafePath`。模型输入路径相对项目根目录，授权范围为 `src`。

路径校验关键：`resolve` 处理逻辑路径，`relative` 判断包含关系，`realpath` 解析真实路径后再检查一次。拒绝 `relative === '..'`、以 `..` 加分隔符开头以及绝对 relative；空 relative 表示根目录本身，应允许。不能用 `startsWith('..')` 误拒合法名称，也不能在校验时 trim 实际路径而返回未处理路径。

文件工具读取前检查常见敏感文件名、扩展名、普通文件及 64 KiB 大小。修复过 Schema 名称复制错误与 64 KiB 误写为 64 MiB 的问题。目录工具返回简化的名称与类型，不直接暴露 Dirent 对象。

真实 DeepSeek 实测：

| 场景 | 模型轮数 | 工具调用数 | 结果 |
|---|---:|---:|---|
| 查看 src | 2 | 1 | 正确列出目录 |
| 分析 src/core | 4 | 6 | 读取 5 个源码文件并生成分析 |
| 读取根目录 .env | 2 | 1 | 路径权限拒绝 |

跨文件分析时，模型先列出 core，再读取 agent/llm/session，随后主动读取 types 与 registry，最后输出总结。调用顺序不是硬编码的。模型对 Session 的部分依赖描述可能不准确；拒绝 .env 后仍建议用户自行查看，说明程序权限与模型行为约束必须分离。

## Task 5：测试与收尾

使用 `mkdtemp` 构建真实临时目录，Mock `process.cwd()`，测试完成后恢复并删除临时文件。通过真实 symlink 验证路径边界，使用边界文件验证 64 KiB 限制。

| 测试文件 | 数量 |
|---|---:|
| registry | 9 |
| get-current-time | 19 |
| session | 4 |
| agent | 24 |
| safe-path | 18 |
| list-directory | 12 |
| read-file | 23 |
| 合计 | 109 |

实际报告：7 文件、109/109 通过，208ms；覆盖率 Statements 77.01%、Branches 78.16%、Functions 77.77%、Lines 76.60%。AgentRuntime 语句 97.36%、分支 87.5%；SafePath 四项 100%。报告含测试 helper，不以覆盖率证明安全性。

## 核心复盘

Agent 的价值不只是模型输出文本，而是模型动态决策与确定性 Runtime 共同完成任务。Runtime 控制工具调用、预算、状态提交和权限；模型利用工具结果与错误信息调整决策。真实模型的自主纠错并未单独实测，文件权限也只是可信本地项目的基础保护，尚有竞态及敏感信息识别不完整等风险。

最新类型检查与 Git 提交尚未确认。下一日：Zod 与 Tool Schema。README 维护项目现状，本文件保留学习过程。
