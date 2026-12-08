
import {
    StateSchema,
    StateGraph,
    START,
    END,
} from '@langchain/langgraph';

import { z } from 'zod';

// 父图和子图使用同一个 StateSchema
const ReviewState = new StateSchema({
    code: z.string(),

    lineCount: z.number().int().nonnegative().optional(),

    todoCount: z.number().int().nonnegative().optional(),

    report: z.string().optional(),
});

type State = typeof ReviewState.State;

const executionCounts = {
    prepare: 0,
    countLines: 0,
    detectTodos: 0,
    generateReport: 0,
};

function resetExecutionCounts() {
    executionCounts.countLines = 0;
    executionCounts.prepare = 0;
    executionCounts.detectTodos = 0;
    executionCounts.generateReport = 0;
}

function printExecutionCounts() {
    console.log('executionCounts: ')
    console.dir(executionCounts);
}

// ==============================
// Child Graph
// ==============================

function countLines(state: State): Partial<State> {
    executionCounts.countLines++;
    const { code } = state;
    // TODO 1:
    // 统计代码行数
    //
    // 空字符串返回 0
    // 非空字符串按照换行符分割
    // 兼容 LF 和 CRLF
    //
    // 返回 lineCount
    return {
        lineCount: code === ''
            ? 0
            : code.split(/\r?\n/).length,
    }
}

function detectTodos(state: State): Partial<State> {
    executionCounts.detectTodos++;
    const { code } = state;
    // TODO 2:
    // 按行分割 code
    // 统计包含 'TODO' 的行数
    // 区分大小写
    //
    // 同一行出现多个 TODO 也只计为 1
    //
    // 返回 todoCount
    const lines = code.split(/\r?\n/);
    const toDoLines = lines.filter(item => item.includes('TODO'));
    return {
        todoCount: toDoLines.length
    }
}

// TODO 3:
// 构建并编译子图 analyzeCodeGraph
//
// START
//   -> countLines
//   -> detectTodos
//   -> END
const analyzeCodeGraph = new StateGraph(ReviewState)
    .addNode('countLines', countLines)
    .addNode('detectTodos', detectTodos)
    .addEdge(START, 'countLines')
    .addEdge('countLines', 'detectTodos')
    .addEdge('detectTodos', END)
    .compile()

// ==============================
// Parent Graph
// ==============================

function prepare(state: State): Partial<State> {
    executionCounts.prepare++;

    // TODO 4:
    // 对 code 执行 trim()
    // 返回更新后的 code
    return {
        code: state.code.trim()
    }
}

function generateReport(state: State): Partial<State> {
    executionCounts.generateReport++;
    const { lineCount, todoCount } = state;
    // TODO 5:
    // 校验 lineCount 和 todoCount
    // 必须不为 undefined
    // 注意 0 是合法值
    //
    // 返回 report:
    // `Lines: ${lineCount}, TODOs: ${todoCount}`
    if (lineCount === undefined || todoCount === undefined) {
        throw new Error('Invalid lineCount or toDoCount value!');
    }

    return {
        report: `Lines: ${lineCount}, TODOs: ${todoCount}`
    }
}

// TODO 6:
// 构建并编译父图
//
// START
//   -> prepare
//   -> analyzeCode
//   -> generateReport
//   -> END
//
// 重点：直接注册已编译的子图
//
// .addNode('analyzeCode', analyzeCodeGraph)

// ==============================
// Experiments
// ==============================
const parentGraph = new StateGraph(ReviewState)
    .addNode('prepare', prepare)
    .addNode('analyzeCode', analyzeCodeGraph)
    .addNode('generateReport', generateReport)
    .addEdge(START, 'prepare')
    .addEdge('prepare', 'analyzeCode')
    .addEdge('analyzeCode', 'generateReport')
    .addEdge('generateReport', END)
    .compile();

const sampleCode = `
const count = 0;
// TODO: add validation
function increment() {
    return count + 1;
}
// TODO: add tests
`;

// TODO 7:
// 单独调用 analyzeCodeGraph.invoke()
//
// 输入 { code: sampleCode.trim() }
//
// 输出结果和 executionCounts
const analyzeRes = await analyzeCodeGraph.invoke({
    code: sampleCode.trim()
});

console.log('analyze code graph result: ', analyzeRes);

printExecutionCounts()
// TODO 8:
// 重置 executionCounts
//
// 调用父图 graph.invoke()
//
// 输入 { code: sampleCode }
//
// 输出结果和 executionCounts
resetExecutionCounts();

const result = await parentGraph.invoke({
    code: sampleCode
});

console.log('parent graph result: ', result);
printExecutionCounts()