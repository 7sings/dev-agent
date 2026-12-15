# Day 18：RAG Fundamentals

日期：2026-12-14–15（12 月 15 日完成）。目标：从零实现 Retrieval，理解切分、Embedding、向量检索及评测，暂不接入 Agent Runtime。核心由学习者实现，AI 负责设计、Review 和测试。

## Task 1–2：基础与 Chunker

- RAG = Retrieval-Augmented Generation；今日完成 Retrieval 原型，不等同完整生成链路。
- Document 包含 id/content；Chunk 包含 id/documentId/content/index/start/end。严格 Zod 配置：chunkSize 正整数、overlap 非负整数且小于 chunkSize；空文档也校验。
- 滑动窗口步长 chunkSize - overlap，end 为排他位置，到达文档末尾即停止；ID 为 documentId:index。UTF-16 code unit 切分可能拆开 surrogate pair；尚无代码结构或 Token 感知切分。
- Chunker 35/35。

## Task 3：Similarity

- dotProduct、magnitude、normalize、cosineSimilarity；检查非空、有限数字、空槽及维度。点积和模长允许零向量，归一化及余弦拒绝零向量；余弦限制在 [-1, 1]。
- Review 修正有限值检查、避免每个分量重复求模长。极端浮点溢出/下溢尚未处理。
- Similarity 44/44。

## Task 4：检索模块

### VectorStore

- 接口 add/search/removeDocument/clear/size；InMemoryVectorStore 使用 Map，批次先全部校验维度及归一化，再同步提交；同 ID 覆盖。查询归一化后计算点积并限制分数范围，稳定降序排序并截断 topK。
- 返回独立 Chunk metadata，不暴露 embedding；清空或删尽后重置维度。N 个 D 维向量扫描 O(ND)，排序 O(N log N)，无 ANN。
- VectorStore 48/48。

### EmbeddingProvider

- 接口 embed(texts, signal?)，OpenAIEmbeddingProvider 通过 apiKey/baseURL/model 配置，复用 OpenAI SDK，float 编码批量请求。
- 入口取消优先；空数组短路；拒绝空白/非字符串/空槽，保留有效文本原样；Signal 透传，成功 await 后再次检查。
- 响应数量、index 范围/整数/唯一性、数组类型、维度一致、非零及有限分量校验；按 index 恢复顺序，检查结果完整。Provider 不主动归一化；SDK 异常直接传播。
- V1 未增加自动拆批、缓存、自研 deadline/retry，SDK 默认策略未覆盖；取消依赖底层协作。
- Review 修正正则反向、默认值掩盖非法输入、index 越界、Set 未写入、零向量、空数组绕过取消等。Mock SDK 40/40。

### Retriever

- 依赖注入 EmbeddingProvider、VectorStore。indexDocuments 校验配置、切分、过滤空白 Chunk（保留原 metadata），无有效 Chunk 返回 0；一次批量 embedding，检查取消、数量、位置和数组类型；一次 add，返回提交 Chunk 数量而非 Store size。
- retrieve 校验 Query/topK/取消后空 Store 短路；查询原样向量化，检查单个数组向量，再委托 search；removeDocument/clear/size 直接委托。
- 先准备再提交，避免网络失败导致部分索引写入。V1 追加及同 ID 覆盖，文档缩短会留下旧 Chunk；不支持原子整篇替换。先删旧索引再等待网络会产生真空期及失败丢失。
- 单元及真实 Store + Mock Provider 集成 46/46。

## Task 5：本地真实模型实验

Apple M5，Ollama 0.40.22，Metal，报告可用 GPU 内存 11.8 GiB；下载 bge-m3 时 Fake-IP 198.18.x.x 触发非公网重定向拒绝，之后学习者确认下载成功（具体最终代理配置未记录）。不要关闭安全检查。原生 /api/embed 与 /v1/embeddings 均返回 3 个 1024 维向量，预览一致，原生 total_duration 10.59ms。真实 SDK 调用成功，无需另写 Ollama Adapter。

复现（需本地 Ollama 运行及模型已下载）：

```bash
ollama serve
# 另一个终端
ollama pull bge-m3
npx tsx scripts/rag-similarity-demo.ts
npx tsx scripts/rag-retrieval-demo.ts
```

### 相似度实验

第一组 6 个短词批量耗时 138.50ms，模长接近 1；第二组 6 个词/句耗时 189.66ms，模长接近 1。

| 配对 | 单词 | 句子 |
|---|---:|---:|
| 香蕉 / Banana | 0.4997 | 0.6716 |
| 苹果 / Apple | 0.9136 | 0.9031 |
| 香蕉 / 苹果（中文） | 0.5710 | 0.6391 |
| Banana / Apple（英文） | 0.5731 | 0.7190 |

英文香蕉句对英文苹果句 0.7190，高于对应中文香蕉句 0.6716；上下文可能提高目标分数但不保证提高排名。短词跨语言对齐不稳定，具体原因未证实。相似度不是概率。

### 工具检索实验

6 个模拟英文工具描述，8 个正样本、2 个无对应能力的探索样本。每工具一个 Chunk，首次索引 212.29ms。基线为简化连续子串匹配，不是生产 search_tools 或 BM25。

| 方法 | Hit@1 | Hit@3 | 平均查询延迟 |
|---|---:|---:|---:|
| Keyword | 1/8 (12.5%) | 1/8 (12.5%) | 0.0290ms |
| Semantic | 8/8 (100%) | 8/8 (100%) | 20.90ms |

| Query | Top-1 | Score | Top-2 score |
|---|---|---:|---:|
| list_pages | list_pages | 0.7285 | 0.4886 |
| browser tabs | list_pages | 0.6557 | 0.5964 |
| 浏览器打开了哪些网页 | list_pages | 0.7237 | 0.5575 |
| 帮我看看本地文件的内容 | read_file | 0.7477 | 0.5451 |
| 在项目源码中查找字符串 | search_code | 0.6402 | 0.5028 |
| 现在几点了 | get_current_time | 0.6122 | 0.4185 |
| 给当前网页截个图 | take_screenshot | 0.7415 | 0.5844 |
| 加载技能的操作指南 | load_skill | 0.7098 | 0.4224 |

负样本：晚餐查询 get_current_time 0.4918；读取浏览器网页内容 list_pages 0.6696、take_screenshot 0.6520、read_file 0.5778，实际无对应读取能力。阈值 0.6 可保留全部正样本并拒绝晚餐，但不能拒绝能力缺失查询；0.67 会误拒正样本。Score Margin 仅辅助判断歧义，不是置信度。小样本、候选区分明显、单次本地性能测试，不代表大规模效果。

结论：精确工具名可短路，普通关键词和语义召回可互补；LLM 再判断能力，Harness 继续执行权限/参数校验。缓存应包含内容 hash、provider/model/version 及相关向量配置；更换空间需要重建索引。混合检索、Reranker、minScore、持久化与 Agent 接入均未实现。

## 最终验收与下一课

学习者本地报告：35 + 44 + 48 + 40 + 46 = 213 新增测试；全量 49 文件、1304/1304、1.21s，npm run typecheck 无错误。AI 核对远程 29ffaddee6c1d6650a0e36877d4af3c800be67f8 的 RAG 源码与提交文件列表，未独立执行测试或覆盖率。源码及两个实验脚本已推送。

Day19 Codebase Retrieval：先讨论安全文件扫描/过滤，再按单 Task 推进代码切分、内容 hash 增量更新、持久化及旧索引原子替换；具体范围按实践调整。Day20 Context Engineering、Day21 综合验收保持。今日结束，不追加开发。
