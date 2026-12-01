# 28 天 Agent Engineering 学习路线

目标：以 TypeScript / Node.js 为主，从零理解 Agent Runtime，逐步掌握团队级研发效能 Agent 的设计与工程化。每日约 3 小时，结合实现、测试和复盘，按实际情况调整。

## 第一周：Agent 基础（Day 1–7）

| 天数 | 主题 | 目标 | 状态 |
|---|---|---|---|
| 1 | LLM Chat Engine | SDK 封装、CLI、会话、流式文本 | 完成 |
| 2 | Function Calling | 工具协议、Registry、结构化响应、测试 | 完成 |
| 3 | Agent Loop | Runtime、迭代预算、错误反馈、只读文件工具 | 完成 |
| 4 | Tool Schema & Zod | 运行时参数校验、类型推导、工具定义复用 | 完成 |
| 5 | Context Management | Token 预算、滑动窗口及上下文管理 | 完成 |
| 6 | Reliability | 超时、取消、重试及可靠性边界 | 完成 |
| 7 | Integrated Practice | ripgrep 代码搜索、整合第一周能力、真实 Agent 验收 | 核心完成，正式回归待运行 |

## 第二周：Agent Orchestration（Day 8–14）

以 LangGraph 为主，学习状态管理、工作流、条件路由、Checkpoint、恢复与 Human-in-the-loop。具体逐日安排在进入本阶段时确定。

## 第三周：Agent Capabilities（Day 15–21）

MCP Server/Client、Skills、RAG、Context Engineering；重点理解如何将能力以可复用、安全的方式接入 Agent。具体逐日安排待定。

## 第四周：Production Engineering（Day 22–28）

Evaluation、Tracing、可观测性、成本与 Token 管理、并发、可靠性、部署及最终项目整合。具体逐日安排待定。

## 实践原则

先手写关键机制，再使用框架；核心实现由学习者编写，AI 辅助评审及测试。最终项目为 AI 研发效能 Agent，优先关注真实任务、可验证结果与权限控制，而非单纯堆叠功能。
