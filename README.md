# Dev Agent

基于 TypeScript 和 Node.js 从零构建的 AI 研发效能 Agent。

本项目采用渐进式开发方式，从基础 LLM 对话引擎出发，逐步实现工具调用、Agent Loop、任务编排、MCP、Skills、上下文管理及生产级 Agent 工程化能力。

**Current Progress: Day 2 / 28**

## Features

### 已实现

- [x] LLM API 封装
- [x] OpenAI 兼容模型接入
- [x] 多轮对话与上下文管理
- [x] CLI 终端交互
- [x] 基于 AsyncGenerator 的流式文本输出
- [x] Function Calling
- [x] Tool Schema 定义
- [x] Tool Registry 工具注册中心
- [x] 工具参数基础运行时校验
- [x] 单批次多工具调用
- [x] 结构化模型响应
- [x] 会话状态一致性管理
- [x] 分层异常处理
- [x] Vitest 自动化单元测试
- [x] V8 测试覆盖率统计

### Roadmap

- [ ] Agent Loop
- [ ] Streaming Function Calling
- [ ] Zod 参数校验
- [ ] 工具执行超时与重试
- [ ] Token Budget
- [ ] Context Compaction
- [ ] 会话持久化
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
| OpenAI SDK | 模型 API 调用与协议类型 |
| DeepSeek | LLM Provider |
| dotenv | 环境变量管理 |
| readline | CLI 交互 |
| AsyncGenerator | 流式数据传递 |
| JSON Schema | 工具参数描述 |
| Vitest | 自动化单元测试 |
| V8 Coverage | 测试覆盖率统计 |

## Project Structure

```text
dev-agent/
├── src/
│   ├── core/
│   │   ├── llm.ts
│   │   └── session.ts
│   ├── tools/
│   │   ├── types.ts
│   │   ├── registry.ts
│   │   └── get-current-time.ts
│   ├── playground/
│   │   └── function-calling.ts
│   ├── types.ts
│   └── index.ts
├── tests/
│   ├── core/
│   │   └── session.test.ts
│   └── tools/
│       ├── registry.test.ts
│       └── get-current-time.test.ts
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

## Architecture

```mermaid
flowchart TD
    CLI["CLI / Presentation Layer"]
    Session["ChatSession"]
    LLM["LLMClient"]
    Registry["ToolRegistry"]
    Provider["LLM Provider"]
    Tools["Local Tool Implementations"]

    CLI --> Session
    Session --> LLM
    Session --> Registry
    LLM --> Provider
    Registry --> Tools
```

### LLMClient

负责模型通信与响应解析，不维护会话状态，也不负责执行工具。

| Method | Description |
|---|---|
| complete() | 返回完整的结构化 assistant message |
| chat() | 返回纯文本响应 |
| streamChat() | 基于 AsyncGenerator 返回流式文本 |

通过构造函数注入 API Key、Base URL 和 Model，实现 OpenAI 兼容模型供应商的配置化接入。

### ChatSession

负责会话管理与工具调用协调。

| Method | Description |
|---|---|
| send() | 普通文本对话 |
| streamSend() | 流式文本对话 |
| sendWithTools() | 支持工具调用的对话 |
| getHistory() | 获取会话历史的独立副本 |
| clear() | 清空历史并保留 System Prompt |

使用临时上下文与成功后统一提交的策略，避免模型请求失败或工具执行失败造成会话状态污染。

### ToolRegistry

负责工具注册、查询、Schema 收集与工具执行。

| Method | Description |
|---|---|
| register() | 注册工具并检查名称冲突 |
| get() | 根据名称查询工具 |
| getSchemas() | 获取已注册工具的 Schema |
| execute() | 动态执行指定工具 |

新增工具无需修改核心分发逻辑。

## Function Calling

LLM 负责工具选择与参数生成，应用程序负责参数校验、工具执行以及结果反馈。

```mermaid
sequenceDiagram
    participant U as User
    participant S as ChatSession
    participant L as LLMClient
    participant R as ToolRegistry

    U->>S: User Input
    S->>L: Messages + Tool Schemas
    L-->>S: Assistant Message / Tool Calls

    alt Text Response
        S->>S: Commit History
        S-->>U: Text Response
    else Tool Calls
        loop Each Tool Call
            S->>R: Execute Tool
            R-->>S: Tool Result
        end

        S->>L: Messages + Tool Results
        L-->>S: Final Assistant Message
        S->>S: Validate and Commit History
        S-->>U: Final Response
    end
```

当前版本支持一次工具调用批次，其中可以包含多个工具调用请求。

连续多轮工具调用将在 Agent Loop 阶段实现。

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

```bash
cp .env.example .env
```

配置模型供应商：

```env
LLM_API_KEY=your_api_key
LLM_BASE_URL=https://api.deepseek.com
LLM_MODEL=your_model_id
```

本项目通过 OpenAI 兼容协议接入模型服务。

不同供应商的扩展字段、工具调用能力及推理模式可能存在差异。

**不要将包含真实 API Key 的 .env 文件提交到 Git 仓库。**

### 3. Run

```bash
npx tsx src/index.ts
```

### 4. Function Calling Playground

```bash
npx tsx src/playground/function-calling.ts
```

独立验证模型决策、本地工具执行及工具结果反馈流程。

### 5. Type Check

```bash
npx tsc --noEmit
```

## CLI Commands

| Command | Description |
|---|---|
| /history | 查看当前会话历史 |
| /clear | 清空会话历史，保留 System Prompt |
| /exit | 退出程序 |

## Available Tools

| Tool | Description |
|---|---|
| get_current_time | 获取指定时区的当前时间 |

示例参数：

```json
{
  "timezone": "Asia/Shanghai"
}
```

## Extending Tools

每个工具由三个部分组成：

- name：工具唯一标识。
- schema：提供给模型的工具描述。
- execute：实际执行逻辑与参数校验。

例如：

```typescript
import type { Tool } from './types.js';

export const echoTool: Tool = {
    name: 'echo',

    schema: {
        type: 'function',
        function: {
            name: 'echo',
            description: 'Return the provided text',
            parameters: {
                type: 'object',
                properties: {
                    text: {
                        type: 'string',
                    },
                },
                required: ['text'],
                additionalProperties: false,
            },
        },
    },

    async execute(args: unknown): Promise<unknown> {
        if (
            typeof args !== 'object' ||
            args === null ||
            !('text' in args) ||
            typeof args.text !== 'string'
        ) {
            throw new Error('Invalid arguments');
        }

        return args.text;
    },
};
```

注册工具：

```typescript
registry.register(echoTool);
```

Registry 自动收集工具 Schema，并根据模型返回的工具名称执行对应实现。

## Testing

使用 Vitest 进行单元测试，通过 Mock 隔离模型服务及其他外部依赖。

### Run Tests

```bash
npm test
```

### Watch Mode

```bash
npm run test:watch
```

### Coverage

```bash
npm run test:coverage
```

### Test Results

Day 2 测试快照：

| Module | Tests | Status |
|---|---:|---|
| ChatSession | 4 | Passed |
| ToolRegistry | 9 | Passed |
| getCurrentTimeTool | 19 | Passed |
| Total | 32 | Passed |

### Coverage Report

2026-11-26 实际测试结果：

| Module | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| All files | 55.55% | 59.45% | 64.70% | 55.05% |
| LLMClient | 12.00% | 0.00% | 25.00% | 12.00% |
| ChatSession | 59.09% | 64.28% | 50.00% | 59.09% |
| ToolRegistry | 100% | 100% | 100% | 100% |
| getCurrentTimeTool | 100% | 100% | 100% | 100% |

### Testing Strategy

- 使用 Mock 和 Spy 隔离外部依赖。
- 使用 Test Factory 减少重复测试数据。
- 使用 Fake Timers 控制系统时间。
- 使用参数化测试验证边界条件。
- 使用故障注入验证异常情况下的会话状态一致性。
- 优先覆盖关键业务行为，而非单纯追求覆盖率数字。

单元测试无需真实模型 API 请求。

## Design Decisions

### 1. Separation of Concerns

将模型调用、会话管理、工具注册和用户交互拆分为独立模块。

LLMClient 不负责工具执行，ToolRegistry 不负责模型调用，ChatSession 负责当前阶段的执行协调。

### 2. Provider Configuration

通过依赖注入传递模型配置。

当前直接复用 OpenAI SDK 协议类型，优先降低实现复杂度，暂不引入额外的供应商适配层。

### 3. Extensible Tool Architecture

通过统一 Tool 接口及 Map 注册中心，实现工具描述与执行逻辑的统一管理。

遵循开闭原则：新增工具时，无需修改核心分发逻辑。

### 4. Trust Boundary

模型生成的工具参数属于不可信输入。

TypeScript 类型与 JSON Schema 描述不能替代运行时校验。工具执行前需要验证参数结构、类型及业务语义。

### 5. State Consistency

采用临时上下文与成功后统一提交的策略。

```text
Current State
      |
Build Temporary Context
      |
Execute LLM Request
      |
Execute Tools (if needed)
      |
Generate Final Response
      |
Validate Response
      |
      +-- Success: Commit State
      |
      +-- Failure: Preserve Original State
```

在串行调用条件下，避免失败请求导致历史消息污染。

该策略仅保证内存中的会话状态一致性，不保证外部工具副作用的回滚。

### 6. Streaming Abstraction

使用 AsyncGenerator 作为流式数据传递接口：

```text
LLM Provider
    |
OpenAI SDK
    |
LLMClient.streamChat()
    |
ChatSession.streamSend()
    |
CLI
```

模型调用层与会话层不直接依赖终端输出。

当前仅支持纯文本流式响应，尚未实现流式工具调用。

### 7. Error Handling

采用分层异常处理策略：

- LLMClient：响应校验与异常传播。
- ToolRegistry：工具寻址与执行异常传播。
- Tool：具体参数校验与业务执行。
- ChatSession：会话状态一致性。
- CLI：异常反馈与交互生命周期管理。

### 8. Testability

通过依赖注入与模块解耦，使核心逻辑可以独立测试。

使用可控的模型响应、工具结果及异常模拟，验证 Agent 执行流程，而不依赖真实 LLM 输出的随机性。

## Development Progress

### Phase 1 — Agent Fundamentals

#### Day 1 — LLM Chat Engine

Status: Completed

- 实现 LLMClient 基础模型调用。
- 实现 ChatSession 多轮对话管理。
- 实现 CLI 交互与资源释放。
- 实现基于 AsyncGenerator 的流式文本输出。
- 实现会话状态一致性管理。
- 学习 TypeScript 模块解析、Node.js 原生类型擦除及 tsx 执行机制。

#### Day 2 — Function Calling

Status: Completed

- 理解 Function Calling 协议。
- 实现真实模型工具调用实验。
- 实现 Tool Schema 与 Tool Registry。
- 实现统一 Tool 接口及基础参数校验。
- 实现 get_current_time 工具。
- 重构 LLMClient，支持结构化模型响应。
- 实现 ChatSession.sendWithTools()。
- 支持单批次多工具调用。
- 建立 Vitest 自动化测试体系。
- 完成 32 个单元测试并通过全部测试。
- 引入 V8 测试覆盖率统计。

#### Day 3 — Agent Loop

Status: Pending

- 抽取独立 Agent Runtime。
- 实现多轮工具调用循环。
- 实现任务结束条件。
- 实现最大执行步数限制。
- 处理工具执行错误与模型反馈。

#### Upcoming

- Day 4: Tool Schema & Runtime Validation
- Day 5: Context Management & Token Budget
- Day 6: Reliability & Error Recovery
- Day 7: Integrated Agent Practice

### Phase 2 — Agent Orchestration

LangGraph、状态管理、条件路由、任务恢复与人工审批。

### Phase 3 — Agent Capabilities

MCP、Skills、RAG 与 Context Engineering。

### Phase 4 — Production Engineering

Evaluation、Tracing、可靠性、成本控制与部署。

## Current Limitations

- 当前仅支持单批次工具调用，尚未实现 Agent Loop。
- 尚未实现 Streaming Function Calling。
- 工具参数校验尚未完全覆盖 JSON Schema 约束。
- 尚未实现工具权限、超时及取消机制。
- 工具异常暂时直接向上传播，尚未反馈给模型进行自主修正。
- 会话历史存储于内存中，暂不支持持久化。
- 当前会话管理以串行请求为前提，尚未实现并发控制。
- 暂未实现上下文压缩与 Token 预算管理。
- 无法回滚已执行工具产生的外部副作用。
- LLMClient 与流式会话的测试覆盖仍需完善。
- 真实模型的完整 CLI 集成场景仍需进一步验证。

## Project Goals

本项目不仅关注 Agent 功能的实现，更关注其背后的工程设计。

- Understand the fundamentals.
- Build before abstracting.
- Prefer simplicity over unnecessary complexity.
- Separate model decisions from program execution.
- Treat model-generated input as untrusted.
- Make AI systems reliable, maintainable and observable.