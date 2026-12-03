
import {
    StateSchema,
    StateGraph,
    START,
    END,
    ReducedValue,
    Command,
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



type NextNode =
    | 'executeTask'
    | 'finalizeSuccess'
    | 'finalizeFailure';

function executeTask(state: State) {
    const attemptNumber = state.attempts + 1;

    const isSuccessful =
        attemptNumber === state.succeedAt;

    const update: Partial<State> = {
        attempts: 1,
        status: isSuccessful ? 'success' : 'pending',
        logs: [
            `Attempt ${attemptNumber} ${isSuccessful ? 'succeeded' : 'failed'
            }`,
        ],
    };
    let goto: NextNode = 'executeTask';

    // TODO：根据本次执行结果和剩余预算
    // 决定下一步执行哪个节点
    //
    // 成功：finalizeSuccess
    // 预算耗尽：finalizeFailure
    // 否则：executeTask


    // Your code
    if (isSuccessful) {
        goto = 'finalizeSuccess';
    } else if (attemptNumber >= state.maxAttempts) {
        goto = 'finalizeFailure';
    } else {
        goto = 'executeTask';
    }


    return new Command({
        update,
        goto,
    });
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


const graph = new StateGraph(WorkflowState)
    .addNode('executeTask', executeTask, {
        ends: [
            'executeTask',
            'finalizeSuccess',
            'finalizeFailure',
        ],
    })
    .addNode('finalizeSuccess', finalizeSuccess)
    .addNode('finalizeFailure', finalizeFailure)

    .addEdge(START, 'executeTask')

    // TODO：是否还需要 addConditionalEdges？

    .addEdge('finalizeSuccess', END)
    .addEdge('finalizeFailure', END)

    .compile();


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

console.log('\n🧪 LangGraph Command Tests\n');

// ===== 基础业务测试 =====

const cases = [
    {
        name: '第一次尝试成功',
        succeedAt: 1,
        maxAttempts: 5,
        attempts: 1,
        status: 'success',
    },
    {
        name: '第三次尝试成功',
        succeedAt: 3,
        maxAttempts: 5,
        attempts: 3,
        status: 'success',
    },
    {
        name: '最后一次尝试成功',
        succeedAt: 5,
        maxAttempts: 5,
        attempts: 5,
        status: 'success',
    },
    {
        name: '预算耗尽后立即停止',
        succeedAt: 10,
        maxAttempts: 5,
        attempts: 5,
        status: 'failed',
    },
    {
        name: '禁止预算之外的尝试',
        succeedAt: 6,
        maxAttempts: 5,
        attempts: 5,
        status: 'failed',
    },
    {
        name: '只允许尝试一次且失败',
        succeedAt: 2,
        maxAttempts: 1,
        attempts: 1,
        status: 'failed',
    },
    {
        name: '只允许尝试一次且成功',
        succeedAt: 1,
        maxAttempts: 1,
        attempts: 1,
        status: 'success',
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

        assert.equal(result.attempts, item.attempts);
        assert.equal(result.status, item.status);

        const succeeded = item.status === 'success';

        assert.equal(
            result.result,
            `Task ${succeeded ? 'succeeded' : 'failed'} after ${item.attempts} attempts`
        );

        const expectedLogs = Array.from(
            { length: item.attempts },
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

// ===== Command 对象测试 =====

await test('Case 8: Command 同时描述更新与跳转', () => {
    const state: State = {
        succeedAt: 3,
        maxAttempts: 5,
        attempts: 2,
        status: 'pending',
        result: undefined,
        logs: [],
    };

    const command = executeTask(state);

    assert.ok(command instanceof Command);

    assert.deepEqual(command.update, {
        attempts: 1,
        status: 'success',
        logs: ['Attempt 3 succeeded'],
    });

    assert.deepEqual(command.goto, ['finalizeSuccess']);

    // Command 不直接修改原始 State
    assert.equal(state.attempts, 2);
    assert.equal(state.status, 'pending');
    assert.deepEqual(state.logs, []);
});

// ===== ends 声明测试 =====

await test('Case 9: ends 不会主动调度其他节点', async () => {
    const result = await graph.invoke({
        succeedAt: 1,
        maxAttempts: 5,
    });

    assert.deepEqual(result.logs, [
        'Attempt 1 succeeded',
        'finalizeSuccess executed',
    ]);

    assert.ok(
        !result.logs.includes('finalizeFailure executed')
    );
});

// ===== 静态边叠加测试 =====

await test('Case 10: Command 与静态边叠加产生冲突', async () => {
    const conflictGraph = new StateGraph(WorkflowState)
        .addNode('executeTask', executeTask, {
            ends: [
                'executeTask',
                'finalizeSuccess',
                'finalizeFailure',
            ],
        })
        .addNode('finalizeSuccess', finalizeSuccess)
        .addNode('finalizeFailure', finalizeFailure)

        .addEdge(START, 'executeTask')

        // 故意添加不应该存在的静态边
        .addEdge('executeTask', 'finalizeFailure')

        .addEdge('finalizeSuccess', END)
        .addEdge('finalizeFailure', END)
        .compile();

    await assert.rejects(
        () => conflictGraph.invoke({
            succeedAt: 1,
            maxAttempts: 5,
        }),
        /LastValue|Invalid update|INVALID_CONCURRENT_GRAPH_UPDATE/i
    );
});

// ===== 动态 Fan-out 测试 =====

await test('Case 11: Command goto 支持多个目标', async () => {
    const fanoutGraph = new StateGraph(WorkflowState)
        .addNode('dispatch', () => {
            return new Command({
                update: {
                    logs: ['dispatch executed'],
                },
                goto: ['generateReport', 'collectMetrics'],
            });
        }, {
            ends: ['generateReport', 'collectMetrics'],
        })

        .addNode('generateReport', () => ({
            attempts: 1,
            logs: ['generateReport executed'],
        }))

        .addNode('collectMetrics', () => ({
            attempts: 1,
            logs: ['collectMetrics executed'],
        }))

        .addEdge(START, 'dispatch')
        .addEdge('generateReport', END)
        .addEdge('collectMetrics', END)
        .compile();

    const result = await fanoutGraph.invoke({
        succeedAt: 1,
        maxAttempts: 5,
    });

    assert.equal(result.attempts, 2);
    assert.equal(result.logs.length, 3);
    assert.equal(result.logs[0], 'dispatch executed');

    // 不依赖并行节点的日志合并顺序
    assert.deepEqual(
        result.logs.slice(1).sort(),
        [
            'generateReport executed',
            'collectMetrics executed',
        ].sort()
    );
});

// ===== 并行状态隔离 =====

await test('Case 12: 并发 invoke 状态相互隔离', async () => {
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
});

// ===== Streaming 测试 =====

await test('Case 13: Command 更新正确提交到 State', async () => {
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

    assert.deepEqual(attempts, [0, 1, 2, 3, 3]);
});

// ===== Conditional Edges 参考实现 =====

function referenceExecuteTask(
    state: State
): Partial<State> {
    const n = state.attempts + 1;
    const succeeded = n === state.succeedAt;

    return {
        attempts: 1,
        status: succeeded ? 'success' : 'pending',
        logs: [
            `Attempt ${n} ${succeeded ? 'succeeded' : 'failed'
            }`,
        ],
    };
}

function referenceRoute(state: State): NextNode {
    if (state.status === 'success') {
        return 'finalizeSuccess';
    }

    if (state.attempts >= state.maxAttempts) {
        return 'finalizeFailure';
    }

    return 'executeTask';
}

const referenceGraph = new StateGraph(WorkflowState)
    .addNode('executeTask', referenceExecuteTask)
    .addNode('finalizeSuccess', finalizeSuccess)
    .addNode('finalizeFailure', finalizeFailure)

    .addEdge(START, 'executeTask')

    .addConditionalEdges(
        'executeTask',
        referenceRoute,
        {
            executeTask: 'executeTask',
            finalizeSuccess: 'finalizeSuccess',
            finalizeFailure: 'finalizeFailure',
        }
    )

    .addEdge('finalizeSuccess', END)
    .addEdge('finalizeFailure', END)
    .compile();

// ===== 两种架构的等价性测试 =====

await test('Case 14: 两种路由实现的业务行为等价', async () => {
    let comparisons = 0;

    for (let maxAttempts = 1; maxAttempts <= 5; maxAttempts++) {
        for (let succeedAt = 1; succeedAt <= 7; succeedAt++) {
            const input = {
                succeedAt,
                maxAttempts,
            };

            const [commandResult, referenceResult] =
                await Promise.all([
                    graph.invoke(input, {
                        recursionLimit: 20,
                    }),
                    referenceGraph.invoke(input, {
                        recursionLimit: 20,
                    }),
                ]);

            assert.deepEqual(
                commandResult,
                referenceResult,
                `Mismatch: succeedAt=${succeedAt}, maxAttempts=${maxAttempts}`
            );

            comparisons++;
        }
    }

    assert.equal(comparisons, 35);

    console.log(`   ${comparisons} input combinations matched`);
});

// ===== 框架层保护 =====

await test('Case 15: Command 循环也受 recursionLimit 约束', async () => {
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

