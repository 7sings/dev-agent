
import {
    StateSchema,
    StateGraph,
    START,
    END,
    ReducedValue,
} from '@langchain/langgraph';

import { z } from 'zod';

const WorkflowState = new StateSchema({
    succeedAt: z.number().int().positive(),

    maxAttempts: z.number().int().positive()
        .default(5),

    attempts: new ReducedValue(
        z.number().default(0),
        {
            reducer: (current, update) =>
                current + update,
        }
    ),

    status: z.enum([
        'pending',
        'success',
        'failed',
    ]).default('pending'),

    result: z.string().optional(),

    logs: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) =>
                [...current, ...update],
        }
    ),
});

type State = typeof WorkflowState.State;

type Route = 'retry' | 'success' | 'exhausted';


// TODO 1：执行一次任务
function executeTask(state: State): Partial<State> {
    // 计算本次尝试的序号
    const attemptNumber = state.attempts + 1;
    // 根据 succeedAt 判断本次是否成功
    const isSuccessful = attemptNumber === state.succeedAt;
    // 返回 attempts 增量、status 和 logs
    return {
        attempts: 1,
        status: isSuccessful ? 'success' : 'pending',
        logs: [`Attempt ${attemptNumber} ${isSuccessful ? 'succeeded' : 'failed'}`],
    };
}


// TODO 2：决定是否继续执行
function routeNext(state: State): Route {
    // 如果任务成功，返回 success
    if (state.status === 'success') {
        return 'success';
    }
    // 如果达到最大尝试次数，返回 exhausted
    if (state.attempts >= state.maxAttempts) {
        return 'exhausted';
    }
    // 否则返回 retry
    return 'retry';

}


// TODO 3：成功收尾
function finalizeSuccess(state: State) {
    // result: Task succeeded after N attempts
    // logs: ['finalizeSuccess executed']
    return {
        result: `Task succeeded after ${state.attempts} attempts`,
        logs: ['finalizeSuccess executed'],
    }
}


// TODO 4：失败收尾
function finalizeFailure(state: State): Partial<State> {
    // result: Task failed after N attempts

    // logs: ['finalizeFailure executed']
    return {
        status: 'failed',
        result: `Task failed after ${state.attempts} attempts`,
        logs: ['finalizeFailure executed'],
    }
}


// TODO 5：构建具有循环的 Graph
const graph = new StateGraph(WorkflowState)
    // 注册三个 Node
    .addNode('executeTask', executeTask)
    .addNode('finalizeSuccess', finalizeSuccess)
    .addNode('finalizeFailure', finalizeFailure)

    // START -> executeTask
    .addEdge(START, 'executeTask')

    // executeTask 的条件路由：
    // retry     -> executeTask
    // success   -> finalizeSuccess
    // exhausted -> finalizeFailure
    .addConditionalEdges('executeTask', routeNext, {
        'retry': 'executeTask',
        'success': 'finalizeSuccess',
        'exhausted': 'finalizeFailure',
    })
    .addEdge('finalizeSuccess', END)
    .addEdge('finalizeFailure', END)

    // 两个 finalize 节点分别连接 END

    .compile();


// const result = await graph.invoke(
//     {
//         succeedAt: 3,
//         maxAttempts: 5,
//     },
//     {
//         recursionLimit: 20,
//     }
// );

// console.log(result);


import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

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

console.log('\n🧪 LangGraph Loop Tests\n');

// ===== 正常循环与边界测试 =====

const cases = [
    {
        name: '第一次尝试成功',
        succeedAt: 1,
        maxAttempts: 5,
        expectedAttempts: 1,
        expectedStatus: 'success',
    },
    {
        name: '第三次尝试成功',
        succeedAt: 3,
        maxAttempts: 5,
        expectedAttempts: 3,
        expectedStatus: 'success',
    },
    {
        name: '最后一次尝试成功',
        succeedAt: 5,
        maxAttempts: 5,
        expectedAttempts: 5,
        expectedStatus: 'success',
    },
    {
        name: '最大尝试次数耗尽',
        succeedAt: 10,
        maxAttempts: 5,
        expectedAttempts: 5,
        expectedStatus: 'failed',
    },
    {
        name: '只允许尝试一次且失败',
        succeedAt: 2,
        maxAttempts: 1,
        expectedAttempts: 1,
        expectedStatus: 'failed',
    },
    {
        name: '只允许尝试一次且成功',
        succeedAt: 1,
        maxAttempts: 1,
        expectedAttempts: 1,
        expectedStatus: 'success',
    },
] as const;

for (const [index, item] of cases.entries()) {
    await test(`Case ${index + 1}: ${item.name}`, async () => {
        const result = await graph.invoke(
            {
                succeedAt: item.succeedAt,
                maxAttempts: item.maxAttempts,
            },
            {
                recursionLimit: 20,
            }
        );

        assert.equal(
            result.attempts,
            item.expectedAttempts
        );

        assert.equal(
            result.status,
            item.expectedStatus
        );

        const succeeded =
            item.expectedStatus === 'success';

        assert.equal(
            result.result,
            `Task ${succeeded ? 'succeeded' : 'failed'} after ${item.expectedAttempts} attempts`
        );

        const expectedLogs = Array.from(
            { length: item.expectedAttempts },
            (_, i) => {
                const n = i + 1;

                return `Attempt ${n} ${n === item.succeedAt
                        ? 'succeeded'
                        : 'failed'
                    }`;
            }
        );

        expectedLogs.push(
            succeeded
                ? 'finalizeSuccess executed'
                : 'finalizeFailure executed'
        );

        assert.deepEqual(result.logs, expectedLogs);
    });
}

// ===== 默认值测试 =====

await test('Case 7: 默认最大尝试次数为 5', async () => {
    const result = await graph.invoke(
        {
            succeedAt: 10,
        },
        {
            recursionLimit: 20,
        }
    );

    assert.equal(result.maxAttempts, 5);
    assert.equal(result.attempts, 5);
    assert.equal(result.status, 'failed');
});

// ===== Node 更新语义测试 =====

await test('Case 8: executeTask 返回增量而非累计值', () => {
    const state: State = {
        succeedAt: 5,
        maxAttempts: 5,
        attempts: 3,
        status: 'pending',
        result: undefined,
        logs: [],
    };

    const update = executeTask(state);

    assert.equal(update.attempts, 1);
    assert.equal(update.status, 'pending');

    assert.deepEqual(update.logs, [
        'Attempt 4 failed',
    ]);

    // 不直接修改原始 State
    assert.equal(state.attempts, 3);
    assert.deepEqual(state.logs, []);
});

// ===== 路由测试 =====

await test('Case 9: 成功优先于预算耗尽', () => {
    const state: State = {
        succeedAt: 5,
        maxAttempts: 5,
        attempts: 5,
        status: 'success',
        result: undefined,
        logs: [],
    };

    assert.equal(routeNext(state), 'success');
});

await test('Case 10: 预算耗尽进入失败分支', () => {
    const state: State = {
        succeedAt: 10,
        maxAttempts: 5,
        attempts: 5,
        status: 'pending',
        result: undefined,
        logs: [],
    };

    assert.equal(routeNext(state), 'exhausted');
});

await test('Case 11: 尚未成功且有预算时继续循环', () => {
    const state: State = {
        succeedAt: 5,
        maxAttempts: 5,
        attempts: 2,
        status: 'pending',
        result: undefined,
        logs: [],
    };

    assert.equal(routeNext(state), 'retry');
});

// ===== 状态隔离测试 =====

await test('Case 12: 多次 invoke 状态隔离', async () => {
    const first = await graph.invoke({
        succeedAt: 3,
        maxAttempts: 5,
    });

    const second = await graph.invoke({
        succeedAt: 1,
        maxAttempts: 5,
    });

    assert.equal(first.attempts, 3);
    assert.equal(second.attempts, 1);

    assert.deepEqual(second.logs, [
        'Attempt 1 succeeded',
        'finalizeSuccess executed',
    ]);
});

await test('Case 13: 并发循环互不影响', async () => {
    const results = await Promise.all([
        graph.invoke({
            succeedAt: 1,
            maxAttempts: 5,
        }),
        graph.invoke({
            succeedAt: 3,
            maxAttempts: 5,
        }),
        graph.invoke({
            succeedAt: 10,
            maxAttempts: 5,
        }),
    ]);

    assert.deepEqual(
        results.map(r => r.attempts),
        [1, 3, 5]
    );

    assert.deepEqual(
        results.map(r => r.status),
        ['success', 'success', 'failed']
    );

    assert.deepEqual(
        results.map(r => r.logs.length),
        [2, 4, 6]
    );
});

// ===== Streaming 状态观察 =====

await test('Case 14: 每轮循环提交新的 State', async () => {
    const attempts: number[] = [];

    const stream = await graph.stream(
        {
            succeedAt: 3,
            maxAttempts: 5,
        },
        {
            streamMode: 'values',
            recursionLimit: 20,
        }
    );

    for await (const state of stream) {
        attempts.push(state.attempts);
    }

    // 初始状态、三次 executeTask、finalizeSuccess
    assert.deepEqual(attempts, [
        0, 1, 2, 3, 3,
    ]);
});

// ===== 框架层死循环保护 =====

await test('Case 15: recursionLimit 阻止无限循环', async () => {
    let executions = 0;

    const infiniteGraph = new StateGraph(WorkflowState)
        .addNode('executeTask', (state) => {
            executions++;
            return executeTask(state);
        })
        .addEdge(START, 'executeTask')

        // 故意忽略业务终止条件
        .addEdge('executeTask', 'executeTask')

        .compile();

    await assert.rejects(
        () => infiniteGraph.invoke(
            {
                succeedAt: 1,
                maxAttempts: 1,
            },
            {
                recursionLimit: 5,
            }
        ),
        (error: unknown) =>
            error instanceof Error &&
            error.name === 'GraphRecursionError'
    );

    assert.ok(executions > 0);
    assert.ok(executions <= 5);

    console.log(
        `   Infinite graph stopped after ${executions} node executions`
    );
});

await test('Case 16: recursionLimit 不足时正常流程也会失败', async () => {
    await assert.rejects(
        () => graph.invoke(
            {
                succeedAt: 10,
                maxAttempts: 10,
            },
            {
                recursionLimit: 3,
            }
        ),
        (error: unknown) =>
            error instanceof Error &&
            error.name === 'GraphRecursionError'
    );
});

// ===== 测试报告 =====

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${passed + failed}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
