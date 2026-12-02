
import {
    StateSchema,
    StateGraph,
    START,
    END,
    ReducedValue,
} from '@langchain/langgraph';

import { z } from 'zod';


import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

// TODO 1:
// 定义共享 State Schema
const WorkflowState = new StateSchema({
    input: z.string(),
    normalized: z.string().optional(),
    charCount: z.number().optional(),
    wordCount: z.number().optional(),
    summary: z.string().optional(),
    logs: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) => {
                // TODO 1：实现日志累加
                return [...current, ...update];
            },
        }
    ),

    executedNodes: new ReducedValue(
        z.number().default(0),
        {
            reducer: (current, update) => {
                // TODO 2：实现执行次数累加
                return current + update;
            },
        }
    ),
});


// TODO 2:
// 实现 normalize 节点
// 去除首尾空格并转为小写
function normalize(state: typeof WorkflowState.State) {
    // Your code
    return {
        normalized: state.input.trim().toLowerCase(),
        logs: ['normalize executed'],
        executedNodes: 1
    }
}


// TODO 3:
// 实现 analyze 节点
// 统计字符数（包含中间空格）
// 统计单词数（连续空白作为分隔符）
// 空字符串的单词数应为 0
function analyze(state: typeof WorkflowState.State) {
    const { normalized } = state;
    if (normalized === undefined) {
        throw new Error('normalized 字段未定义');
    }
    // Your code
    return {
        charCount: normalized.length,
        wordCount: normalized.split(/\s+/).filter(Boolean).length,
        logs: ['analyze executed'],
        executedNodes: 1
    }
}


// TODO 4:
// 实现 summarize 节点
// 输出 Characters: 15, Words: 2
function summarize(state: typeof WorkflowState.State) {
    const { charCount, wordCount } = state;

    if (charCount === undefined || wordCount === undefined) {
        throw new Error('Analysis result is missing');
    }

    return {
        summary: `Characters: ${charCount}, Words: ${wordCount}`,
        logs: ['summarize executed'],
        executedNodes: 1,
    };
}


// TODO 5:
// 使用 addNode 注册三个节点
// 使用 addEdge 串联执行流程
// START -> normalize -> analyze -> summarize -> END

const graph = new StateGraph(WorkflowState).addNode('normalize', normalize)
    .addNode('analyze', analyze)
    .addNode('summarize', summarize)
    .addEdge(START, 'normalize')
    .addEdge('normalize', 'analyze')
    .addEdge('analyze', 'summarize')
    .addEdge('summarize', END)
    // Your code
    .compile();


// TODO 6:
// 执行 Graph
// const result = await graph.invoke({
//     input: '   Hello LangGraph   ',
// });

// console.log(result);

// const cases = [
//     {
//         name: '普通文本与首尾空格',
//         input: '   Hello LangGraph   ',
//         normalized: 'hello langgraph',
//         charCount: 15,
//         wordCount: 2,
//     },
//     {
//         name: '大写转换',
//         input: 'HELLO',
//         normalized: 'hello',
//         charCount: 5,
//         wordCount: 1,
//     },
//     {
//         name: '纯空白字符串',
//         input: '  ',
//         normalized: '',
//         charCount: 0,
//         wordCount: 0,
//     },
//     {
//         name: '连续空格',
//         input: 'hello   world',
//         normalized: 'hello   world',
//         charCount: 13,
//         wordCount: 2,
//     },
//     {
//         name: '空字符串',
//         input: '',
//         normalized: '',
//         charCount: 0,
//         wordCount: 0,
//     },
//     {
//         name: '换行符与制表符',
//         input: 'Hello\n\tWorld',
//         normalized: 'hello\n\tworld',
//         charCount: 12,
//         wordCount: 2,
//     },
// ];

// let passed = 0;
// let failed = 0;

// const start = performance.now();

// console.log('\n🧪 LangGraph Basic Tests\n');

// for (const item of cases) {
//     try {
//         const result = await graph.invoke({
//             input: item.input,
//         });

//         assert.deepEqual(result, {
//             input: item.input,
//             normalized: item.normalized,
//             charCount: item.charCount,
//             wordCount: item.wordCount,
//             summary:
//                 `Characters: ${item.charCount}, ` +
//                 `Words: ${item.wordCount}`,
//         });

//         passed++;
//         console.log(`✅ ${item.name}`);
//     } catch (error) {
//         failed++;
//         console.error(`❌ ${item.name}`);
//         console.error(error);
//     }
// }

// console.log('\n' + '='.repeat(45));
// console.log(`Total:   ${passed + failed}`);
// console.log(`Passed:  ${passed} ✅`);
// console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
// console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
// console.log('='.repeat(45));

// if (failed > 0) {
//     process.exitCode = 1;
// }


let passed = 0;
let failed = 0;

const start = performance.now();

async function test(
    name: string,
    fn: () => void | Promise<void>
) {
    try {
        await fn();
        passed++;
        console.log(`✅ ${name}`);
    } catch (error) {
        failed++;
        console.error(`❌ ${name}`);
        console.error(error);
    }
}

const expectedLogs = [
    'normalize executed',
    'analyze executed',
    'summarize executed',
];

console.log('\n🧪 LangGraph Reducer Tests\n');

await test('Case 1: 完整业务状态正确', async () => {
    const result = await graph.invoke({
        input: '   Hello LangGraph   ',
    });

    assert.deepEqual(result, {
        input: '   Hello LangGraph   ',
        normalized: 'hello langgraph',
        charCount: 15,
        wordCount: 2,
        summary: 'Characters: 15, Words: 2',
        logs: expectedLogs,
        executedNodes: 3,
    });
});

await test('Case 2: 日志按节点顺序累加', async () => {
    const result = await graph.invoke({
        input: 'Hello',
    });

    assert.deepEqual(result.logs, expectedLogs);
});

await test('Case 3: 执行次数正确累加', async () => {
    const result = await graph.invoke({
        input: 'Hello',
    });

    assert.equal(result.executedNodes, 3);
});

await test('Case 4: 保留初始日志并继续累加', async () => {
    const result = await graph.invoke({
        input: 'Hello',
        logs: ['workflow started'],
    });

    assert.deepEqual(result.logs, [
        'workflow started',
        ...expectedLogs,
    ]);
});

await test('Case 5: 基于初始计数继续累加', async () => {
    const result = await graph.invoke({
        input: 'Hello',
        executedNodes: 10,
    });

    assert.equal(result.executedNodes, 13);
});

await test('Case 6: 空字符串仍然执行三个节点', async () => {
    const result = await graph.invoke({
        input: '',
    });

    assert.equal(result.normalized, '');
    assert.equal(result.charCount, 0);
    assert.equal(result.wordCount, 0);
    assert.equal(result.summary, 'Characters: 0, Words: 0');
    assert.equal(result.executedNodes, 3);
    assert.deepEqual(result.logs, expectedLogs);
});

await test('Case 7: 多次 invoke 状态隔离', async () => {
    const first = await graph.invoke({
        input: 'First',
        logs: ['custom log'],
        executedNodes: 100,
    });

    const second = await graph.invoke({
        input: 'Second',
    });

    assert.equal(first.executedNodes, 103);
    assert.equal(second.executedNodes, 3);

    assert.deepEqual(first.logs, [
        'custom log',
        ...expectedLogs,
    ]);

    assert.deepEqual(second.logs, expectedLogs);
});

await test('Case 8: 并发 invoke 状态隔离', async () => {
    const [first, second] = await Promise.all([
        graph.invoke({
            input: 'First',
            executedNodes: 10,
            logs: ['first'],
        }),
        graph.invoke({
            input: 'Second',
            executedNodes: 20,
            logs: ['second'],
        }),
    ]);

    assert.equal(first.executedNodes, 13);
    assert.equal(second.executedNodes, 23);

    assert.deepEqual(first.logs, [
        'first',
        ...expectedLogs,
    ]);

    assert.deepEqual(second.logs, [
        'second',
        ...expectedLogs,
    ]);
});

await test('Case 9: 不修改调用方传入的日志数组', async () => {
    const initialLogs = ['initial'];

    await graph.invoke({
        input: 'Hello',
        logs: initialLogs,
    });

    assert.deepEqual(initialLogs, ['initial']);
});

await test('Case 10: analyze 拒绝缺失上游状态', () => {
    assert.throws(() => {
        return analyze({
            input: 'Hello',
            logs: [],
            executedNodes: 0,
            normalized: undefined,
            charCount: undefined,
            wordCount: undefined,
            summary: undefined
        });
    }, /normalized/);
});

await test('Case 11: summarize 拒绝缺失统计结果', () => {
    assert.throws(() => {
        summarize({
            input: 'Hello',
            logs: [],
            executedNodes: 0,
            normalized: undefined,
            charCount: undefined,
            wordCount: undefined,
            summary: undefined
        });
    }, /Analysis result is missing/);
});

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${passed + failed}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
