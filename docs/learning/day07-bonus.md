# Day 7 Bonus — MCP & Skills

日期：2026-12-01。面试前加餐，不改变 28 天课程编号；第三周仍安排深入实践。

## MCP：标准化外部能力接入

- 自研 project-info stdio Server，注册 get_project_info，Zod section 枚举 basic/dependencies/scripts，读取工作目录 package.json。
- 通用 connectMcp 读取 command/args/env/cwd，使用 StdioClientTransport；连接异常尝试关闭。
- McpManager 从 mcp.json 解析配置、顺序连接多个 Server、保存 Client，并委托 Adapter 发现注册工具；失败时尝试统一关闭。
- Adapter 将 inputSchema 转换成 Function Calling parameters，使用 mcp_<serverName>_<toolName> 命名空间，校验参数对象，转发 callTool，isError 转为异常。复用 ToolRegistry 和 AgentRuntime，无需修改 Runtime。
- 接入第三方 Filesystem MCP，仅通过 JSON 配置指定启动命令与 src 目录。此为启动时配置驱动接入，并非运行时热插拔。

## Skills：经验与流程复用

- skills/loader.ts 扫描一级子目录，gray-matter 解析 Frontmatter，Zod 校验 name/description，校验目录名一致性；保存元数据与路径。
- CLI 将 Skill Catalog 注入 System Prompt；模型匹配任务后调用 load_skill，按需读取正文。发现时仍会读取整个文件，渐进式披露指模型上下文而非磁盘 I/O。
- frontend-review 包含正确性、React、性能、可靠性检查清单，以及 P0/P1/P2、位置、触发条件、影响与建议等报告规范。
- 调试中发现复制导致分隔符转义及首行空白问题，使用 trimStart 兼容发现阶段。动态注册、多目录、list_skills、Plugin 安装及 Subagent 仅讨论，尚未实现。

## 验收记录

学习者本地 MCP Playground 首次 9/10，Case 6 的相对路径 src 被第三方 Server 解析为 src/src；改为 "." 后 10/10，1666.26ms。真实 stdio 集成测试覆盖配置加载、两个 Server 的工具发现、Schema 适配、自研及第三方调用、非法参数拒绝、预取消、关闭与重复关闭。Case 8 不证明执行中取消；Case 9/10 不证明子进程全部退出。未覆盖非法配置、部分初始化失败、实际关闭失败、配置增删后重启及名称冲突。

| 真实 CLI 场景 | 结果 |
|---|---|
| 自主选择 MCP | 完成，6 轮、14 次工具调用；最后输入估算 13768 |
| Filesystem 目录查询 | 完成，2 轮；查询允许范围及 core |
| MCP + 本地工具 | 完成，4 轮；Zod 分析，最后输入估算 23719 |
| 权限错误恢复 | 完成，4 轮；误用系统根 / 而非项目根，拒绝后调整到允许目录；removed turns=1 |
| Skill + MCP + 本地工具 | 部分通过；/clear 后自动 load_skill，随后源码搜索阅读及 project-info 调用，第 4 轮输入估算 14390，60s LLM 超时；未得到最终审查报告 |

以上来自学习者提供的日志，不是本次远程 Review 重跑结果。Code Review 重试及退出未确认；最新提交的 npm test、typecheck、coverage 未重新验证。Day 7 原 351/351 和覆盖率是加餐前历史快照。当前 CLI 仍使用默认 llmTimeoutMs=60000；建议在入口按需覆盖为 180000，先复测再决定是否调整其他预算。流式输出只能改善首包体验和活性检测，仍需首包/空闲/整体 Deadline，不能消除超时。

## Code Review 与待修复项

### P1

1. skills/frontend-review/skill.md 在 Git 中为小写，但 loader 读取 SKILL.md；Linux 等大小写敏感环境启动失败。通过临时文件名两次 git mv 修正。
2. adapter.ts 在 callTool 前后检查 Signal，却未传递给 SDK 请求；外层取消或超时不保证底层工作停止。核对 SDK 请求选项并验证执行中取消。
3. index.ts 在 main 的 try/finally 外初始化 MCP 与 Skill；MCP 已连接后 Skill 解析失败可绕过 close。将全部资源获取置于生命周期保护内。
4. adapter.ts 全量注册第三方工具，Filesystem 可能具有写入权限，不继承本地 SafePath、扩展名及大小限制；仅可信测试环境使用。增加工具白名单与版本锁定。
5. loader.ts 发现使用 trimStart，load 使用原始 raw；首行空白会导致元数据与正文解析不一致。统一解析函数。

### P2 / 扩展前置条件

- Manager 部分注册失败后只关闭连接，Registry 仍有残留；重复 initialize 同名 Client 可覆盖旧连接。当前一次启动失败即终止的范围内可延后，热插拔前必须解决。close 忽略 allSettled 失败且提前清空 Map，需明确失败处理与重试策略。
- Adapter 仅 listTools 首次结果；分页、动态工具通知、最终名称字符/长度/冲突、输出预算及 structuredContent 尚未处理。
- Skills 不存在目录、缺失 SKILL.md 或非法元数据会导致发现失败；错误需带路径，重复发现没有清除旧项；调试日志含正文预览，建议删除。外部 Skill 应明确授权、约束大小/路径，不自动执行脚本。
- 模型过度读取文件、全量工具 Schema 占用上下文（清空历史后约 4685 tokens，未分项统计）；工具调用成功不代表回答准确，Zod 分析出现“唯一运行时依赖”等不准确表述。
- 后续 Mock MCP Client、真实临时 Skill 目录及故障注入测试；先验证启动失败清理、请求中取消、只读工具过滤和跨平台文件名。

## 概念复盘

Function Calling：模型表达工具调用意图；MCP：标准化外部能力接入；Skill：知识与流程复用；Plugin：组件打包、安装、启用与分发（各宿主规范不同）；Subagent：相对独立的上下文、工具权限和执行循环，用于可委派、可并行或需要隔离的任务。Explore Subagent 可降低主上下文膨胀，但不保证减少总 Token 成本。Plugin 与 Subagent 均尚未实现。

下一阶段仍为 Day 8 Agent Orchestration。先处理上述关键问题并补齐本地验收，不追加新功能。

## Review 后修复（已提交，待本地验证）

经学习者授权：将 skill.md 重命名为 SKILL.md；发现与加载统一 trimStart，移除调试日志、元数据校验错误包含路径；CLI 扩大 try/finally 覆盖 MCP 初始化和后续 Skill/Session/CLI 初始化，并将单次 LLM 请求超时覆盖为 180000ms（Runtime 默认、重试及工具超时不变）。以上为静态修改，未重新执行本地测试。前文 P1 第 1/3/5 项为历史 Review 发现，已修改待回归；执行中取消透传和工具白名单仍待处理。

## 2026-12-02 后续补充验收

2026-12-02 MCP & Skills 补充验收（提交 3918603）：新增 6 个 Vitest 文件、84 个用例，专项 84/84（209ms），完整回归 21 文件、435/435（491ms）。V8 总覆盖率 Statements 94.25%、Branches 90.09%、Functions 95.45%、Lines 94.16%（含 tests/helpers）；client、adapter、manager、project-server、loader、load-skill 四项均 100%。首次运行 83/84，project-server 注册 Mock 在测试阶段调用记录为空；改为模块初始化时保存注册快照后全过。仅 Mock 与临时文件系统测试，不证明真实 RPC 中断、子进程退出、权限安全或完整 Skill 审查。新增测试后未收到新的 typecheck 结果。
