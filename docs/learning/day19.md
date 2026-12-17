# Day19：Codebase Retrieval（进行中）

2026-12-15 至 2026-12-17；Task 1–3 完成，Task 4–5 未开始。Day 是课程编号，不是自然日截止期限。

## 实现与设计

- Task 1：file-filter、repository-scanner、document-loader。过滤隐藏目录/文件、敏感文件及不支持的扩展名；跳过内部符号链接，真实路径约束，确定性排序，文件数量/单文件/总字节预算；UTF-8 严格解码、拒绝 NUL，原始字节 SHA-256。扫描与加载失败整体拒绝，不能把部分结果当完整快照。可信本地仓库假设，不是 OS 沙箱或文件系统事务。
- Task 2：line-map、typescript-parser、code-chunker。UTF-16 偏移 [start,end)，行号从 1 开始、闭区间；LF/CRLF/CR。TypeScript Compiler API 获取顶层 statement span（含 leading trivia），补全间隙 → 贪心合并 → 超长 span 滑窗切分 → 生成 CodeChunk。非支持语言、空 AST 返回空 span 后按内容回退。TS 7 缺少所需旧 Compiler API，实际改为 TypeScript 5.9.3 运行时依赖；scripts/ast-demo.ts 验证 AST。递归 AST、Tree-sitter、多语言、token-aware chunking 留待以后。
- Task 3：index-diff 比较完整快照的 ID/hash，区分新增、修改、删除、未变；重复 ID 拒绝。EmbeddedChunk<T> 改为组合 {chunk, embedding}，VectorStore/SearchResult 泛型保留 CodeChunk 行号；applyUpdate 以临时 Map 删除旧文档、验证并归一化新向量后同步提交，实现整文档原子替换。浅拷贝隔离普通扁平 metadata；不是任意嵌套对象的深拷贝。
- IncrementalIndexer 注入 provider/store/parser，初始 store 必须为空；固定切分配置，维护独立 Manifest。update 复制文档快照；updateRepository 在同一锁下复制配置、扫描、加载；withUpdateLock 使用 Reject 策略及 return await + finally，避免重复取锁。仅新增/修改切分并统一批量 embed，过滤空白 Chunk；先构建 nextManifest，再同步 applyUpdate 和 Manifest 赋值，无 await 间隙。删除/清空文件移除旧向量，未变文件不重复切分或 embed。异常/取消在提交前保留旧状态。V1 每个实例只用于同一仓库，独占 Store；未强制绑定 root，也未提供跨进程锁。

## 数据流速查（下次先复习）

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

学习者 2026-12-17 21:49 本地报告：59 文件、2116/2116 通过，1.63s。此前 npm run typecheck 无报错（src 范围）；之后修复 Retriever 测试 Mock 的 applyUpload 拼写为 applyUpdate。未独立执行最新测试或全测试文件类型检查，未重测覆盖率。Indexer 测试使用真实模块及临时目录、Mock EmbeddingProvider；真实仓库向量检索尚未验证。

## 复盘与下一步

课程范围过大，期间增加泛型、原子性、锁、快照、二分查找与 AST 学习，导致多日连续投入和类型认知负荷过高。学习目标优先于打卡；下一次先用约 30–60 分钟回顾数据流、模块职责与类型关系，再视状态开启 Task 4。每次一个核心目标，先定时间预算与必要验收；增强项进入 backlog，避免反复追加同类测试。12 月 18 日上午不安排学习，下午恢复。

Task 4 持久化（尚无实现）：最小可用快照、版本/模型身份/切分配置指纹、恢复一致性、临时文件加 rename；分步推进，不要求一次完成。Task 5：真实 dev-agent 仓库、本地 BGE-M3、与 ripgrep 比较，验证行号与结果相关性；代码查询接口仍需设计。向量拆批/预算、模型版本与维度约束、跨进程并发、TOCTOU、完整 gitignore、Unicode LS/PS、递归 AST、生产 Runtime 接入、混合检索均待后续，不阻塞当前学习阶段。
