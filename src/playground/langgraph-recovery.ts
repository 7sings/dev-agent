
import {
    StateSchema,
    ReducedValue,
    StateGraph,
    START,
    END,
    MemorySaver,
} from '@langchain/langgraph';

import { z } from 'zod';

const RecoveryState = new StateSchema({
    input: z.string(),
    plan: z.string().optional(),
    toolResult: z.string().optional(),
    result: z.string().optional(),

    logs: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) => [
                ...current,
                ...update,
            ],
        }
    ),
});

type State = typeof RecoveryState.State;

// 模拟外部环境
// 注意：这些变量不属于 Graph State
let shouldFail = true;

const executionCounts = {
    prepare: 0,
    execute: 0,
    finalize: 0,
};

function prepare(state: State): Partial<State> {
    executionCounts.prepare++;

    // TODO 1:
    // 返回 plan: `Plan for: ${state.input}`
    // logs: ['prepare completed']
    return {
        plan: `Plan for: ${state.input}`,
        logs: ['prepare completed'],
    }
}

function execute(state: State): Partial<State> {
    executionCounts.execute++;

    // TODO 2:
    // 校验 plan 存在
    if (!state.plan) {
        throw new Error('Plan is required');
    }

    externalWriteCount++;

    // console.log(
    //     '[External Write]',
    //     externalWriteCount
    // );

    // TODO 3:
    // 如果 shouldFail 为 true
    // 抛出 Error('Simulated tool failure')
    if (shouldFail) {
        throw new Error('Simulated tool failure');
    }

    // TODO 4:
    // 成功时返回：
    // toolResult: `Executed: ${state.plan}`
    // logs: ['execute completed']
    return {
        toolResult: `Executed: ${state.plan}`,
        logs: ['execute completed'],
    }
}

function finalize(state: State): Partial<State> {
    executionCounts.finalize++;

    // TODO 5:
    // 校验 toolResult 存在
    if (!state.toolResult) {
        throw new Error('Tool result is required');
    }
    // TODO 6:
    // 返回：
    // result: `Final: ${state.toolResult}`
    // logs: ['finalize completed']
    return {
        result: `Final: ${state.toolResult}`,
        logs: ['finalize completed'],
    }
}

const checkpointer = new MemorySaver();

let externalWriteCount = 0;

// TODO 7:
// 注册三个节点，连接顺序边
// 编译 Graph，注入 checkpointer
const graph = new StateGraph(RecoveryState)
    .addNode('prepare', prepare)
    .addNode('execute', execute)
    .addNode('finalize', finalize)
    .addEdge(START, 'prepare')
    .addEdge('prepare', 'execute')
    .addEdge('execute', 'finalize')
    .addEdge('finalize', END)
    .compile({ checkpointer });
// const config = {
//     configurable: {
//         thread_id: 'recovery-thread',
//     },
// };

// TODO 8:
// 使用 try...catch 执行第一次 invoke
// input: 'Review code'
// 输出捕获到的异常
// try {
//     await graph.invoke({ input: 'Review code' }, config);
// } catch (error) {
//     console.error('Error occurred:', error);
// }

// TODO 9:
// 使用 getState 查看失败后的快照
// 输出 values、next、tasks
// 输出 executionCounts
// const stateSnapshot = await graph.getState(config);
// console.log('State Snapshot after failure:', stateSnapshot.values, stateSnapshot.next, stateSnapshot.tasks);



// TODO 10:
// shouldFail = false
// 使用 graph.invoke(null, config) 恢复任务
// 输出最终 State 与 executionCounts
// shouldFail = false;
// await graph.invoke(null, config);
// const finalState = await graph.getState(config);
// console.log('Final State after recovery:', finalState.values, finalState.next, finalState.tasks);
// console.log('Execution Counts:', executionCounts);
// console.log('External Writes:', externalWriteCount);

import assert from 'node:assert/strict';

let passed = 0;
let failed = 0;

const startedAt = performance.now();

async function test(
    name: string,
    fn: () => Promise<void>
) {
    // 重置模拟外部环境
    shouldFail = true;

    executionCounts.prepare = 0;
    executionCounts.execute = 0;
    executionCounts.finalize = 0;

    externalWriteCount = 0;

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
            thread_id: `recovery-test-${name}`,
        },
    };
}

console.log('\n🧪 Recovery Tests\n');

// Case 1
await test('首次执行正常抛出模拟异常', async () => {
    const config = createConfig('initial-failure');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config),
        /Simulated tool failure/
    );

    assert.deepEqual(executionCounts, {
        prepare: 1,
        execute: 1,
        finalize: 0,
    });
});

// Case 2
await test('失败后保留已完成节点的状态', async () => {
    const config = createConfig('saved-state');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    const snapshot = await graph.getState(config);

    assert.equal(
        snapshot.values.plan,
        'Plan for: Review code'
    );

    assert.deepEqual(snapshot.values.logs, [
        'prepare completed',
    ]);
});

// Case 3
await test('失败节点的状态增量没有提交', async () => {
    const config = createConfig('uncommitted-state');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    const snapshot = await graph.getState(config);

    assert.equal(snapshot.values.toolResult, undefined);
    assert.equal(snapshot.values.result, undefined);

    assert.equal(
        snapshot.values.logs.includes('execute completed'),
        false
    );
});

// Case 4
await test('失败快照记录待执行节点', async () => {
    const config = createConfig('pending-node');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    const snapshot = await graph.getState(config);

    assert.deepEqual(snapshot.next, ['execute']);
});

// Case 5
await test('失败快照记录异常信息', async () => {
    const config = createConfig('error-info');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    const snapshot = await graph.getState(config);

    const task = snapshot.tasks.find(
        task => task.name === 'execute'
    );

    assert.ok(task);

    assert.ok(
        JSON.stringify(task.error).includes(
            'Simulated tool failure'
        )
    );
});

// Case 6
await test('恢复任务时跳过已经完成的 prepare', async () => {
    const config = createConfig('skip-prepare');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    shouldFail = false;

    await graph.invoke(null, config);

    assert.deepEqual(executionCounts, {
        prepare: 1,
        execute: 2,
        finalize: 1,
    });
});

// Case 7
await test('恢复后生成完整的最终结果', async () => {
    const config = createConfig('final-result');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    shouldFail = false;

    const result = await graph.invoke(null, config);

    assert.equal(
        result.result,
        'Final: Executed: Plan for: Review code'
    );

    assert.deepEqual(result.logs, [
        'prepare completed',
        'execute completed',
        'finalize completed',
    ]);
});

// Case 8
await test('恢复成功后没有待执行节点', async () => {
    const config = createConfig('completed');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    shouldFail = false;

    await graph.invoke(null, config);

    const snapshot = await graph.getState(config);

    assert.deepEqual(snapshot.next, []);
    assert.deepEqual(snapshot.tasks, []);
});

// Case 9
await test('节点重放会重复产生外部副作用', async () => {
    const config = createConfig('side-effects');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    assert.equal(externalWriteCount, 1);

    shouldFail = false;

    const result = await graph.invoke(null, config);

    assert.equal(externalWriteCount, 2);

    assert.equal(
        result.logs.filter(
            log => log === 'execute completed'
        ).length,
        1
    );
});

// Case 10
await test('连续恢复失败后仍然可以恢复成功', async () => {
    const config = createConfig('multiple-failures');

    await assert.rejects(
        graph.invoke({ input: 'Review code' }, config)
    );

    await assert.rejects(
        graph.invoke(null, config),
        /Simulated tool failure/
    );

    await assert.rejects(
        graph.invoke(null, config),
        /Simulated tool failure/
    );

    const snapshot = await graph.getState(config);

    assert.deepEqual(snapshot.next, ['execute']);

    assert.deepEqual(executionCounts, {
        prepare: 1,
        execute: 3,
        finalize: 0,
    });

    shouldFail = false;

    const result = await graph.invoke(null, config);

    assert.deepEqual(executionCounts, {
        prepare: 1,
        execute: 4,
        finalize: 1,
    });

    assert.deepEqual(result.logs, [
        'prepare completed',
        'execute completed',
        'finalize completed',
    ]);

    assert.equal(externalWriteCount, 4);
});

// Case 11
await test('不同失败任务可以独立恢复', async () => {
    const a = createConfig('isolation-A');
    const b = createConfig('isolation-B');

    await assert.rejects(
        graph.invoke({ input: 'Task A' }, a)
    );

    await assert.rejects(
        graph.invoke({ input: 'Task B' }, b)
    );

    shouldFail = false;

    const resultA = await graph.invoke(null, a);

    const snapshotB = await graph.getState(b);

    assert.deepEqual(snapshotB.next, ['execute']);

    assert.equal(
        snapshotB.values.plan,
        'Plan for: Task B'
    );

    assert.equal(snapshotB.values.result, undefined);

    const resultB = await graph.invoke(null, b);

    assert.equal(
        resultA.result,
        'Final: Executed: Plan for: Task A'
    );

    assert.equal(
        resultB.result,
        'Final: Executed: Plan for: Task B'
    );

    assert.deepEqual(executionCounts, {
        prepare: 2,
        execute: 4,
        finalize: 2,
    });
});

// Case 12
await test('不存在的 Thread 无法使用 null 恢复', async () => {
    const config = createConfig('not-found');

    await assert.rejects(
        graph.invoke(null, config),
        /Received no input writes/
    );

    assert.deepEqual(executionCounts, {
        prepare: 0,
        execute: 0,
        finalize: 0,
    });
});

// Case 13
await test('没有发生故障时一次执行完成', async () => {
    const config = createConfig('normal');

    shouldFail = false;

    const result = await graph.invoke(
        { input: 'Normal task' },
        config
    );

    assert.deepEqual(executionCounts, {
        prepare: 1,
        execute: 1,
        finalize: 1,
    });

    assert.equal(externalWriteCount, 1);

    assert.equal(
        result.result,
        'Final: Executed: Plan for: Normal task'
    );
});

// Case 14
await test('从历史 Checkpoint 重放后续节点', async () => {
    const config = createConfig('replay');

    shouldFail = false;

    const original = await graph.invoke(
        { input: 'Replay task' },
        config
    );

    let replayConfig:
        | Awaited<ReturnType<typeof graph.getState>>['config']
        | undefined;

    for await (
        const snapshot of graph.getStateHistory(config)
    ) {
        if (snapshot.next.includes('execute')) {
            replayConfig = snapshot.config;
            break;
        }
    }

    assert.ok(replayConfig);

    const replayed = await graph.invoke(
        null,
        replayConfig
    );

    assert.deepEqual(replayed, original);

    assert.deepEqual(executionCounts, {
        prepare: 1,
        execute: 2,
        finalize: 2,
    });

    assert.equal(externalWriteCount, 2);
});

// Case 15
await test('历史重放不会修改原有 Checkpoint', async () => {
    const config = createConfig('immutable-history');

    shouldFail = false;

    await graph.invoke(
        { input: 'History task' },
        config
    );

    const completed = await graph.getState(config);

    for await (
        const snapshot of graph.getStateHistory(config)
    ) {
        if (snapshot.next.includes('execute')) {
            await graph.invoke(null, snapshot.config);
            break;
        }
    }

    const original = await graph.getState(
        completed.config
    );

    assert.deepEqual(
        original.values,
        completed.values
    );

    assert.equal(
        original.config.configurable?.checkpoint_id,
        completed.config.configurable?.checkpoint_id
    );

    assert.deepEqual(original.next, []);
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
