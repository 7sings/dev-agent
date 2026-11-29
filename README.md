# Dev Agent

基于 TypeScript 和 Node.js 从零构建的 AI 研发效能 Agent。

本项目采用渐进式开发方式，从基础 LLM 对话引擎出发，逐步实现工具调用、Agent Loop、任务编排、MCP、Skills、上下文管理及生产级 Agent 工程化能力。

**当前进度：Day 5 / 28**

## 功能

### 已实现

- [x] LLM API 封装
- [x] OpenAI 兼容模型接入
- [x] 多轮对话与会话历史管理
- [x] 启发式 Token 估算、输入预算与完整轮次滑动窗口
- [x] 每轮 Agent 请求动态裁剪；完整历史与模型输入分离
- [x] CLI 终端交互
- [x] 基于 AsyncGenerator 的流式文本输出
- [x] Function Calling
- [x] Tool Schema 定义
- [x] Tool Registry 工具注册中心
- [x] Zod 运行时参数校验与 TypeScript 类型推导
- [x] defineTool 工厂函数与 JSON Schema 自动生成
- [x] 单批次多工具调用
- [x] 多轮 Agent Loop 与最大迭代次数限制
- [x] 独立 AgentRuntime 与执行统计
- [x] 结构化工具执行结果与错误反馈
- [x] 目录探索、文件读取与基础访问控制
- [x] 结构化模型响应
- [x] 会话状态一致性管理
- [x] 分层异常处理
- [x] Vitest 自动化单元测试
- [x] V8 测试覆盖率统计

### 后续计划

- [ ] Streaming Function Calling
- [ ] 工具执行超时与重试
- [ ] 真实 Tokenizer / Usage 校准与输出长度限制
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

## 技术栈

| 技术 | 用途 |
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
| Zod 4 | 参数校验、类型推导与 JSON Schema 生成 |
| Vitest | 自动化单元测试 |
| V8 Coverage | 测试覆盖率统计 |

## 项目结构

```text
dev-agent/
├── src/
│   ├── core/
│   │   ├── llm.ts
│   │   ├── session.ts
│   │   ├── agent.ts
│   │   ├── context-manager.ts
│   │   └── token-estimator.ts
│   ├── tools/
│   │   ├── types.ts
│   │   ├── registry.ts
│   │   ├── define-tool.ts
│   │   ├── get-current-time.ts
│   │   ├── list-directory.ts
│   │   └── read-file.ts
│   ├── utils/
│   │   └── safe-path.ts
│   ├── playground/
│   │   ├── function-calling.ts
│   │   └── zod.ts
│   ├── types.ts
│   └── index.ts
├── tests/
│   ├── core/
│   │   ├── session.test.ts
│   │   ├── agent.test.ts
│   │   ├── token-estimator.test.ts
│   │   ├── context-manager.test.ts
│   │   └── context-integration.test.ts
│   ├── tools/
│   │   ├── defineTool.test.ts
│   │   ├── registry.test.ts
│   │   ├── get-current-time.test.ts
│   │   ├── list-directory.test.ts
│   │   └── read-file.test.ts
│   ├── utils/
│   │   └── safe-path.test.ts
│   └── helpers/
│       └── workspace.ts
├── docs/
│   ├── roadmap.md
│   ├── progress.md
│   └── learning/
│       ├── day01.md
│       ├── day02.md
│       ├── day03.md
│       ├── day04.md
│       └── day05.md
├── AGENTS.md
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

## 架构设计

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
    Session --> Agent["AgentRuntime"]
    Agent --> LLM
    Agent --> Registry
    Session --> Context["ContextManager"]
    Agent --> Context
    Context --> Estimator["TokenEstimator"]
    LLM --> Provider
    Registry --> Tools
    Tools --> Validator["Zod 参数校验（defineTool 包装）"]
    Tools --> SafePath["SafePath（文件工具）"]
```

### LLMClient

负责模型通信与响应解析，不维护会话状态，也不负责执行工具。

| 方法 | 说明 |
|---|---|
| complete() | 返回完整的结构化 assistant message |
| chat() | 返回纯文本响应 |
| streamChat() | 基于 AsyncGenerator 返回流式文本 |

通过构造函数注入 API Key、Base URL 和 Model，实现 OpenAI 兼容模型供应商的配置化接入。

### ChatSession

负责会话管理与历史提交；工具调用协调委托给 AgentRuntime。

| 方法 | 说明 |
|---|---|
| send() | 普通文本对话 |
| streamSend() | 流式文本对话 |
| sendWithTools() | 支持工具调用的对话 |
| getHistory() | 获取会话历史的独立副本 |
| clear() | 清空历史并保留 System Prompt |

使用临时上下文与成功后统一提交的策略，在串行请求前提下，任务正常返回后提交历史；模型请求失败或迭代预算耗尽时不提交。已反馈给模型的工具错误可以随正常结束的任务一起提交。

### AgentRuntime

负责多轮模型请求、工具调用、结果反馈与终止控制，不直接维护会话状态。

| 方法 | 说明 |
|---|---|
| run(messages, options) | 返回最终文本、完整工作上下文及执行统计 |
| executeToolCall() | 内部方法，将单次工具调用转换为 tool message |

`maxIterations` 默认 10，限制模型决策轮数；`iterations` 记录实际轮数，`toolCalls` 记录已处理的工具调用（含失败）。工具按顺序执行，最后一轮仍可执行工具；若无最终文本则超限退出。

### ContextManager 与 TokenEstimator

`HeuristicTokenEstimator` 遍历 Unicode 码点：ASCII 权重 0.25，其他码点权重 1，向上取整；完整消息 JSON 序列化后另加 4 Tokens，工具数组整体序列化，空数组成本为 0。估算器通过接口注入。

`ContextManager.prepare(messages, tools?)` 先计算 `inputBudget = contextWindow - reservedOutputTokens - safetyMargin`，再扣除工具定义成本得到 `messageBudget`。保留开头的 system 消息和最后一个 user turn（含完整工具调用链），逆序选择可容纳的连续历史轮次；保护部分超限直接抛异常。返回裁剪消息、输入及消息/工具估算成本、移除轮次数。支持空历史和仅 system；分组不承担完整工具协议校验。

CLI 创建一个共享实例（32768 / 4096 / 2048），分别注入 AgentRuntime 与 ChatSession。该配置是本地教学预算，不是模型官方容量；输出预留尚未通过 API 强制限制。`send()`、`streamSend()` 各自准备请求消息，`sendWithTools()` 委托 AgentRuntime 每轮准备，不重复裁剪；完整历史只在任务成功后提交。

### ToolRegistry

负责工具注册、查询、Schema 收集与工具执行。

| 方法 | 说明 |
|---|---|
| register() | 注册工具并检查名称冲突 |
| get() | 根据名称查询工具 |
| getSchemas() | 获取已注册工具的 Schema |
| execute() | 动态执行指定工具 |

新增工具无需修改核心分发逻辑。

### defineTool

接收名称、描述、Zod 对象 Schema 和业务函数，创建符合原有 `Tool` 接口的对象。创建时使用 `z.toJSONSchema(parameters, { io: 'input' })` 生成模型参数协议；调用时通过 `parameters.parse(args)` 校验并将解析结果传给业务函数。`z.output<TSchema>` 为业务函数提供静态类型；异步包装使校验错误以 Promise rejection 传播。

## Agent Loop 与 Function Calling

LLM 负责工具选择与参数生成，Runtime 负责执行、结果反馈和预算控制。

```mermaid
sequenceDiagram
    participant U as User
    participant S as ChatSession
    participant A as AgentRuntime
    participant L as LLMClient
    participant R as ToolRegistry
    U->>S: 用户输入
    S->>A: 临时上下文
    loop 最大迭代次数内
        A->>A: prepare(完整工作历史, tools)
        A->>L: 裁剪后的 Messages + Tool Schemas
        L-->>A: Assistant Message
        alt 有 tool_calls
            loop 每个工具调用
                A->>R: 执行工具
                R-->>A: 结果或异常
                A->>A: 追加 tool message
            end
        else 最终文本
            A-->>S: AgentResult
            S->>S: 提交历史
            S-->>U: 最终回复
            Note over A,S: 正常结束循环
        end
    end
```

工具结果采用统一 JSON 协议：成功为 `{"success":true,"data":...}`，失败为 `{"success":false,"error":"..."}`，通过 `tool_call_id` 关联调用。普通工具错误反馈模型；LLM 请求失败、非法迭代配置、不支持的调用类型及预算耗尽直接终止。

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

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

### 3. 启动 CLI

```bash
npx tsx src/index.ts
```

### 4. Function Calling 实验

```bash
npx tsx src/playground/function-calling.ts
```

独立验证模型决策、本地工具执行及工具结果反馈流程。

### 5. 类型检查

```bash
npx tsc --noEmit
```

## CLI 命令

| 命令 | 说明 |
|---|---|
| /history | 查看当前会话历史 |
| /clear | 清空会话历史，保留 System Prompt |
| /exit | 退出程序 |

## 可用工具

| 工具 | 说明 |
|---|---|
| get_current_time | 获取指定时区的当前时间 |
| list_directory | 查看 src 内的目录结构 |
| read_file | 读取 src 内允许的 UTF-8 文本文件 |

示例参数：

```json
{
  "timezone": "Asia/Shanghai"
}
```

### 文件工具访问边界

路径相对于项目根目录，例如 `src/core/agent.ts`；CLI 应从项目根目录启动。通过 `resolve`、`relative` 与 `realpath` 校验逻辑路径及真实路径；拒绝空路径、绝对路径和越界符号链接。读取仅允许普通文件、指定扩展名及不超过 64 KiB 的内容，并拒绝常见敏感文件名。

这是可信本地工作区的基础控制，不是生产级沙箱；仍存在竞态及敏感信息识别不完整等风险。文件内容会进入模型上下文，不应将真实密钥交给工具。

## 扩展工具

推荐通过 `defineTool` 定义工具，名称、描述、参数规则与业务逻辑各自明确，无需手写 JSON Schema 或重复校验。

```typescript
import { z } from 'zod';
import { defineTool } from './define-tool.js';

export const echoTool = defineTool({
    name: 'echo',
    description: 'Return the provided text',
    parameters: z.strictObject({
        text: z.string().min(1).describe('Text to return'),
    }),
    async execute(args) {
        return args.text;
    },
});
```

注册工具：

```typescript
registry.register(echoTool);
```

Registry 自动收集工具 Schema，并根据模型返回的工具名称执行对应实现。

## 自动化测试

使用 Vitest 进行单元测试，通过 Mock 隔离模型服务及其他外部依赖。

### 运行测试

```bash
npm test
```

### 监听模式

```bash
npm run test:watch
```

### 覆盖率

```bash
npm run test:coverage
```

### 测试结果

Day 5 本地测试快照（2026-11-29）：11 个测试文件、226 个测试全部通过，耗时 318ms；`npm run typecheck` 通过（仅 src）。新增 83 个 Token 估算、上下文管理及集成测试；代码及测试版本 0859c4a。

### 覆盖率报告

| 模块 | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| All files | 89.06% | 83.47% | 89.74% | 88.88% |
| agent.ts | 97.61% | 90% | 100% | 97.56% |
| context-manager.ts | 100% | 100% | 100% | 100% |
| token-estimator.ts | 100% | 100% | 100% | 100% |
| llm.ts | 12% | 0% | 25% | 12% |
| session.ts | 96.55% | 100% | 85.71% | 96.55% |
| registry.ts | 100% | 100% | 100% | 100% |
| get-current-time.ts | 100% | 100% | 100% | 100% |
| define-tool.ts | 100% | 100% | 100% | 100% |
| list-directory.ts | 100% | 50% | 100% | 100% |
| read-file.ts | 90.47% | 76.92% | 100% | 90.47% |
| safe-path.ts | 100% | 100% | 100% | 100% |

整体报告包含测试辅助模块 `workspace.ts`。覆盖率不是正确性或安全性的证明。

### 测试策略

- 使用 Mock 和 Spy 隔离外部依赖。
- 使用 Test Factory 减少重复测试数据。
- 使用 Fake Timers 控制系统时间。
- 使用真实临时文件系统测试路径、符号链接和大小边界。
- 使用消息快照验证每轮模型请求的上下文；给 Mock 设置兜底行为避免意外网络请求。
- 使用参数化测试验证边界条件。
- 使用故障注入验证异常情况下的会话状态一致性。
- 注入固定成本估算器，验证连续窗口、每轮裁剪、预算超限阻止请求、流式提前退出及完整历史保留。
- 优先覆盖关键业务行为，而非单纯追求覆盖率数字。

单元测试无需真实模型 API 请求。

## 设计决策

### 1. 职责分离

将模型调用、会话管理、工具注册和用户交互拆分为独立模块。

LLMClient 不负责工具执行，ToolRegistry 不负责模型调用，ChatSession 负责会话状态，AgentRuntime 负责执行协调。

### 2. 模型供应商配置

通过依赖注入传递模型配置。

当前直接复用 OpenAI SDK 协议类型，优先降低实现复杂度，暂不引入额外的供应商适配层。

### 3. 可扩展工具架构

通过统一 Tool 接口及 Map 注册中心，实现工具描述与执行逻辑的统一管理。

遵循开闭原则：新增工具时，无需修改核心分发逻辑。

### 4. 信任边界

模型生成的工具参数属于不可信输入。三个内置工具使用严格 Zod 对象 Schema，拒绝额外属性及空白字符串；权限与业务约束仍由程序执行。

TypeScript 类型与 JSON Schema 描述不能替代运行时校验。工具执行前需要验证参数结构、类型及业务语义。

### 5. 状态一致性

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

### 6. 流式抽象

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

### 7. 异常处理

采用分层异常处理策略：

- LLMClient：响应校验与异常传播。
- ToolRegistry：工具寻址与执行异常传播。
- Tool：具体参数校验与业务执行。
- AgentRuntime：工具异常反馈与迭代控制。
- ChatSession：会话状态一致性。
- CLI：异常反馈与交互生命周期管理。

### 8. 可测试性

通过依赖注入与模块解耦，使核心逻辑可以独立测试。

使用可控的模型响应、工具结果及异常模拟，验证 Agent 执行流程，而不依赖真实 LLM 输出的随机性。

## 开发进度

| 阶段 | 状态 | 记录 |
|---|---|---|
| Day 1：LLM 对话引擎 | 完成 | [学习日记](docs/learning/day01.md) |
| Day 2：Function Calling | 完成 | [学习日记](docs/learning/day02.md) |
| Day 3：Agent Loop | 完成 | [学习日记](docs/learning/day03.md) |
| Day 4：Tool Schema 与 Zod | 完成 | [学习日记](docs/learning/day04.md) |
| Day 5：Context Management | 完成 | [学习日记](docs/learning/day05.md) |
| Day 6：Reliability | 下一步 | [课程路线](docs/roadmap.md) |

Day 5 真实 DeepSeek CLI 验证自我介绍（1 轮/0 工具）、时间查询（2 轮/1 工具）、五个核心源码分析（3 轮/6 工具）。六次请求的估算输入为 353、774、908、989、1200、7067 Tokens，均未触发历史裁剪；实际裁剪和超限行为已由 Mock 集成测试验证。Day 4 已验证根目录 `.env` 访问拒绝；真实自主纠错尚待验证。

更多信息：[完整学习路线](docs/roadmap.md) · [当前交接状态](docs/progress.md)。

## 当前局限

- Agent Loop 使用非流式模型请求，工具串行执行。
- 尚未实现 Streaming Function Calling。
- 自定义 Zod refine 约束不一定能导出至 JSON Schema；当前工厂采用同步解析，尚不支持异步校验。模型对工具权限的理解仍可能有误。
- 已有基础文件访问控制，尚无生产级权限沙箱、工具超时及取消机制。
- 工具错误反馈已实现，真实模型的可修复错误自主恢复仍需验证。
- 会话历史存储于内存中，暂不支持持久化。
- 当前会话管理以串行请求为前提，尚未实现并发控制。
- 已有启发式输入预算与滑动窗口；估算不是模型真实 Token 上界，未限制 API 输出长度，尚无上下文压缩或当前长任务降级策略。
- 完整内存历史仍持续增长；消息分组不验证每个 tool_call_id 的协议完整性。
- 无法回滚已执行工具产生的外部副作用。
- LLMClient 测试覆盖仍偏低；源码类型检查不包含 tests，覆盖率统计包含 helper。
- 尚未实现模型输出自动验证；真实 CLI 尚未触发历史裁剪，普通及流式链路由 Mock 测试验证。

## 项目目标

本项目不仅关注 Agent 功能的实现，更关注其背后的工程设计。

- 理解底层原理，先实现再抽象。
- 保持简单，避免不必要的复杂度。
- 分离模型决策与程序执行，将模型输入视为不可信。
- 让 AI 系统可靠、可维护、可观测。
