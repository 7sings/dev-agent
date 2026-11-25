# Dev Agent

基于 TypeScript 和 Node.js 从零构建的 AI 研发效能 Agent。

本项目采用渐进式开发方式，从基础 LLM 对话引擎出发，逐步实现工具调用、Agent Loop、任务编排、MCP、Skills、上下文管理及生产级 Agent 工程化能力。

## Features

### 已实现

- [x] LLM API 封装
- [x] OpenAI 兼容模型接入，支持 DeepSeek 等模型供应商
- [x] 多轮对话与上下文管理
- [x] CLI 终端交互
- [x] 基于 AsyncGenerator 的流式输出
- [x] 会话状态一致性管理
- [x] 分层异常处理与资源释放

### Roadmap

- [ ] Function Calling
- [ ] Tool Registry
- [ ] Agent Loop
- [ ] Tool Schema 与参数校验
- [ ] Context Management
- [ ] LangGraph 工作流编排
- [ ] Checkpoint 与任务恢复
- [ ] Human-in-the-loop
- [ ] MCP Server / Client
- [ ] Skills 集成
- [ ] RAG
- [ ] Agent Evaluation
- [ ] Tracing 与可观测性
- [ ] Token 与成本管理

## Tech Stack

| Technology | Purpose |
|---|---|
| TypeScript | 类型系统与应用开发 |
| Node.js | JavaScript 运行时 |
| tsx | TypeScript 代码执行 |
| OpenAI SDK | 模型 API 调用 |
| DeepSeek | LLM Provider |
| dotenv | 环境变量管理 |
| readline | CLI 交互 |
| AsyncGenerator | 流式数据传递 |

## Project Structure

```text
dev-agent/
├── src/
│   ├── core/
│   │   ├── llm.ts          # 模型调用层
│   │   └── session.ts      # 会话管理层
│   ├── types.ts            # 公共类型定义
│   └── index.ts            # CLI 入口
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

## Architecture

```mermaid
flowchart TD
    A["CLI / Presentation Layer"]
    B["ChatSession / Session Layer"]
    C["LLMClient / Model Layer"]
    D["LLM Provider"]

    A -->|User Input| B
    B -->|Messages| C
    C -->|API Request| D
    D -->|SSE Stream| C
    C -->|AsyncGenerator| B
    B -->|Text Chunks| A
```

### LLMClient

负责模型调用与供应商适配：

- 通过构造函数注入 apiKey、baseURL 和 model。
- 封装模型 API 请求与响应解析。
- 支持普通响应与流式响应。
- 不维护会话状态，不依赖具体展示方式。

### ChatSession

负责会话状态与上下文管理：

- 维护 System、User 和 Assistant 消息。
- 构造模型请求上下文。
- 累积流式文本并转发给调用方。
- 在模型调用成功后提交完整会话状态。
- 通过 structuredClone 避免内部状态被外部修改。

### CLI

负责用户交互与应用生命周期管理：

- 读取用户输入。
- 解析终端命令。
- 消费并展示流式响应。
- 捕获模型调用异常。
- 管理 readline 资源释放。

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

```bash
cp .env.example .env
```

Configure your LLM provider:

```env
LLM_API_KEY=your_api_key
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=your_model_id
```

本项目通过 OpenAI 兼容协议接入模型服务。切换兼容的模型供应商时，只需调整环境变量。

**注意：不要将包含真实 API Key 的 .env 文件提交到 Git 仓库。**

### 3. Run

```bash
npx tsx src/index.ts
```

### 4. Type Check

```bash
npx tsc --noEmit
```

## CLI Commands

| Command | Description |
|---|---|
| /history | 查看当前会话历史 |
| /clear | 清空会话历史，保留 System Prompt |
| /exit | 退出程序 |

## Design Decisions

### 1. Separation of Concerns

将模型调用、会话管理和用户交互拆分为独立模块，降低模块之间的耦合，为后续 Agent Runtime 的扩展提供基础。

### 2. Provider Independence

通过依赖注入传递模型配置，避免业务逻辑直接依赖特定模型供应商。

当前适配范围为支持 OpenAI Chat Completions 兼容协议的模型服务。

### 3. State Consistency

采用临时上下文与成功后提交的状态管理策略：

```text
Current State
      ↓
Build Temporary Context
      ↓
Execute LLM Request
      ↓
Success → Commit State
Failure → Preserve Original State
```

避免请求失败导致重复消息、无效消息以及会话上下文污染。

### 4. Streaming Abstraction

使用 AsyncGenerator 作为流式数据传递接口：

```text
LLM Provider
    ↓ SSE
OpenAI SDK
    ↓ AsyncIterator
LLMClient.streamChat()
    ↓ AsyncGenerator
ChatSession.streamSend()
    ↓ AsyncGenerator
CLI
```

模型调用层与会话层不直接依赖终端输出，使流式接口能够在未来复用于 Web UI、HTTP SSE 服务等场景。

### 5. Error Handling

采用分层异常处理策略：

- LLMClient：识别无效响应并传播异常。
- ChatSession：保证会话状态一致性。
- CLI：捕获异常并向用户反馈。

避免重复实现 SDK 已提供的重试机制。

## Development Progress

### Phase 1 — Agent Fundamentals

#### Day 1 — LLM Chat Engine

Status: Completed

- 实现模型调用层与供应商配置注入。
- 实现多轮对话及上下文管理。
- 实现 CLI 交互与资源释放。
- 实现基于 AsyncGenerator 的流式输出。
- 研究 TypeScript 模块解析、Node.js 原生类型擦除及 tsx 执行机制。

#### Day 2 — Function Calling

Status: Pending

- Tool Schema
- Tool Registry
- Function Calling
- Tool Execution

#### Day 3 — Agent Loop

Status: Pending

### Phase 2 — Agent Orchestration

LangGraph、状态管理、条件路由、任务恢复与人工审批。

### Phase 3 — Agent Capabilities

MCP、Skills、RAG 与 Context Engineering。

### Phase 4 — Production Engineering

Evaluation、Tracing、可靠性、成本控制与部署。

## Current Limitations

- 当前仅支持纯文本对话，尚未实现工具调用。
- 会话历史存储于内存中，暂不支持持久化。
- 当前会话管理以串行请求为前提，尚未实现并发控制。
- 暂未实现上下文截断与 Token 预算管理。
- 暂未实现主动取消模型请求。
- 异常场景与流式中断仍需补充自动化测试。

## Project Goals

本项目不仅关注 Agent 功能的实现，更关注其背后的工程设计：

- Understand the fundamentals.
- Build before abstracting.
- Prefer simplicity over unnecessary complexity.
- Make AI systems reliable, maintainable and observable.