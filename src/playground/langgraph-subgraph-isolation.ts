
import {
    StateSchema,
    StateGraph,
    ReducedValue,
    START,
    END,
} from '@langchain/langgraph';

import { z } from 'zod';

// ==============================
// Parent State
// ==============================

const ParentStateSchema = new StateSchema({
    taskId: z.string(),

    code: z.string(),

    summary: z.string().optional(),

    report: z.string().optional(),
});

type ParentState = typeof ParentStateSchema.State;

// ==============================
// Child State
// ==============================

const ChildStateSchema = new StateSchema({
    source: z.string(),

    lineCount: z.number().int().nonnegative().optional(),

    todoCount: z.number().int().nonnegative().optional(),

    rawToolResults: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) => [
                ...current,
                ...update,
            ],
        }
    ),

    analysisMessages: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) => [
                ...current,
                ...update,
            ],
        }
    ),

    summary: z.string().optional(),
});

type ChildState = typeof ChildStateSchema.State;

const executionCounts = {
    prepare: 0,
    analyzeCode: 0,
    inspectCode: 0,
    summarize: 0,
    generateReport: 0,
};

// 仅用于实验观测，不属于 Graph State
const observations = {
    rawToolResultChars: 0,
    childStateChars: 0,
    parentUpdateChars: 0,
};

// ==============================
// Child Graph
// ==============================

function inspectCode(
    state: ChildState
): Partial<ChildState> {
    executionCounts.inspectCode++;
    const { source } = state;
    // TODO 1:
    // 统计 source 的 lineCount 和 todoCount
    // 规则与 Task 1 相同
    //
    // 模拟一个很大的工具调用结果：
    // const rawToolResult = state.source.repeat(100);
    //
    // 返回：
    // lineCount
    // todoCount
    // rawToolResults: [rawToolResult]
    // analysisMessages: ['Code inspection completed']
    const lines = source.split(/\r?\n/);
    const lineCount = source === '' ? 0 : lines.length;
    const todoCount = lines.filter(item => item.includes('TODO')).length;
    const rawToolResult = state.source.repeat(100);
    return {
        lineCount,
        todoCount,
        rawToolResults: [rawToolResult],
        analysisMessages: ['Code inspection completed']
    }
}

function summarize(
    state: ChildState
): Partial<ChildState> {
    executionCounts.summarize++;
    const { lineCount, todoCount } = state;
    // TODO 2:
    // 校验 lineCount、todoCount
    // 注意 0 是合法值
    //
    // 返回：
    // summary: `Lines: ${lineCount}, TODOs: ${todoCount}`
    // analysisMessages: ['Summary generated']
    if (lineCount === undefined || todoCount === undefined) {
        throw new Error('Invalid lineCount or toDoCount value!');
    }
    return {
        summary: `Lines: ${lineCount}, TODOs: ${todoCount}`,
        analysisMessages: ['Summary generated']
    }
}

// TODO 3:
// 构建并编译 childGraph
//
// START
//   -> inspectCode
//   -> summarize
//   -> END

// ==============================
// Parent Graph
// ==============================

const childGraph = new StateGraph(ChildStateSchema)
    .addNode('inspectCode', inspectCode)
    .addNode('summarize', summarize)
    .addEdge(START, 'inspectCode')
    .addEdge('inspectCode', 'summarize')
    .addEdge('summarize', END)
    .compile()

function prepare(
    state: ParentState
): Partial<ParentState> {
    executionCounts.prepare++;

    // TODO 4:
    // 对 code 执行 trim()
    return {
        code: state.code.trim()
    }
}

async function analyzeCode(
    state: ParentState
): Promise<Partial<ParentState>> {
    executionCounts.analyzeCode++;

    // TODO 5:
    // 调用 childGraph.invoke()
    //
    // 只传递：
    // { source: state.code }
    //
    // 不要传入整个 ParentState
    const result = await childGraph.invoke({
        source: state.code
    });

    // TODO 6:
    // 获取子图执行结果
    // 校验 result.summary 存在
    //
    // 记录实验观测数据：
    //
    // observations.rawToolResultChars
    // = result.rawToolResults 所有字符串长度之和
    //
    // observations.childStateChars
    // = JSON.stringify(result).length
    if (!result.summary) {
        throw new Error('No summary!');
    }
    observations.rawToolResultChars = result.rawToolResults.reduce((total, prev) => {
        return total + prev.length;
    }, 0);
    observations.childStateChars = JSON.stringify(result).length;
    // TODO 7:
    // 创建 ParentState 的局部更新对象
    //
    // const update = {
    //     summary: result.summary,
    // };
    //
    // observations.parentUpdateChars
    // = JSON.stringify(update).length
    //
    // 只返回 update
    // 不要直接返回整个子图结果
    const update = {
        summary: result.summary
    }
    observations.parentUpdateChars = JSON.stringify(update).length;

    return update;
}

function generateReport(
    state: ParentState
): Partial<ParentState> {
    executionCounts.generateReport++;
    const { taskId, summary } = state;
    // TODO 8:
    // 校验 summary 存在
    //
    // 返回 report:
    // `[${state.taskId}] ${state.summary}`
    if (!summary) {
        throw new Error('No summary exists');
    }
    return {
        report: `[${state.taskId}] ${state.summary}`
    }
}

// TODO 9:
// 构建并编译 parentGraph
//
// START
//   -> prepare
//   -> analyzeCode
//   -> generateReport
//   -> END
//
// 注意这里注册的是普通异步 Node：
//
// .addNode('analyzeCode', analyzeCode)

const parentGraph = new StateGraph(ParentStateSchema)
    .addNode('prepare', prepare)
    .addNode('analyzeCode', analyzeCode)
    .addNode('generateReport', generateReport)
    .addEdge(START, 'prepare')
    .addEdge('prepare', 'analyzeCode')
    .addEdge('analyzeCode', 'generateReport')
    .addEdge('generateReport', END)
    .compile()

// ==============================
// Experiment
// ==============================

const sampleCode = `
const count = 0;
// TODO: add validation
function increment() {
    return count + 1;
}
// TODO: add tests
`;

// TODO 10:
// 调用 parentGraph.invoke()
//
// 输入：
// {
//     taskId: 'review-1',
//     code: sampleCode,
// }
//
// 输出：
// 1. 父图最终 State
// 2. executionCounts
// 3. observations
// 4. Object.keys(result)
//
// 不要打印完整 rawToolResults
const result = await parentGraph.invoke({
    taskId: 'review-1',
    code: sampleCode
});

console.log('final result: ', result)
console.log('executionCounts: ')
console.log(executionCounts)
console.log('observations');
console.dir(observations);
console.log('keys of result', Object.keys(result));
