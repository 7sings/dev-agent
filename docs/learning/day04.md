# Day 4 — Tool Schema 与 Zod

日期：2026-11-28

## Task 1：运行时校验

原工具分别维护 JSON Schema、手写参数校验与 TypeScript 类型，容易不一致。引入 Zod 4，使用 strictObject 拒绝额外属性；普通 object 默认移除额外属性。parse 失败抛异常，safeParse 返回可辨识联合类型。通过 8 个路径参数实验验证空白、缺字段、额外字段与类型错误；合法尾部空格保留，不直接 trim 路径。

## Task 2：JSON Schema 转换

完成三个实验：refine 的任意函数逻辑不会通用地转换成 JSON Schema；regex(/\\S/) 可表达非空白约束且不修改原值，describe 提供语义描述；比较 object 与 strictObject 在 input 模式下的 additionalProperties。使用 z.toJSONSchema(schema, { io: 'input' }) 描述模型输入，而非解析后的输出。转换并不能替代运行时校验。

## Task 3：defineTool 工厂函数

新增 src/tools/define-tool.ts。ToolDefinition<TSchema extends z.ZodObject> 捕获具体 Schema，z.output<TSchema> 提取解析后的参数类型；z.infer 等价于 z.output，z.input 描述输入侧静态类型。复习 typeof、keyof、extends、infer、in、as 及上下文类型推导。

创建工具时生成 JSON Schema 并构造原有 Tool 协议；执行时通过闭包包装原始业务函数，先 parse 再调用 definition.execute。初版直接返回原函数会绕过校验；随后补充包装，并使用 async 保证校验错误以 rejected Promise 传播。调用 definition.execute 保留方法接收者。Registry 和 AgentRuntime 接口不变。

Echo Playground：11/11 场景通过，3 个合法参数进入业务函数，8 个非法参数被拒绝；生成 integer、minimum、maximum、required、additionalProperties 等正确约束。

## Task 4：迁移已有工具

get_current_time、list_directory、read_file 均改用 defineTool、strictObject、非空白正则与 describe。删除重复的手写参数校验；保留 Intl 时区语义校验、SafePath、敏感文件检查、扩展名白名单、普通文件及 64 KiB 限制、目录映射与业务异常处理。额外属性及空白参数提前拒绝是本次明确的行为变化。

## Task 5：测试与真实模型验证

新增 tests/tools/defineTool.test.ts，覆盖协议生成、类型推导、合法与非法参数、业务执行次数、异步错误、默认值、业务异常和 Registry 集成。原工具测试将参数异常断言适配为 ZodError，保留业务权限测试。

本地报告：8 个测试文件、143/143 通过，260ms；npm run typecheck 通过。相比 Day 3 增加 34 个用例。

| 模块 | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| All files | 76.04% | 70.31% | 79.31% | 75.60% |
| define-tool | 100% | 100% | 100% | 100% |
| get-current-time | 100% | 100% | 100% | 100% |
| list-directory | 100% | 50% | 100% | 100% |
| read-file | 90.47% | 76.92% | 100% | 90.47% |

覆盖率含测试 helper；删除已覆盖的手写分支改变统计分母，下降原因尚未逐分支核实，不以覆盖率证明安全性。

| 真实 DeepSeek 场景 | 模型轮数 | 工具调用数 | 结果 |
|---|---:|---:|---|
| 上海时间 | 2 | 1 | 成功 |
| 分析 src/core | 3 | 4 | 列目录并读取三个文件，生成分析 |
| 根目录 .env | 2 | 1 | 权限拒绝 |

模型虽正确解释拒绝原因，却错误建议列出项目根目录；工具权限仍由程序控制。跨文件任务轮数减少不能归因于 Zod，模型读取范围不同。

## 核心复盘

单一 Schema 统一静态类型、模型协议和运行时校验，但三者不完全等价。工厂函数、泛型、闭包与函数包装共同形成对外统一、对内类型安全的工具接口。权限校验仍独立于参数校验。当前工厂仅使用同步 parse；异步校验及更复杂的 Schema 转换留待后续需求。

代码及测试已提交 GitHub main（b7a69c5），本地未提交状态不可见。下一日：Context Management。
