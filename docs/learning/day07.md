# Day 7 — Integrated Practice

日期：2026-12-01

## Task 1：ripgrep

安装 rg，验证字面量查询、JSON Lines 事件及退出码：0 为匹配，1 为无匹配，其他异常。理解 shell 引号与 spawn 参数数组的区别。

## Task 2：子进程管理

使用 spawn('rg', args, {signal, shell:false})，分别读取 stdout/stderr；close 时处理退出码及终止信号，error 时优先传播外部取消原因。启动前检查 signal。Playground 7/7；修复搜索测试源码自身导致的误匹配，以及重复使用已取消 Controller 的测试问题。

## Task 3：search_code

- strictObject 校验 query（非空白、最多 200、禁止 NUL/CR/LF）、path（默认 src）、ignoreCase（默认 false）、maxResults（1–100，默认 30）。命令参数包含 JSON、固定字符串、no-config、no-follow、64K 文件限制；使用 iglob 白名单和后置敏感文件名排除，-- 防止参数注入。参数 Playground 17/17。
- runRipgrep 增加 stdout 256 KiB、stderr 16 KiB 独立默认预算，校验正安全整数；UTF-8 解码后按字节计数，超限先标记状态，reject OutputLimitError 并尝试 kill，忽略后续数据，不追加超限 chunk；close 不重复处理。Playground 16/16，49.33ms。
- parseRipgrepOutput 拆分 JSON Lines，跳过空白与非 match 事件，Zod 校验 match；保留代码缩进、移除 LF/CRLF，转换为项目相对路径；额外有效匹配才标记 truncated。非法 match 抛错，不支持 bytes 字段。修复空白正则、错误数据层级及静默忽略非法 match。Playground 26/26，3.52ms。
- searchCodeTool 组合路径检查、stat 目录校验、参数构造、进程执行及解析，异步边界检查 signal，复用 Registry 和 defineTool。真实临时目录集成 Playground 31/31，128.96ms，覆盖扩展名、敏感文件、大小边界、链接、路径穿越、取消、Registry。累计 Playground 97/97（学习者本地报告）。

## Task 4：真实 Agent 验收

注册 search_code，更新 System Prompt，鼓励先定位再阅读，基于源码回答并尊重截断标志及权限。真实 CLI 日志显示：

| 场景 | 观察 |
|---|---|
| 搜索 src/core 中 AbortSignal | 两个文件、四条匹配，未截断 |
| Ctrl+C 调用链分析 | list_directory、search_code、read_file 协作，追踪 CLI 至 withTimeout、Registry、spawn |
| import 查询 maxResults=2 | 正确解释结果不完整并建议缩小范围 |
| tests 越界 | 第一次失败，模型主动改为 src，三轮完成 |
| 任务取消 | Task cancelled，历史检查与恢复任务通过（学习者报告） |

早期终端日志被截断，部分过程由 /history 重建。取消不证明发生于 rg 执行中。上下文估算相邻迭代 25642 → 7186，removedTurns=2；两次输入内容不同，不是精确裁剪量。真实场景主要目标已验证。

## 正式测试与收尾

新增 tests/utils/ripgrep.test.ts（Mock 子进程、事件竞态、输出限制、取消、UTF-8）及 tests/tools/search-code.test.ts（Schema、参数、解析、真实临时路径与 Mock rg 的组合测试）。已提交 GitHub；学习者本地报告：15 个测试文件、351/351 通过（新增 67，其中 search-code 48、ripgrep 19），386ms；覆盖率运行 444ms，同样 351/351；Statements 93.27%、Branches 89.05%、Functions 94.52%、Lines 93.15%，含 helper；npm run typecheck 通过（src 范围）。 Playground 与正式测试分别统计。AGENTS.md 增加 Playground 单块可复制、独立断言、✅/❌、失败详情、汇总及严格 TS 兼容规范。

| 模块 | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| All files | 93.27% | 89.05% | 94.52% | 93.15% |
| search-code.ts | 100% | 100% | 100% | 100% |
| ripgrep.ts | 98.14% | 96.55% | 100% | 98.14% |

ripgrep 第 61 行未覆盖；无需刻意追求 100%。类型检查不包含 tests，覆盖率包含 helper。LLMClient 覆盖仍偏低（12/0/25/12）。

## 技术债

先缓冲后解析，宽泛搜索可能在截断前超限；kill 是发送信号而非确认退出；解码后字节计数不保证任意原始字节精确；文件过滤并非生产沙箱；Playground 搜索噪声、缺少分页及按行读取、日志过长、完整历史增长。后续可研究流式解析、提前停止、检索质量及可观测性，不在 Day 7 追加功能。

下一阶段 Day 8：Agent Orchestration（LangGraph），本地正式回归及类型检查已通过，Day 7 结束。

## 面试前加餐

同日另行开展 MCP & Skills 基础实践，未改变 Day 7 原有验收记录和课程编号。详见 [Day 7 Bonus](day07-bonus.md)。
