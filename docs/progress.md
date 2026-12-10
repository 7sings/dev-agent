# 当前学习状态（交接快照）

更新日期：2026-12-10。Day 1–15 主体完成；Day 15 MCP Engineering 完成。学习者本地全量 26 文件、566/566 通过，真实 stdio 取消实验 5/5，typecheck 据学习者确认通过。下一课 Day 16 Skills Engineering。详细历史见 [学习日记](learning/day15.md) 和 [路线](roadmap.md)。

## Day 15 最新实现

- `src/mcp/client.ts`：allowedTools 默认 []，拒绝空白/重复/非字符串名称；保留原始名称。配置不传入 StdioClientTransport。connectMcp 失败尝试关闭 Client。
- `mcp.json`：project-info 白名单 get_project_info；filesystem 白名单 read_text_file、list_directory、search_files、get_file_info。空白名单不 listTools，但仍建立连接；工具授权不等于进程沙箱。
- `src/mcp/adapter.ts`：registerMcpTools(client, registry, serverName, allowedTools)；SDK listTools() 自动聚合分页（本地类型注释默认 64 页上限）；原始名称精确匹配、缺失快速失败；最终名称匹配 /^[a-zA-Z0-9_-]{1,64}$/。构造 Tool 后调用 registry.registerBatch；callTool(params, {signal})，RPC 前后及 catch 检查取消，保留原始 reason，未取消则保留 RPC 异常，isError 转异常。仅验证参数对象，具体参数由 Server 校验。
- `src/tools/registry.ts`：registerBatch 先校验已有冲突、批次重复及 Schema 名称一致性，再同步写 Map；register 复用；getTools 返回独立数组但保留对象引用；unregister 返回 boolean。
- `src/mcp/manager.ts`：idle/initializing/ready/closing。第一个 await 前设置状态；所有 Server 共享 stagingRegistry，全部成功后一次 registerBatch 提交；失败关闭已连接 Client、恢复 idle。重复/并发 initialize 拒绝；初始化期间 close 拒绝；close 共享清理任务，先按对象引用注销归属工具，再 allSettled 关闭 Client 并清理引用。关闭失败目前不追踪，未实现自动重连及运行中调用 drain。
- `src/playground/mcp-cancel-server.ts`、`mcp-cancel-test.ts`：真实 stdio 自研 Server，slow_task 使用 ctx.mcpReq.signal 和可取消定时器，get_status 记录计数。确认任务开始后取消，验证 Client 原始 reason、Server 停止、连接复用与 AbortSignal.timeout。最终 5/5、Client 本地取消延迟 0.16ms；Case 03 打印 1/0/1，Case 05 增量断言后为 2/0/2。SDK 自身 timeout 参数未独立测试。

## 最新验证

| 模块 | 学习者本地报告 |
|---|---|
| 全量 Vitest | 26 文件、566/566 |
| Adapter | 38/38 |
| Manager | 31/31 |
| Registry Batch | 16/16 |
| 真实 stdio 取消 | 5/5 |
| TypeScript | 通过（学习者确认） |

专项包含在全量测试中（Playground 除外），不重复累计。AI 未独立运行或重测覆盖率。远程源码已核对上述核心实现；原第三方 MCP 集成 Playground 今日未单独提供新日志。Day 14 本地 501 passed / 1 skipped（502）；今日全量无 skip，但尚未核实 LangGraph #3553 是否已使用正式发版修复或本地补丁，远程 Case 08 仍含 DEBUG 日志。保留依赖核对及清理事项，不宣称上游已验证解决。

## 当前基础架构

- LLMClient 提供 complete/chat/streamChat；ChatSession 保存完整历史、成功后提交，AgentRunner 统一 legacy/Graph Runtime，CLI 默认 legacy，AGENT_RUNTIME 可切换。Graph Runtime 无正式 Checkpoint。
- 公共 agent-support 与 reliability：模型 retry(withTimeout)，SDK maxRetries=0；工具 withTimeout 不自动重试；全局取消向上传播，普通工具错误反馈模型。默认 maxIterations=10、llmTimeoutMs=60000（CLI 180000）、llmMaxRetries=2、toolTimeoutMs=10000。
- ContextManager 共享启发式估算器，配置 32768/4096/2048；保护 system 与完整当前 turn，保留可容纳的连续历史后缀，保护部分超限直接失败。Day 10 真实 Review 当前轮工具链超预算，待 Day 20 优化。
- 内置文件工具使用 SafePath、扩展名及敏感文件名限制，64 KiB 读取限制；ripgrep 字面量搜索、结果截断、子进程输出预算与 Signal。不是生产沙箱。
- Skills 当前为项目 skills 一级目录发现，gray-matter + Zod 解析 name/description，CLI 注入元数据，load_skill 按需加载正文；尚无多目录、用户 Skill、动态目录刷新。发现阶段读取整个文件，但正文不预先注入模型上下文。
- Day 11/12 Checkpoint、SQLite、Interrupt/HITL 仍为 Playground；Day 12 收尾专项复测无独立记录。Day 13/14 独立子 Agent 上下文、Scoped Registry、Subagent Tool 与父子 Graph Mock 集成已完成；正式 CLI 默认 Subagent、持久化子任务、Global Budget/HITL 未实现。参见对应学习日记。

## 未完成事项与边界

- MCP：可信第三方版本固定、输出预算、自动分页边界实测、异常退出检测/重连、关闭失败追踪、运行中调用优雅关闭。严格全有或全无初始化，可选 Server 降级尚未支持。当前关闭逻辑若注销意外抛错，仍需保证 Client 清理；本地注册事务不撤销外部副作用。
- Context：真实 Tokenizer/Usage 校准、输出长度限制、当前轮工具结果压缩、按行读取、重复探索停止；完整历史持续增长。
- Runtime：整体 deadline、幂等性、Jitter/Retry-After、会话持久化/并发 CAS、正式 Checkpoint/HITL 与共享预算；普通/流式聊天尚未接入自研可靠性。
- LangGraph #3553 依赖版本及 Case 08 正式修复核验、调试日志清理；历史覆盖率不是今日覆盖率。
- 收尾同步：本地未提交状态由学习者确认，远程文档更新后拉取，不能推断本地工作区干净。

## 下一 Task：Day 16 Skills Engineering

先阅读 AGENTS.md、当前 skills/loader.ts、src/tools/load-skill.ts、CLI 注入及相关测试；核对本地 Git 状态。梳理现有发现/加载职责与可信边界，再设计项目级及用户级目录、冲突优先级、路径校验、动态发现和元数据同步，正文仍按需加载。一次只推进一个 Task；核心实现由学习者完成，AI 提供解释、Review 与测试。Day 17 Plugin & Tool Discovery、Day 18 RAG、Day 19 Codebase Retrieval、Day 20 Context Engineering、Day 21 真实 Review 综合验收。
