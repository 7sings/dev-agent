# Day 16：Skills Engineering

日期：2026-12-12（开发与验收）。目标：将启动时单目录 Skill Loader 演进为多目录、可动态刷新、安全校验且与模型上下文同步的管理模块。延续核心代码由学习者实现、AI 负责设计讨论/Review/测试的协作方式。

## Task 1：多目录发现与原子注册

1. 将 discoverOne 抽出，discover 接受字符串或目录数组，串行 await；修复漏 await 导致提前返回及异常丢失的问题。
2. Map.set 后写覆盖，后扫描目录优先，不另造优先级机制。
3. SkillRoot(path, optional?)；只捕获根目录不存在 ENOENT，内部文件缺失/非法 metadata 仍报错。通过 typeof、null 判断及 in 收窄 unknown。
4. 每个目录扫描结果存临时 Map，全部成功后再同步提交；不需要 Set 去重。先 Prepare 后 Commit。
5. clear 放在所有扫描成功之后、同步提交之前，改为全量快照；删除旧 Skill，空数组/空目录清空。原增量测试因需求变化替换，不是为了掩盖回归。
6. list 返回新数组及浅拷贝 metadata；字段均为字符串，structuredClone 没有必要。

Task 1 专项 59/59，typecheck 通过。

## Task 2：Skill 安全边界

- path.relative + sep + isAbsolute 严格包含判断，排除空相对路径与 ..，不误拒 ..backup；不能以 startsWith(root) 判断目录层级。
- Discover：realpath 根目录及文件，按每个已配置的真实根目录判断边界；用真实根目录拼接文件，避免重新解析原始根链接。允许根链接和根内文件链接，跳过一级子目录链接。
- Load：保存逻辑路径及真实 rootPath，重新 realpath 并校验；支持合法软链接指向更新，拒绝发现后越界。
- stat 检查普通文件和 <=65536 字节，再读取。避免特殊文件阻塞及不必要的大文件读取；UTF-8 字节数不同于字符串 length。真实 FIFO/设备文件未创建测试。
- 学习者提出 readSkill(filePath) 统一文件检查、读取、解析与 Zod 校验，返回 metadata/content；调用方负责路径及身份约束。发现 name 等于目录，加载 name 等于注册 key。合法 description 可变但仅刷新更新目录，正文按需读取。
- 真实临时文件系统测试覆盖链接、目录、大小边界、中文字节数及名称变化。

Task 2 专项 91/91，typecheck 通过。仍存在检查至使用的 TOCTOU，不是完整沙箱。

## Task 3：动态刷新与上下文同步

- 保存最后成功 roots；第一次 await 前复制配置数组及对象，实际扫描也必须使用该快照；refresh 等待 discover 完成。readonly 不能防止外部持有的可变引用改变状态。
- ChatSession.setSystemPrompt 在首条消息为 system 时替换它，保留历史；三个请求入口及 clear 均使用最新 Prompt。仅约定空闲时更新。
- 学习者提出 basePrompt 参数，buildSystemPrompt(basePrompt, metadata[]) 纯函数组合基础规则、通用 Skill 规则和最新目录；最小暴露、低耦合、仅 type import，不依赖 Registry 实例。

Task 3 专项 117/117，typecheck 通过。

## Task 4：CLI 集成

启动先发现 ~/.dev-agent/skills（optional），再发现项目 skills（优先级更高）。不要扫描整个 home。基础 Prompt 独立保存，启动时构建目录。/skills 查看列表，/skills refresh 先等待 Registry 刷新再重建 Prompt，失败捕获并继续交互，不发模型请求。

调试：命令匹配日志确认正常，分阶段日志确认 refresh、list、build、set 全部完成；成功输出改用 console.log 后可见。原 stdout.write 无显示的根因未独立证实，不能认定是空格问题。最终远程源码的 /skills 空列表只显示数量 0，无独立文案，保留为小优化。

真实 CLI 验收（学习者确认 6/6）：

| Case | 场景 |
|---|---|
| 01 | 用户级 Skill 与项目 Skill 同时发现 |
| 02 | 模型自动匹配并调用 load_skill |
| 03 | 修改正文无需 refresh，重新加载新指令 |
| 04 | 动态新增、刷新、System Prompt 同步，历史保留 |
| 05 | 非法 metadata 刷新失败，旧 Registry/Prompt 保留，CLI 继续 |
| 06 | 删除测试 Skill 后刷新，目录同步，历史保留 |

## Task 5：回归与复盘

| 测试 | 数量 |
|---|---:|
| Loader | 88 |
| load_skill | 11 |
| Session | 11 |
| System Prompt | 7 |
| 专项合计（含于全量） | 117 |
| 全量 Vitest | 647/647（27 文件，759ms） |

Day 15 为 566，今日净新增 81（Loader +67、Session +7、System Prompt +7）。专项 typecheck 通过；最后全量后独立 typecheck 输出未提供。源码已由学习者推送（77defe8），AI 核对远程核心实现及变更文件，未独立执行测试或覆盖率。真实 CLI 为学习者反馈，不是 AI 独立运行。

学习者为此前 WebMCP 超限主动扩大 CLI 预算十倍（327680/40960/20480，输入 266240）。尚未核实模型实际容量或 API 输出上限；Day 20 仍需处理当前轮累积。远程同时包含 chrome-devtools 实验配置（含 click/fill 和 WebMCP 执行）及 rock-test Skill，不作为本课额外已验证功能。

## 工程原则

Progressive Disclosure：仅目录预注入，正文按需进入上下文（发现仍读取完整文件）。Atomicity：异步准备、同步提交。输入快照：先复制再 await，并基于副本执行。Validate before Execute / Fail Fast：先校验再读取。DRY：共用 readSkill。低耦合：传入 metadata 而非整个 Registry；basePrompt 与 Skill 规则分离。最小必要复杂度：浅拷贝足够，不引入复杂 Builder。

## 边界与后续

TOCTOU、硬链接/真实根变化等文件系统信任边界、显式授权、并发刷新、刷新取消、跨模块提交失败、运行中 Prompt 更新、历史指令残留、总目录/metadata 预算均待处理。Skill 文本规则不是权限控制；MCP 白名单不是 OS 沙箱，Chrome DevTools 操作可能有副作用。今日不追加任务。

下一课 Day 17：Plugin & Tool Discovery，先设计能力组织、配置、发现、授权及生命周期，保持一次一个小功能。
