# Day 1 — LLM 对话引擎

## 目标与成果

从零搭建 TypeScript/Node.js CLI，对接 OpenAI 兼容模型，支持多轮对话与纯文本流式输出。

- `LLMClient` 封装模型配置、普通请求和流式请求。
- `ChatSession` 管理 system/user/assistant 历史，提供 `send()`、`streamSend()`、`getHistory()`、`clear()`。
- 使用 AsyncGenerator 逐块传递模型内容，CLI 负责输出及 `/exit`、`/clear`、`/history` 交互。
- 使用临时上下文，正常结束后统一提交；请求失败或流未被完整消费时不提交本轮历史。
- `getHistory()` 使用 `structuredClone()` 返回独立副本，`clear()` 保留 System Prompt。

## 学习重点

- Node.js ESM、TypeScript 模块解析与类型擦除；处理 ts-node/tsc 相关配置问题，采用 tsx 执行。
- AsyncGenerator 的惰性执行、`for await...of`、提前退出时的清理，以及流式累积完整文本。
- CLI 在 `finally` 中关闭 readline，模型层不直接依赖 stdout。
- API Key、Base URL、Model 通过环境变量与构造函数注入，真实 `.env` 不提交 Git。

## 复盘

会话状态与模型通信是独立职责；流式输出不是多轮 Agent 决策。下一步需要让模型返回结构化工具调用，而不只是文本。

## 验证边界

本日记录根据原 README 和学习记录整理；没有独立的 Day 1 自动化测试报告，不补造测试数据。
