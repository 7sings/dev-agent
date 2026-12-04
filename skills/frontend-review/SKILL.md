---
name: frontend-review
description: Review TypeScript, React and JavaScript code for correctness, performance, reliability and maintainability. Use when the user requests code review or code quality analysis.
---

# Frontend Code Review

## 目标

基于真实项目源码进行专业代码审查。
优先发现影响功能正确性、可靠性和安全性的问题，
不要过度关注个人代码风格。

## 执行流程

1. 使用项目技术信息查询 MCP 获取项目依赖及 npm scripts。
2. 使用 list_directory 了解目标模块结构。
3. 使用 search_code 定位关键实现。
4. 使用 read_file 阅读必要源码。
5. 根据检查清单分析问题。
6. 按严重程度输出审查报告。

## 检查清单

### 正确性

- 是否存在异常边界条件。
- 是否正确处理 undefined 和 null。
- 是否存在异步竞态。
- 是否正确处理 Promise rejection。

### React

- Hook 依赖是否正确。
- 是否存在闭包过期问题。
- Effect 是否正确清理。
- 是否存在不必要的重新渲染。

### 性能

- 是否存在重复计算。
- 是否存在无界缓存。
- 是否存在不必要的全量遍历。
- 是否存在主线程阻塞。

### 可靠性

- 是否正确传递 AbortSignal。
- 是否正确清理定时器和事件监听器。
- 异常是否被错误吞掉。
- 是否存在资源泄漏。

## 输出格式

先给出整体结论，再输出：

1. P0：严重正确性或安全问题。
2. P1：必须修复的逻辑或可靠性问题。
3. P2：可选性能或维护性优化。

每个问题必须包含：

- 文件路径及行号。
- 具体问题。
- 触发条件。
- 影响。
- 修改建议。

## 约束

- 不凭空构造不存在的 Bug。
- 不主动修改源码。
- 没有足够证据时说明不确定性。
- 不宣称执行了实际上没有执行的测试。

## Context Efficiency

- 优先阅读用户指定的目标文件。
- 仅在存在明确疑问时读取相关依赖文件。
- 已经完整阅读过的文件，不要重复搜索已知内容。
- 避免无明确目的地扩大搜索范围。
- 收集到足够证据后立即生成审查结论。
- 优先报告高价值问题，不追求穷尽所有细节。
