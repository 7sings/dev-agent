
import {
    StateSchema,
    ReducedValue,
    StateGraph,
    START,
    END,
    MemorySaver,
} from '@langchain/langgraph';

import { z } from 'zod';

import { SqliteSaver } from
    '@langchain/langgraph-checkpoint-sqlite';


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
const executionCounts = {
    prepare: 0,
    execute: 0,
    finalize: 0,
};

const mode = process.argv[2];
console.log('Process PID:', process.pid);
const shouldFail = mode === 'start';
console.log('Mode:', mode);
const taskId = process.argv[3];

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

    console.log(
        '[External Write]',
        externalWriteCount
    );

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

const databasePath =
    process.env.CHECKPOINT_DB_PATH
    ?? './checkpoints.sqlite';

const checkpointer = SqliteSaver.fromConnString(
    databasePath
);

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
const config = {
    configurable: {
        thread_id: taskId,
    },
};

async function hasCheckpoint(): Promise<boolean> {
    // TODO 2:
    // 使用 graph.getStateHistory(config)
    // 如果存在任意一个历史快照，返回 true
    // 否则返回 false
    const snapshot = graph.getStateHistory(config);
    return !!(await snapshot.next()).value
}


async function printTestResult() {
    const snapshot = await graph.getState(config);

    console.log('TEST_RESULT:' + JSON.stringify({
        pid: process.pid,
        mode,
        taskId,
        values: snapshot.values,
        next: snapshot.next,
        executionCounts,
    }));
}
async function main() {


    if (mode !== 'start' && mode !== 'resume') {
        throw new Error('Usage: start | resume');
    }
    if (!taskId?.trim()) {
        throw new Error('Invalid task id!');
    }

    const exist = await hasCheckpoint();

    if (mode === 'start') {
        // TODO 3:
        // 如果 exists 为 true，抛出：
        // Task already exists
        if (exist) {
            throw new Error('Task already exists');
        }
        // TODO 4:

        //
        // 捕获预期的 Simulated tool failure
        // 其他异常继续抛出

        try {
            await graph.invoke(
                { input: 'Review code' },
                config
            )
        } catch (error) {
            console.error('Error occurred:', error);
        }
        const snapshot = await graph.getState(config);
        console.log('State Snapshot after failure:', snapshot.values, snapshot.next);
        // TODO 5:
        // getState(config)
        // 输出失败后的 values、next
    } else {
        // TODO 4:
        // 如果 exists 为 false，抛出：
        // Task not found
        if (!exist) {
            throw new Error('Task not found');
        }
        // TODO 5:
        // 获取最新 StateSnapshot
        // 如果 next.length === 0，抛出：
        // No pending nodes

        // TODO 6:
        // 在恢复前读取 getState(config)
        // 输出磁盘中保存的 values、next
        const stateSnapshot = await graph.getState(config);
        if (stateSnapshot.next.length === 0) {
            throw new Error('No pending nodes');
        }
        console.log('State Snapshot before recovery:', stateSnapshot.values, stateSnapshot.next);

        // TODO 7:
        // 检查是否存在待执行节点
        // 如果没有，拒绝恢复
        if (!stateSnapshot.next.length) {
            console.error('No pending tasks to recover');
            return;
        }
        // TODO 8:
        // await graph.invoke(null, config)
        // 输出恢复后的结果
        await graph.invoke(null, config);

        const snapshot = await graph.getState(config);

        console.log('Final Snapshot:', {
            values: snapshot.values,
            next: snapshot.next,
        });
    }

    console.log(
        'Execution Counts:',
        executionCounts
    );

    await printTestResult();
}


await main();