
import {
    StateSchema,
    StateGraph,
    START,
    END,
    ReducedValue,
} from '@langchain/langgraph';

import { z } from 'zod';

import { setTimeout as sleep } from 'node:timers/promises';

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
            reducer: (current, update) => current + update,
        }
    )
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
async function countWords(state: typeof WorkflowState.State) {
    const { normalized } = state;
    if (normalized === undefined) {
        throw new Error('normalized 字段未定义');
    }
    // console.log('[countWords] start');

    await sleep(1000);
    const wordCount = normalized.split(/\s+/).filter(Boolean).length;
    // console.log('[countWords] end');
    // Your code
    return {
        wordCount,
        logs: ['countWords executed'],
        executedNodes: 1
    }
}

async function countCharacters(state: typeof WorkflowState.State) {
    const { normalized } = state;
    if (normalized === undefined) {
        throw new Error('normalized 字段未定义');
    }
    // console.log('[countChars] start');
    await sleep(1000);
    const charCount = normalized.length;
    // console.log('[countChars] end');
    // Your code
    return {
        charCount,
        logs: ['countCharacters executed'],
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
// START -> normalize -> countCharacters | countWords -> summarize -> END

const graph = new StateGraph(WorkflowState).addNode('normalize', normalize)
    .addNode('countCharacters', countCharacters)
    .addNode('countWords', countWords)
    .addNode('summarize', summarize)
    .addEdge(START, 'normalize')
    .addEdge('normalize', 'countCharacters')
    .addEdge('normalize', 'countWords')
    .addEdge(['countCharacters', 'countWords'], 'summarize')
    .addEdge('summarize', END)
    // Your code
    .compile();


// const start = performance.now();

// const result = await graph.invoke({
//     input: '   Hello LangGraph   ',
// });

// console.log(result);

// console.log(
//     `Time: ${(performance.now() - start).toFixed(2)}ms`
// );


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

const parallelLogs = [
    'countCharacters executed',
    'countWords executed',
];

console.log('\n🧪 LangGraph Parallel Tests\n');

await test('Case 1: 并行节点业务结果正确', async () => {
    const result = await graph.invoke({
        input: '   Hello LangGraph   ',
    });

    assert.equal(result.input, '   Hello LangGraph   ');
    assert.equal(result.normalized, 'hello langgraph');
    assert.equal(result.charCount, 15);
    assert.equal(result.wordCount, 2);
    assert.equal(
        result.summary,
        'Characters: 15, Words: 2'
    );
});

await test('Case 2: 并行计数正确累加', async () => {
    const result = await graph.invoke({
        input: 'Hello',
    });

    assert.equal(result.executedNodes, 4);
});

await test('Case 3: 并行日志完整且没有重复', async () => {
    const result = await graph.invoke({
        input: 'Hello',
    });

    assert.equal(result.logs.length, 4);

    assert.deepEqual(
        result.logs.slice(1, 3).sort(),
        [...parallelLogs].sort()
    );
});

await test('Case 4: Fan-out 和 Fan-in 顺序正确', async () => {
    const result = await graph.invoke({
        input: 'Hello',
    });

    assert.equal(
        result.logs[0],
        'normalize executed'
    );

    assert.equal(
        result.logs.at(-1),
        'summarize executed'
    );

    assert.equal(
        result.logs.filter(
            log => log === 'summarize executed'
        ).length,
        1
    );
});

await test('Case 5: 空字符串正确处理', async () => {
    const result = await graph.invoke({
        input: '',
    });

    assert.equal(result.charCount, 0);
    assert.equal(result.wordCount, 0);
    assert.equal(
        result.summary,
        'Characters: 0, Words: 0'
    );

    assert.equal(result.executedNodes, 4);
});

await test('Case 6: 初始计数与日志正确合并', async () => {
    const result = await graph.invoke({
        input: 'Hello',
        executedNodes: 10,
        logs: ['initial'],
    });

    assert.equal(result.executedNodes, 14);
    assert.equal(result.logs.length, 5);
    assert.equal(result.logs[0], 'initial');
});

await test('Case 7: 并发 invoke 状态隔离', async () => {
    const [first, second] = await Promise.all([
        graph.invoke({
            input: 'Hello',
            executedNodes: 10,
        }),
        graph.invoke({
            input: 'Hello World',
            executedNodes: 20,
        }),
    ]);

    assert.equal(first.executedNodes, 14);
    assert.equal(second.executedNodes, 24);

    assert.equal(first.charCount, 5);
    assert.equal(second.charCount, 11);

    assert.equal(first.wordCount, 1);
    assert.equal(second.wordCount, 2);
});

await test('Case 8: 缺少 Reducer 时拒绝并发更新', async () => {
    const ConflictState = new StateSchema({
        count: z.number().default(0),
    });

    const conflictGraph = new StateGraph(ConflictState)
        .addNode('first', () => ({ count: 1 }))
        .addNode('second', () => ({ count: 1 }))
        .addEdge(START, 'first')
        .addEdge(START, 'second')
        .addEdge('first', END)
        .addEdge('second', END)
        .compile();

    await assert.rejects(
        () => conflictGraph.invoke({ count: 0 }),
        /LastValue|Invalid update|INVALID_CONCURRENT_GRAPH_UPDATE/i
    );
});

await test('Case 9: 并行节点读取同一阶段的状态', async () => {
    const SnapshotState = new StateSchema({
        count: new ReducedValue(
            z.number().default(0),
            {
                reducer: (current, update) =>
                    current + update,
            }
        ),
        firstObserved: z.number().optional(),
        secondObserved: z.number().optional(),
    });

    const snapshotGraph = new StateGraph(SnapshotState)
        .addNode('first', (state) => ({
            count: 1,
            firstObserved: state.count,
        }))
        .addNode('second', async (state) => {
            await sleep(20);

            return {
                count: 1,
                secondObserved: state.count,
            };
        })
        .addEdge(START, 'first')
        .addEdge(START, 'second')
        .addEdge('first', END)
        .addEdge('second', END)
        .compile();

    const result = await snapshotGraph.invoke({
        count: 10,
    });

    assert.equal(result.firstObserved, 10);
    assert.equal(result.secondObserved, 10);
    assert.equal(result.count, 12);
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
