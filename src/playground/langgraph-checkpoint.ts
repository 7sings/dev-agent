
import {
    StateSchema,
    ReducedValue,
    StateGraph,
    START,
    END,
    MemorySaver,
} from '@langchain/langgraph';

import { z } from 'zod';

const CounterState = new StateSchema({
    amount: z.number().int(),

    // TODO 1:
    // count: number
    // ReducedValue 累加，默认值为 0
    count: new ReducedValue(
        z.number().default(0),
        {
            reducer: (current, update) => current + update,
        }
    ),
    // TODO 2:
    // logs: string[]
    // ReducedValue 数组追加，默认值为 []
    logs: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) => [...current, ...update],
        }
    ),

    // TODO 3:
    // executions: number
    // ReducedValue 累加，默认值为 0
    executions: new ReducedValue(
        z.number().default(0),
        {
            reducer: (current, update) => current + update,
        }
    )
});

type State = typeof CounterState.State;

function increment(state: State): Partial<State> {
    // TODO 4:
    // 计算本次更新后的 count
    //
    // 日志格式：
    // Increment: 0 + 5 = 5
    const newCount = state.count + state.amount;
    const newLog = `Increment: ${state.count} + ${state.amount} = ${newCount}`;

    // TODO 5:
    // 返回 State 增量
    //
    // count: 本次 amount
    // logs: [本次日志]
    // executions: 1
    return {
        count: state.amount,
        logs: [newLog],
        executions: 1
    }
}

const checkpointer = new MemorySaver();

// // TODO 6:
// // 创建 StateGraph
// // 注册 increment
// // START -> increment -> END
// // compile 时注入 checkpointer
const graph = new StateGraph(CounterState)
    .addNode('increment', increment)
    .addEdge(START, 'increment')
    .addEdge('increment', END)
    .compile({ checkpointer });
// // TODO 7:
// // 构造 Thread A 和 Thread B 的 config
// //
// // configurable: {
// //     thread_id: 'thread-A'
// // }
// const threadAConfig = {
//     configurable: {
//         thread_id: 'thread-A'
//     }
// };

// const threadBConfig = {
//     configurable: {
//         thread_id: 'thread-B'
//     }
// };

// // TODO 8:
// // 按照下面的实验顺序调用 graph.invoke()
// // 输出每次调用后的 State

// // 次数	Thread	输入 amount	预期 count	executions
// // 1	A	5	5	1
// // 2	A	3	8	2
// // 3	B	10	10	1
// // 4	A	-2	6	3
// // 5	B	20	30	2

// let result = await graph.invoke({ amount: 5 }, threadAConfig);
// console.log(result, 'Thread A - Step 1');
// result = await graph.invoke({ amount: 3 }, threadAConfig);
// console.log(result, 'Thread A - Step 2');
// result = await graph.invoke({ amount: 10 }, threadBConfig);
// console.log(result, 'Thread B - Step 3');
// result = await graph.invoke({ amount: -2 }, threadAConfig);
// console.log(result, 'Thread A - Step 4');
// result = await graph.invoke({ amount: 20 }, threadBConfig);
// console.log(result, 'Thread B - Step 5');


// console.log('\n===== Latest State =====\n');

// // TODO 1:
// // 使用 graph.getState 获取 Thread A 的最新快照
// const latestStateA = await graph.getState(threadAConfig);
// console.log('Thread A Latest State:', latestStateA);

// // TODO 2:
// // 使用 graph.getState 获取 Thread B 的最新快照
// const latestStateB = await graph.getState(threadBConfig);
// console.log('Thread B Latest State:', latestStateB);

// // TODO 3:
// // 分别输出以下字段：
// //
// // values
// // next
// // config
// // metadata
// // createdAt
// // parentConfig
// // tasks



// console.log('\n===== Thread A History =====\n');

// let checkpointCount = 0;

// // TODO 1:
// // 使用 for await...of 遍历
// // graph.getStateHistory(threadAConfig)
// for await (const snapshot of graph.getStateHistory(threadAConfig)) {

//     // TODO 2:
//     // 每次遍历增加 checkpointCount
//     checkpointCount++;
//     //// TODO 3:
//     //  输出以下信息：
//     //
//     // checkpointId:
//     // snapshot.config.configurable?.checkpoint_id
//     //
//     // step:
//     // snapshot.metadata?.step
//     //
//     // source:
//     // snapshot.metadata?.source
//     //
//     // amount:
//     // snapshot.values.amount
//     //
//     // count:
//     // snapshot.values.count
//     //
//     // executions:
//     // snapshot.values.executions
//     //
//     // next:
//     // snapshot.next
//     console.log('checkPointId:', snapshot.config.configurable?.checkpoint_id);
//     console.log('step:', snapshot.metadata?.step);
//     console.log('source:', snapshot.metadata?.source);
//     console.log('amount:', snapshot.values.amount);
//     console.log('count:', snapshot.values.count);
//     console.log('executions:', snapshot.values.executions);
//     console.log('next:', snapshot.next);

// }




// console.log('Total checkpoints:', checkpointCount);

import assert from 'node:assert/strict';

let passed = 0;
let failed = 0;

const startedAt = performance.now();

async function test(
    name: string,
    fn: () => Promise<void>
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

function createConfig(name: string) {
    return {
        configurable: {
            thread_id: `test-${name}`,
        },
    };
}

console.log('\n🧪 Checkpoint Tests\n');

// Case 1
await test('首次执行正确初始化 State', async () => {
    const config = createConfig('initial');

    const result = await graph.invoke(
        { amount: 5 },
        config
    );

    assert.equal(result.count, 5);
    assert.equal(result.executions, 1);
    assert.deepEqual(result.logs, [
        'Increment: 0 + 5 = 5',
    ]);
});

// Case 2
await test('同一 Thread 连续执行时累积状态', async () => {
    const config = createConfig('accumulate');

    await graph.invoke({ amount: 5 }, config);

    const result = await graph.invoke(
        { amount: 3 },
        config
    );

    assert.equal(result.count, 8);
    assert.equal(result.amount, 3);
    assert.equal(result.executions, 2);
    assert.equal(result.logs.length, 2);
});

// Case 3
await test('不同 Thread 的状态相互隔离', async () => {
    const a = createConfig('isolation-A');
    const b = createConfig('isolation-B');

    await graph.invoke({ amount: 5 }, a);
    await graph.invoke({ amount: 100 }, b);

    const result = await graph.invoke(
        { amount: 3 },
        a
    );

    const snapshotB = await graph.getState(b);

    assert.equal(result.count, 8);
    assert.equal(snapshotB.values.count, 100);
    assert.equal(snapshotB.values.executions, 1);
});

// Case 4
await test('负数增量正确应用 Reducer', async () => {
    const config = createConfig('negative');

    await graph.invoke({ amount: 10 }, config);

    const result = await graph.invoke(
        { amount: -4 },
        config
    );

    assert.equal(result.count, 6);
    assert.equal(result.executions, 2);
});

// Case 5
await test('零增量仍然记录节点执行', async () => {
    const config = createConfig('zero');

    const result = await graph.invoke(
        { amount: 0 },
        config
    );

    assert.equal(result.count, 0);
    assert.equal(result.executions, 1);
    assert.equal(result.logs.length, 1);
});

// Case 6
await test('getState 返回最新已提交状态', async () => {
    const config = createConfig('latest');

    const result = await graph.invoke(
        { amount: 7 },
        config
    );

    const snapshot = await graph.getState(config);

    assert.deepEqual(snapshot.values, result);
    assert.deepEqual(snapshot.next, []);
    assert.deepEqual(snapshot.tasks, []);
});

// Case 7
await test('不存在的 Thread 没有历史快照', async () => {
    const config = createConfig('not-found');

    const snapshot = await graph.getState(config);

    assert.deepEqual(snapshot.values, {});
    assert.deepEqual(snapshot.next, []);

    let count = 0;

    for await (const _ of graph.getStateHistory(config)) {
        count++;
    }

    assert.equal(count, 0);
});

// Case 8
await test('每次 invoke 产生多个 Checkpoint', async () => {
    const config = createConfig('history-count');

    await graph.invoke({ amount: 5 }, config);
    await graph.invoke({ amount: 3 }, config);
    await graph.invoke({ amount: -2 }, config);

    let count = 0;

    for await (const _ of graph.getStateHistory(config)) {
        count++;
    }

    // 验证当前版本及当前 Graph 的行为
    assert.equal(count, 9);
});

// Case 9
await test('历史快照按照 Step 倒序返回', async () => {
    const config = createConfig('history-order');

    await graph.invoke({ amount: 5 }, config);
    await graph.invoke({ amount: 3 }, config);

    const steps: number[] = [];

    for await (const snapshot of graph.getStateHistory(config)) {
        const step = snapshot.metadata?.step;

        assert.equal(typeof step, 'number');

        steps.push(step as number);
    }

    assert.deepEqual(steps, [4, 3, 2, 1, 0, -1]);
});

// Case 10
await test('Checkpoint 记录待执行节点', async () => {
    const config = createConfig('pending-node');

    await graph.invoke({ amount: 5 }, config);

    let found = false;

    for await (const snapshot of graph.getStateHistory(config)) {
        if (snapshot.next.includes('increment')) {
            assert.equal(snapshot.values.amount, 5);
            assert.equal(snapshot.values.count, 0);
            assert.equal(snapshot.values.executions, 0);

            found = true;
        }
    }

    assert.equal(found, true);
});

// Case 11
await test('可以通过 checkpoint_id 查询历史状态', async () => {
    const config = createConfig('historical-state');

    await graph.invoke({ amount: 5 }, config);

    const oldSnapshot = await graph.getState(config);

    await graph.invoke({ amount: 3 }, config);

    const historical = await graph.getState(
        oldSnapshot.config
    );

    const latest = await graph.getState(config);

    assert.equal(historical.values.count, 5);
    assert.equal(latest.values.count, 8);

    assert.equal(historical.values.executions, 1);
    assert.equal(latest.values.executions, 2);
});

// Case 12
await test('parentConfig 正确关联父 Checkpoint', async () => {
    const config = createConfig('parent');

    await graph.invoke({ amount: 5 }, config);

    const latest = await graph.getState(config);

    assert.ok(latest.parentConfig);

    const parent = await graph.getState(
        latest.parentConfig
    );

    assert.equal(parent.values.count, 0);
    assert.deepEqual(parent.next, ['increment']);

    assert.equal(
        parent.config.configurable?.checkpoint_id,
        latest.parentConfig.configurable?.checkpoint_id
    );
});

// Case 13
await test('并发执行不同 Thread 不会串状态', async () => {
    const a = createConfig('concurrent-A');
    const b = createConfig('concurrent-B');
    const c = createConfig('concurrent-C');

    const results = await Promise.all([
        graph.invoke({ amount: 10 }, a),
        graph.invoke({ amount: 20 }, b),
        graph.invoke({ amount: 30 }, c),
    ]);

    assert.deepEqual(
        results.map(result => result.count),
        [10, 20, 30]
    );

    assert.deepEqual(
        results.map(result => result.executions),
        [1, 1, 1]
    );
});

// Case 14
await test('新 Checkpointer 无法读取旧内存状态', async () => {
    const config = createConfig('memory-lifecycle');

    await graph.invoke({ amount: 5 }, config);

    const anotherGraph = new StateGraph(CounterState)
        .addNode('increment', increment)
        .addEdge(START, 'increment')
        .addEdge('increment', END)
        .compile({
            checkpointer: new MemorySaver(),
        });

    const snapshot = await anotherGraph.getState(config);

    assert.deepEqual(snapshot.values, {});
    assert.deepEqual(snapshot.next, []);
});

console.log('\n========== Test Summary ==========');
console.log(`Total:  ${passed + failed}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Time:   ${(performance.now() - startedAt).toFixed(2)}ms`);
console.log('==================================');

if (failed > 0) {
    process.exitCode = 1;
}
