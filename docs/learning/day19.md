# Day19：Codebase Retrieval（主体完成）

2026-12-15 至 2026-12-19；Task 1–5 完成。Day 是课程编号，不是自然日截止期限。

## 实现与设计

- Task 1：file-filter、repository-scanner、document-loader。过滤隐藏目录/文件、敏感文件及不支持的扩展名；跳过内部符号链接，真实路径约束，确定性排序，文件数量/单文件/总字节预算；UTF-8 严格解码、拒绝 NUL，原始字节 SHA-256。扫描与加载失败整体拒绝，不能把部分结果当完整快照。可信本地仓库假设，不是 OS 沙箱或文件系统事务。
- Task 2：line-map、typescript-parser、code-chunker。UTF-16 偏移 [start,end)，行号从 1 开始、闭区间；LF/CRLF/CR。TypeScript Compiler API 获取顶层 statement span（含 leading trivia），补全间隙 → 贪心合并 → 超长 span 滑窗切分 → 生成 CodeChunk。非支持语言、空 AST 返回空 span 后按内容回退。TS 7 缺少所需旧 Compiler API，实际改为 TypeScript 5.9.3 运行时依赖；scripts/ast-demo.ts 验证 AST。递归 AST、Tree-sitter、多语言、token-aware chunking 留待以后。
- Task 3：index-diff 比较完整快照的 ID/hash，区分新增、修改、删除、未变；重复 ID 拒绝。EmbeddedChunk<T> 改为组合 {chunk, embedding}，VectorStore/SearchResult 泛型保留 CodeChunk 行号；applyUpdate 以临时 Map 删除旧文档、验证并归一化新向量后同步提交，实现整文档原子替换。浅拷贝隔离普通扁平 metadata；不是任意嵌套对象的深拷贝。
- IncrementalIndexer 注入 provider/store/parser，初始 store 必须为空；固定切分配置，维护独立 Manifest。update 复制文档快照；updateRepository 在同一锁下复制配置、扫描、加载；withUpdateLock 使用 Reject 策略及 return await + finally，避免重复取锁。仅新增/修改切分并统一批量 embed，过滤空白 Chunk；先构建 nextManifest，再同步 applyUpdate 和 Manifest 赋值，无 await 间隙。删除/清空文件移除旧向量，未变文件不重复切分或 embed。异常/取消在提交前保留旧状态。V1 每个实例只用于同一仓库，独占 Store；未强制绑定 root，也未提供跨进程锁。

## 数据流速查（12 月 19 日已复习）

ScannedFile（路径） → CodeDocument（原始内容、hash、字节数） → CodeSpan（仅位置） → CodeChunk（内容、位置、行号） → EmbeddedChunk<CodeChunk>（chunk + 向量） → VectorStore<CodeChunk>。

旁路：IndexedDocument（仅 id/hash）组成 Manifest；computeIndexDiff(旧 Manifest, 新 CodeDocument[]) 得到 IndexDiff；VectorStoreUpdate 描述删哪些文档、加哪些向量；IndexUpdateResult 只返回计数。SearchResult<T> 是 chunk + score，不含内部向量。Document/Chunk 是 Day18 通用基础类型；CodeDocument/CodeChunk 是代码场景扩展。

## 实验与测试

scripts/code-chunk-demo.ts 比较固定窗口和 AST 感知切分。以 src/rag/code-chunker.ts 为例，chunkSize=1200、overlap=150，固定窗口 5 chunks、冗余 600 字符、可容纳顶层节点完整率 4/7；AST 方案 6 chunks、冗余 150、完整率 7/7。2000/250 时两者各 3 chunks，冗余 500→0。仅结构指标和单次耗时，不代表检索准确率、token 成本或性能基准。

| 新增测试 | 数量 |
|---|---:|
| file-filter | 79 |
| repository-scanner | 52 |
| document-loader（解码/hash） | 41 |
| load-documents | 79 |
| line-map | 76 |
| typescript-parser | 59 |
| code-chunker | 172 |
| chunk-code-document | 65 |
| index-diff | 55 |
| vector-store 泛型及原子更新 | 57 |
| incremental-indexer | 77 |
| 合计 | 812 |

学习者 2026-12-17 21:49 本地报告：59 文件、2116/2116 通过，1.63s。此前 npm run typecheck 无报错（src 范围）；之后修复 Retriever 测试 Mock 的 applyUpload 拼写为 applyUpdate。未独立执行最新测试或全测试文件类型检查，未重测覆盖率。Indexer 测试使用真实模块及临时目录、Mock EmbeddingProvider；截至 12 月 17 日真实仓库向量检索尚未验证（12 月 19 日完成，见下文）。

## 12 月 17 日阶段复盘与计划（历史记录）

课程范围过大，期间增加泛型、原子性、锁、快照、二分查找与 AST 学习，导致多日连续投入和类型认知负荷过高。学习目标优先于打卡；下一次先用约 30–60 分钟回顾数据流、模块职责与类型关系，再视状态开启 Task 4。每次一个核心目标，先定时间预算与必要验收；增强项进入 backlog，避免反复追加同类测试。12 月 18 日上午不安排学习，下午恢复。

当时的 Task 4 持久化计划（12 月 19 日完成）：最小可用快照、版本/模型身份/切分配置指纹、恢复一致性、临时文件加 rename；分步推进，不要求一次完成。Task 5：真实 dev-agent 仓库、本地 BGE-M3、与 ripgrep 比较，验证行号与结果相关性；代码查询接口仍需设计。向量拆批/预算、模型版本与维度约束、跨进程并发、TOCTOU、完整 gitignore、Unicode LS/PS、递归 AST、生产 Runtime 接入、混合检索均待后续，不阻塞当前学习阶段。


## 12 月 19 日：串讲与 Task 4–5 实现

- 先回顾索引/检索双链路、各模块职责、泛型生产与消费、Manifest（账本）与 VectorStore（货物）的区别；空白文件可有 Manifest 而没有向量。学习者主动质疑 CodeDocument 的 hash/size 并非代码专属，意味着 FileDocument 等命名未来可审视，但本次不重构。
- Task 4.1：InMemoryVectorStore.exportChunks() 复制数组、扁平 chunk 对象和 embedding 数组；ExportableVectorStore 隔离导出能力，Indexer 依赖它，普通 Retriever 保留基础 VectorStore 契约。
- Task 4.2：IndexSnapshot V1 与 IndexFingerprint（embeddingModelId + ChunkOptions）。显式比较字段，避免 JSON.stringify 的属性顺序问题。根路径、创建时间保存；维度和总 Chunk 数可推导，不存运行时更新锁。
- Task 4.3：index-persistence.ts 使用同父目录 mkdtemp、writeFile（Signal）、提交前检查取消、await rename、finally 尽力清理。Review 修正 mkdtemp 前缀、临时文件路径、rename 方向/await、资源清理范围和异常覆盖。提交后不再把取消视为失败；不承诺断电持久性。
- Task 4.4：Zod Schema 位于 index-persistence.ts，JSON.parse 后运行时验证结构/版本；index-snapshot.ts 检查 root/fingerprint、重复 ID、Chunk 归属、UTF-16 左闭右开长度及闭区间行号、有限正模长、共同维度。createSnapshot 拒绝更新中并复制元数据；restoreSnapshot 要求空 Manifest 和空 Store，拒绝更新中及不兼容状态，先校验与准备副本，再同步 applyUpdate 后提交 Manifest，不重新 Embedding。读/写磁盘与状态管理分离、同一实例独占 Store。
- Task 5.1：通用 retrieveChunks<T>() 保持泛型 metadata，Retriever.retrieve 委托给它；索引写入仍必须实际生产正确的 Chunk 类型。测试确认代码行号元数据。

### 12 月 19 日新增测试

| 测试 | 数量 |
|---|---:|
| vector-store-export | 3 |
| index-snapshot（指纹与一致性/兼容性） | 14 |
| index-persistence（保存/读取/取消） | 8 |
| index-snapshot-integration | 4 |
| retriever 泛型检索 | 1 |
| 合计 | 30 |

学习者本地：Task 4 后全量 63 文件、2145/2145，1.65s；Task 5.1 后 Retriever 单文件 47/47。最终提交预期 2146/2146，未收到最终全量或最新 npm run typecheck 输出；tsconfig 仅 include src，不能据此推断 tests/scripts 已完整类型检查。AI 未独立执行测试。源码已推送 `b0022db4`（feat: 完成rag），.cache/ 已纳入 .gitignore。

### 真实代码仓库实验（Task 5.2–5.3）

`scripts/code-retrieval-demo.ts`：Ollama bge-m3，规范化 src/ 根路径，101 文件、702 个 Chunk，chunkSize=1200 UTF-16 字符、overlap=100。首次构建使用 --rebuild，第二次复用 .cache/code-retrieval-demo.json。实际模型 ID 为 ollama:bge-m3:latest（标签非固定权重摘要）。

| 指标 | 首次构建 | 快照恢复 |
|---|---:|---:|
| 恢复耗时 | 0.05 ms（未恢复） | 84.18 ms |
| 扫描/加载/索引更新 | 35466.59 ms | 37.25 ms |
| 保存 | 111.65 ms | 73.45 ms |
| Embedding Chunk | 702 | 0 |
| 未变文件 | 0 | 101 |

合计准备时间约 35.58s → 0.195s（本次约 183 倍，非通用性能基准）；首次四次 Query 共 115.92ms、均值约 29ms，第二次共 146.68ms；两轮四个冒烟查询共 40 个片段与原文及行号定位一致，排名及日志四位小数分数一致。冒烟通过只证明结果非空和位置有效，不代表全部语义相关。

| 六例文件级探索性评测 | 语义目标排名 | rg 原问题命中 | rg 人工关键词命中 |
|---|---:|---|---|
| 文件新增/修改/删除（rag/index-diff.ts） | 1 | 否 | 是 |
| 异步超时（utils/reliability.ts） | 2 | 否 | 是 |
| 路径包含（utils/path-utils.ts） | 3 | 否 | 是 |
| 单位向量（rag/similarity.ts） | 1 | 否 | 是 |
| applyUpdate 定义（rag/vector-store.ts） | 未进 Top-5 | 是 | 是 |
| assertSnapshotConsistency（rag/index-snapshot.ts） | 1 | 是 | 是 |

语义 Hit@1 3/6、Hit@5 5/6；rg 原问题 2/6、人工关键词 6/6，rg 统计全部匹配文件而非相同 Top-K；人工关键词来自已知实现（oracle），不能证明任何一方普遍更优。4 个自然语言问题语义 Top-5 4/4，2 个精确符号语义 Top-5 1/2。观察：src/playground 测试/实验描述可能排名靠前；applyUpdate 调用位置排在定义前；过长 AST 节点退化滑窗可能截断语法；safe-path.ts 对路径问题即使不是指定文件也可能相关。未来可做语料筛选、精确与语义融合、多相关文件/片段级评估，不追加本日任务。

### 设计复盘与下一步

索引是可从原始资料重建的衍生数据结构；快照用于避免重新向量化，并非原始仓库的备份。Manifest 与向量库必须一起恢复；指纹配置变化触发旧快照拒绝。单一职责按独立变化原因与模块边界理解，不按方法数量判断。先准备再提交在内存 Map 与磁盘 rename 中复用；提交前允许取消，提交后以实际结果为准。小步任务、一次 Review、代表性测试帮助降低认知负荷。

Day20 先由学习者决定是否做一个有界的 semantic_search_code Agent Tool 小实验，与已有 ripgrep 并存，随后推进当前轮上下文安全压缩、工具输出预算、按行读取和重复探索停止；Day21 做真实任务集成。尚未接入 Runtime 或自动注入上下文。V1 仍依赖调用者提供正确 canonical root/model ID、可信本地快照、单实例独占 Store；无断电保证、跨进程锁、向量拆批、严格文件系统快照、完整 gitignore、token-aware/多语言深入切分和混合检索。以上进入 backlog。
