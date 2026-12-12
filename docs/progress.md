# 当前学习状态（交接快照）

更新日期：2026-12-12。Day 1–16 主体完成；Day 16 Skills Engineering 完成。学习者报告全量 27 文件、647/647（759ms），真实 CLI 6/6；专项 typecheck 通过。下一课 Day 17 Plugin & Tool Discovery。详见 [Day 16 日记](learning/day16.md) 与 [路线](roadmap.md)。

## Day 16 最新实现

- `skills/loader.ts`：discover 接受字符串或 string/SkillRoot 数组；optional 只跳过根目录 ENOENT。首个 await 前复制数组和配置对象，串行扫描到独立 Map，全部成功后同步清空/写入正式 Map 并保存 roots。后目录覆盖前目录；失败保留旧快照；refresh 复用成功配置；list 浅拷贝 metadata。
- 每个根目录 realpath，一级目录扫描（跳过子目录软链接）；目标 realpath 必须严格位于真实根目录内。保存逻辑文件路径（基于真实根目录）与 rootPath；load 重做路径校验。允许根目录软链接及根内文件软链接。stat 普通文件及 <=64 KiB 检查先于 readFile；readSkill 统一读取、gray-matter trimStart、Zod 校验。name 1–64 小写字母数字及单连字符，description 1–1024；发现要求 name 等于目录，加载要求 name 等于 Map key。合法正文/description 变化可加载，但 description 仅 refresh 同步。
- `src/core/system-prompt.ts`：纯函数 buildSystemPrompt(basePrompt, metadata[])，保留基础指令，拼接 Skill 通用使用规则和目录，空目录提示。仅类型依赖 loader。
- `src/core/session.ts`：setSystemPrompt 校验首条 system role 后替换消息，保留历史；send/sendWithTools/streamSend/clear 使用最新系统消息。约定空闲时更新。
- `src/index.ts`：可选用户目录 ~/.dev-agent/skills 在前，项目 skills 在后；load_skill 仍注册一次。/skills 输出列表及数量；/skills refresh 等待扫描、重建 Prompt、更新 Session、输出结果，捕获失败继续交互。刷新成功输出改为 console.log，原 stdout.write 无输出根因未独立确认。空列表仅数量 0，未补独立提示。
- 学习者因 WebMCP 实验超限将 CLI ContextManager 配置扩大十倍至 327680/40960/20480，输入预算 266240。实际模型容量未核实，不等于解决当前轮工具结果增长。
- 推送源码还包含 chrome-devtools MCP 实验配置（list_pages、list_webmcp_tools、execute_webmcp_tool、take_snapshot、take_screenshot、click、fill）及项目 rock-test Skill。属学习者实验，不是今日独立 WebMCP 验收；页面交互可能有副作用。

## 最新验证

| 模块 | 学习者本地报告 |
|---|---|
| 全量 Vitest | 27 文件、647/647，759ms；净增 81 |
| Skill Loader | 88/88（原 21） |
| load_skill | 11/11 |
| ChatSession | 11/11（原 4） |
| System Prompt | 7/7（新增文件） |
| 专项合计 | 117/117，包含于全量 |
| 真实 CLI | 6/6（学习者确认） |
| TypeScript | 专项通过；最终全量后独立输出未提供 |

真实 CLI 验收：用户级发现、模型自动匹配与加载、正文更新无需刷新、新增 Skill 与上下文同步、失败保留状态并继续交互、删除同步且保留历史。AI 核对远程实现（源码提交 77defe8），未独立执行测试或覆盖率；不将历史覆盖率作为当前值。Day 15 MCP 专项及真实取消结果见 [Day 15](learning/day15.md)，今日未重跑 Playground。

## 当前基础架构

- LLMClient 提供 complete/chat/streamChat；ChatSession 保存完整历史、成功后提交，AgentRunner 统一 legacy/Graph Runtime，CLI 默认 legacy，AGENT_RUNTIME 可切换。Graph Runtime 无正式 Checkpoint。
- 公共 agent-support 与 reliability：模型 retry(withTimeout)，SDK maxRetries=0；工具 withTimeout 不自动重试；全局取消向上传播，普通工具错误反馈模型。默认 maxIterations=10、llmTimeoutMs=60000（CLI 180000）、llmMaxRetries=2、toolTimeoutMs=10000。
- ContextManager 共享启发式估算器，CLI 实验配置 327680/40960/20480；保护 system 与完整当前 turn，保留可容纳的连续历史后缀，保护部分超限直接失败。Day 10 真实 Review 当前轮工具链超预算，待 Day 20 优化。
- 内置文件工具使用 SafePath、扩展名及敏感文件名限制，64 KiB 读取限制；ripgrep 字面量搜索、结果截断、子进程输出预算与 Signal。不是生产沙箱。
- Skills 已支持用户/项目多目录、原子快照、真实路径与文件校验、动态刷新和上下文同步；发现仍读取整个文件，正文不预先注入模型上下文。
- Day 11/12 Checkpoint、SQLite、Interrupt/HITL 仍为 Playground；Day 12 收尾专项复测无独立记录。Day 13/14 独立子 Agent 上下文、Scoped Registry、Subagent Tool 与父子 Graph Mock 集成已完成；正式 CLI 默认 Subagent、持久化子任务、Global Budget/HITL 未实现。参见对应学习日记。

## 未完成事项与边界

- Skills：TOCTOU（realpath/stat/readFile 之间）、并发 discover/refresh、刷新取消、相对根目录及根链接变化的信任策略、显式信任审批、Registry 提交后 Prompt 更新失败的跨模块一致性、任务运行时更新 Prompt、旧历史中已加载 Skill 指令残留、总目录/元数据预算。当前只适合可信本地目录，不是沙箱；/skills 空列表文案与刷新原输出根因待补，不阻塞今日结束。

- MCP：可信第三方版本固定、输出预算、自动分页边界实测、异常退出检测/重连、关闭失败追踪、运行中调用优雅关闭。严格全有或全无初始化，可选 Server 降级尚未支持。当前关闭逻辑若注销意外抛错，仍需保证 Client 清理；本地注册事务不撤销外部副作用。
- Context：真实 Tokenizer/Usage 校准、输出长度限制、当前轮工具结果压缩、按行读取、重复探索停止；完整历史持续增长。
- Runtime：整体 deadline、幂等性、Jitter/Retry-After、会话持久化/并发 CAS、正式 Checkpoint/HITL 与共享预算；普通/流式聊天尚未接入自研可靠性。
- LangGraph #3553 依赖版本及 Case 08 正式修复核验、调试日志清理；历史覆盖率不是今日覆盖率。
- 收尾同步：本地未提交状态由学习者确认，远程文档更新后拉取，不能推断本地工作区干净。

## 下一 Task：Day 17 Plugin & Tool Discovery

先阅读 AGENTS.md、progress、roadmap，并检查最新 ToolRegistry、McpManager、SkillRegistry、CLI 和相关测试及本地 Git 状态。讨论 Plugin 与 Tool/MCP/Skill 的边界：能力组织、配置、发现、授权、生命周期及命名冲突；先选最小可验证的设计，再逐步实现。暂不预设 Plugin 安装或自动执行外部代码；核心由学习者实现，AI 教学、Review、测试，一次一个小功能。Day 18 RAG、Day 19 Codebase Retrieval、Day 20 Context Engineering、Day 21 综合验收不变。
