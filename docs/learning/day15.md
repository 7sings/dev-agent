# Day 15：MCP Engineering（2026-12-10）

## 目标与完成情况

在 Day 7 Bonus 的 stdio 接入基础上，加固可信配置、工具发现、请求取消与 Manager 生命周期。核心实现由学习者完成，AI 辅助 Review 和测试。全部本地验收通过（见下文）。

## Task 1–2：工具权限与发现

- `mcpServerConfigSchema` 新增 allowedTools，默认 []，拒绝空白名称、重复名称及非字符串；不自动 trim 或去重。按远端原始工具名精确匹配；缺项快速失败。空白名单不发起 listTools RPC，但 Manager 仍会连接 Server。
- mcp.json：project-info 允许 get_project_info；filesystem 允许 read_text_file、list_directory、search_files、get_file_info。白名单限制模型可调用工具，不限制子进程自身权限；npx 包仍需可信并固定版本。
- Adapter 先发现并检查白名单，再构造 Tool，最终名称 mcp_<serverName>_<remoteName> 匹配 /^[a-zA-Z0-9_-]{1,64}$/；不静默截断或改名。不同 Server 的拼接名称也可能碰撞，例如 a+b_read 与 a_b+read。
- 本地 SDK 类型注释确认 listTools() 不带 cursor 自动聚合分页（默认上限 64 页），带 cursor 则单页查询；使用 SDK 内置行为，未独立实测多页及上限。
- Task 2 阶段 MCP 专项 4 文件 83/83，Adapter 35/35。配置与工具不一致采用严格失败策略，而非自动降级。

## Task 3：跨进程取消

- Client.callTool(params, { signal }) 使用 SDK RequestOptions；保留默认 SDK 超时及已有 Runtime 超时，不重复设置请求时限。学习者追踪到 RequestOptions 的 signal、timeout、onprogress、resetTimeoutOnProgress、maxTotalTimeout。
- Adapter 在 RPC 前后检查取消，catch 中再次 throwIfAborted，取消优先，保留原始 signal.reason 引用；未取消时保留 RPC 异常。Server isError 转为异常。
- 协议链路：Runtime AbortController → Adapter → Client SDK → JSON-RPC notifications/cancelled（requestId）→ Server SDK → ctx.mcpReq.signal → 协作式业务取消。停止等待不等于停止远端执行，更不等于回滚副作用。
- 新增 src/playground/mcp-cancel-server.ts 与 mcp-cancel-test.ts。slow_task 使用 node:timers/promises 的可取消 10s 定时器；get_status 返回 started/completed/cancelled。先轮询确认 Handler 已开始，再主动取消，并通过状态查询验证远端确实停止且连接仍可使用。
- 5 项真实 stdio 实验：初始状态、预取消、执行中取消、连接可用、AbortSignal.timeout 自动取消。首次 5/5（Client 本地取消延迟 0.13ms），最终 5/5（0.16ms）。Case 03 打印 1/0/1，Case 05 通过增量断言得出最终 2/0/2，非最终打印值。不是 SDK timeout 参数的独立测试，也未测任意第三方工具的协作取消。
- Adapter 新增 3 项 Signal/异常引用测试，38/38。

## Task 4：批量注册与生命周期

- ToolRegistry 新增 getTools（独立数组、保留 Tool 引用）、registerBatch、unregister；register 复用 registerBatch。先验证已有名称冲突、批次重复及 Schema 名称一致性，再同步写 Map。对当前普通 Tool 对象的可预见校验错误具有全有或全无语义，不是远端事务。
- Adapter 复用 registerBatch，保留协议特有授权与名称校验。Manager 所有 Server 共用一个 stagingRegistry，正式 Registry 仅在全部成功后批量提交；失败关闭已建立 Client，保留原工具及异常。严格模式牺牲部分可用性换取一致性。
- Manager 状态 idle → initializing → ready → closing → idle；第一个 await 前检查并修改状态，文件读取/解析包含在 try 中；失败恢复 idle。初始化期间拒绝关闭，ready/closing/initializing 拒绝再次初始化。
- close 先同步标记 closing 并保存共享 Promise，再执行注销与关闭；并发 close 等待同一清理任务（不要求 async 包装返回同一 Promise 引用）。仅注销引用仍等于本 Manager 注册对象的工具，保留替换工具与内置工具。清理完成释放 Registry、Tool、Promise 引用。
- closeClients 通过 Promise.allSettled 与 async map 尽力关闭所有 Client；拒绝结果目前未追踪，不承诺进程已经退出。当前 remote performClose 在注销与 closeClients 外使用 finally 恢复状态；若未来注销逻辑抛出异常，需进一步保证 Client 清理也执行。
- Registry Batch 16/16，Adapter + Registry 54/54；Manager 31/31（原 17 + 新 14）。deferred 控制异步时序；关闭顺序断言放在 allSettled 外，避免吞掉断言失败。

## Task 5：验收

| 验证 | 学习者本地结果 |
|---|---|
| TypeScript | 通过（学习者确认） |
| 全量 Vitest | 26 文件，566/566 通过 |
| Adapter | 38/38 |
| Manager | 31/31 |
| Registry Batch | 16/16 |
| 真实 stdio 取消实验 | 5/5，最终 Client 本地取消延迟 0.16ms |

以上为学习者实际报告，非 AI 独立执行；专项包含在全量测试内，不重复累加。未重新测覆盖率。Day 14 Case 08 此次全量报告无 skip，但未核实是否使用正式上游修复版本或本地依赖补丁；远程测试仍包含 DEBUG 日志。原 MCP Manager 第三方集成 Playground 今日未单独提供运行结果。

## 复盘与后续

- 最小权限、默认拒绝、Fail-fast、Prepare → Commit、事务边界、资源归属、异步竞态与协作取消均可复用到其他工程模块。
- 待处理：Server 异常退出检测/自动重连、关闭失败追踪与日志、正在执行任务的优雅关闭、可信包版本固定、第三方工具沙箱/输出预算、可选 Server 降级策略。白名单不构成 OS 沙箱；关闭和初始化失败不能撤销外部副作用。
- Day 16：Skills Engineering，先检查现有 loader、CLI 注入与 load_skill；设计项目级/用户级多目录发现、冲突优先级、可信路径、按需加载和上下文同步。一次推进一个 Task。
