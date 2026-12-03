
import {
    StateSchema,
    StateGraph,
    START,
    END,
    ReducedValue,
} from '@langchain/langgraph';

import { z } from 'zod';

const ModelResponseSchema = z.discriminatedUnion(
    'type',
    [
        z.object({
            type: z.literal('tool_call'),
            toolName: z.string(),
            args: z.record(z.string(), z.unknown()),
        }),
        z.object({
            type: z.literal('final_answer'),
            content: z.string(),
        }),
    ]
);

type ModelResponse = z.infer<
    typeof ModelResponseSchema
>;

const ObservationSchema = z.object({
    toolName: z.string(),
    content: z.string(),
    isError: z.boolean().default(false),

});

const AgentState = new StateSchema({
    input: z.string(),

    maxIterations: z.number()
        .int()
        .positive()
        .default(5),

    iterations: new ReducedValue(
        z.number().default(0),
        {
            reducer: (current, update) =>
                current + update,
        }
    ),

    response: ModelResponseSchema.optional(),

    observations: new ReducedValue(
        z.array(ObservationSchema).default(() => []),
        {
            reducer: (current, update) =>
                [...current, ...update],
        }
    ),

    status: z.enum([
        'running',
        'success',
        'failed',
    ]).default('running'),

    result: z.string().optional(),

    logs: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) =>
                [...current, ...update],
        }
    ),
    simulateToolError: z.boolean().default(false),
});

type State = typeof AgentState.State;


// TODO 1：实现 Mock LLM

function mockLLM(state: State): ModelResponse {
    // TODO 1：
    // 如果开启 simulateToolError，
    // 并且这是第一次调用模型，
    // 故意返回不存在的 search_files 工具
    if (state.simulateToolError && state.iterations === 0) {
        return {
            type: 'tool_call',
            toolName: 'search_files',
            args: {
                query: state.input,
            },
        };
    }

    // TODO 2：
    // 通过 observations.some()
    // 判断 search_code 是否已经成功执行

    const searchObservation = state.observations.find(
        obs => obs.toolName === 'search_code' && !obs.isError
    );


    // TODO 3：
    // 判断 read_file 是否已经成功执行

    const readSucceeded = state.observations.some(
        obs => obs.toolName === 'read_file' && !obs.isError
    );

    // 如果还没有成功搜索，调用 search_code
    if (!searchObservation) {
        return {
            type: 'tool_call',
            toolName: 'search_code',
            args: {
                query: 'useState',
            },
        };
    }
    // 如果已经搜索，但还没有成功读取，
    // 调用 read_file
    if (!readSucceeded) {
        return {
            type: 'tool_call',
            toolName: 'read_file',
            args: {
                path: searchObservation.content,
            },
        };

    }

    // 两个工具都成功执行后，
    // 返回 final_answer

    return {
        type: 'final_answer',
        content: `useState is located in ${searchObservation.content}`,
    }
}



// TODO 2：实现 callModel 节点
function callModel(state: State): Partial<State> {
    // 调用 mockLLM 获取响应
    const response = mockLLM(state);
    // iterations 返回增量 1

    // 保存本次 response

    // logs 记录：
    // Model iteration 1
    // Model iteration 2
    // ...
    return {
        response,
        iterations: 1,
        logs: [`Model iteration ${state.iterations + 1}`],
    }

}



function executeTools(state: State): Partial<State> {
    const response = state.response;

    // TODO 1：
    // 确保 response 存在，
    // 并且 type === 'tool_call'
    // 否则抛出异常
    if (!response || response.type !== 'tool_call') {
        throw new Error('Invalid response for tool execution');
    }

    const { toolName } = response;

    // TODO 2：
    // 根据 toolName 模拟执行结果
    //
    // search_code:
    // 'src/hooks.ts'
    //
    // read_file:
    // 'const [count, setCount] = useState(0)'
    //
    // 未知工具：抛出异常
    let content: string;
    let isError = false;
    switch (toolName) {
        case 'search_code':
            content = 'src/hooks.ts';
            break;
        case 'read_file':
            content = 'const [count, setCount] = useState(0)';
            break;
        default:
            content = `Unknown tool: ${toolName}`;
            isError = true;
    }

    // TODO 3：
    // 返回 observations 增量
    // [{ toolName, content }]
    //
    // logs:
    // ['Tool search_code executed']
    // 或 ['Tool read_file executed']
    return {
        observations: [{
            toolName,
            content,
            isError,
        }],

        // TODO：
        // 成功：Tool xxx executed
        // 失败：Tool xxx failed
        logs: [`Tool ${toolName} ${isError ? 'failed' : 'executed'}`],
    };
}


type AgentRoute = 'tools' | 'success' | 'exhausted';

function routeAgent(state: State): AgentRoute {
    // TODO 1：
    // response 不存在时抛出异常
    if (!state.response) {
        throw new Error('Response is missing');
    }

    // TODO 2：
    // 如果模型返回 final_answer，
    // 进入 success
    if (state.response.type === 'final_answer') {
        return 'success';
    }

    // TODO 3：
    // 如果 iterations >= maxIterations，
    // 进入 exhausted
    if (state.iterations >= state.maxIterations) {
        return 'exhausted';
    }

    // TODO 4：
    // 否则进入 tools
    return 'tools';
}

function finalizeFailure(state: State): Partial<State> {
    // status: 'failed'

    // result:
    // `Agent exceeded iteration budget (${state.maxIterations})`

    // logs: ['finalizeFailure executed']

    return {
        status: 'failed',
        result: `Agent exceeded iteration budget (${state.maxIterations})`,
        logs: ['finalizeFailure executed'],
    }
}

function finalizeSuccess(state: State): Partial<State> {
    // 校验 response.type === 'final_answer'
    if (state.response?.type !== 'final_answer') {
        throw new Error('Invalid response for success finalization');
    }

    // status: 'success'

    // result: response.content

    // logs: ['finalizeSuccess executed']
    return {
        status: 'success',
        result: state.response.content,
        logs: ['finalizeSuccess executed'],
    }

}


const graph = new StateGraph(AgentState)
    .addNode('callModel', callModel)
    .addNode('executeTools', executeTools)
    .addNode('finalizeSuccess', finalizeSuccess)
    .addNode('finalizeFailure', finalizeFailure)
    // TODO：注册四个节点

    // START -> callModel
    .addEdge(START, 'callModel')
    // callModel 条件路由：
    // tools     -> executeTools
    // success   -> finalizeSuccess
    // exhausted -> finalizeFailure
    .addConditionalEdges('callModel', routeAgent, {
        'tools': 'executeTools',
        'success': 'finalizeSuccess',
        'exhausted': 'finalizeFailure',
    })

    // executeTools -> callModel
    .addEdge('executeTools', 'callModel')
    // finalizeSuccess -> END
    // finalizeFailure -> END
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

console.log('\n🧪 LangGraph Agent Tests\n');

const FINAL_ANSWER =
    'useState is located in src/hooks.ts';

const NORMAL_LOGS = [
    'Model iteration 1',
    'Tool search_code executed',
    'Model iteration 2',
    'Tool read_file executed',
    'Model iteration 3',
    'finalizeSuccess executed',
];

const RECOVERY_LOGS = [
    'Model iteration 1',
    'Tool search_files failed',
    'Model iteration 2',
    'Tool search_code executed',
    'Model iteration 3',
    'Tool read_file executed',
    'Model iteration 4',
    'finalizeSuccess executed',
];

function createState(
    overrides: Partial<State> = {}
): State {
    return {
        input: 'Find useState',
        maxIterations: 5,
        iterations: 0,
        response: undefined,
        observations: [],
        status: 'running',
        result: undefined,
        logs: [],
        simulateToolError: false,
        ...overrides,
    };
}

// ===== 完整 Agent Loop 测试 =====

const cases = [
    {
        name: '正常执行完整 Agent Loop',
        simulateToolError: false,
        maxIterations: 5,
        iterations: 3,
        observations: 2,
        errors: 0,
        status: 'success',
    },
    {
        name: '正常流程恰好耗尽预算时成功',
        simulateToolError: false,
        maxIterations: 3,
        iterations: 3,
        observations: 2,
        errors: 0,
        status: 'success',
    },
    {
        name: '正常流程预算不足',
        simulateToolError: false,
        maxIterations: 2,
        iterations: 2,
        observations: 1,
        errors: 0,
        status: 'failed',
    },
    {
        name: '未知工具错误后成功恢复',
        simulateToolError: true,
        maxIterations: 5,
        iterations: 4,
        observations: 3,
        errors: 1,
        status: 'success',
    },
    {
        name: '错误恢复恰好耗尽预算时成功',
        simulateToolError: true,
        maxIterations: 4,
        iterations: 4,
        observations: 3,
        errors: 1,
        status: 'success',
    },
    {
        name: '错误恢复期间预算耗尽',
        simulateToolError: true,
        maxIterations: 3,
        iterations: 3,
        observations: 2,
        errors: 1,
        status: 'failed',
    },
    {
        name: '无后续模型预算时不执行错误工具',
        simulateToolError: true,
        maxIterations: 1,
        iterations: 1,
        observations: 0,
        errors: 0,
        status: 'failed',
    },
] as const;

for (const [index, item] of cases.entries()) {
    await test(`Case ${index + 1}: ${item.name}`, async () => {
        const result = await graph.invoke(
            {
                input: 'Find useState',
                simulateToolError: item.simulateToolError,
                maxIterations: item.maxIterations,
            },
            {
                recursionLimit: 20,
            }
        );

        assert.equal(
            result.iterations,
            item.iterations
        );

        assert.equal(
            result.observations.length,
            item.observations
        );

        assert.equal(
            result.observations.filter(
                obs => obs.isError
            ).length,
            item.errors
        );

        assert.equal(result.status, item.status);

        assert.ok(
            result.iterations <= result.maxIterations
        );

        if (item.status === 'success') {
            assert.equal(result.result, FINAL_ANSWER);

            assert.equal(
                result.response?.type,
                'final_answer'
            );

            assert.deepEqual(
                result.logs,
                item.simulateToolError
                    ? RECOVERY_LOGS
                    : NORMAL_LOGS
            );
        } else {
            assert.equal(
                result.result,
                `Agent exceeded iteration budget (${item.maxIterations})`
            );

            assert.equal(
                result.response?.type,
                'tool_call'
            );

            assert.equal(
                result.logs.at(-1),
                'finalizeFailure executed'
            );

            assert.ok(
                !result.logs.includes(
                    'finalizeSuccess executed'
                )
            );
        }

        // 每次模型调用、工具执行和收尾
        // 都应该对应一条日志
        assert.equal(
            result.logs.length,
            item.iterations + item.observations + 1
        );
    });
}

// ===== 默认值 =====

await test('Case 8: 默认配置正常工作', async () => {
    const result = await graph.invoke({
        input: 'Find useState',
    });

    assert.equal(result.maxIterations, 5);
    assert.equal(result.simulateToolError, false);
    assert.equal(result.status, 'success');
    assert.equal(result.iterations, 3);
});

// ===== Mock LLM 决策 =====

await test('Case 9: 首轮正常请求 search_code', () => {
    const response = mockLLM(createState());

    assert.deepEqual(response, {
        type: 'tool_call',
        toolName: 'search_code',
        args: {
            query: 'useState',
        },
    });
});

await test('Case 10: 首轮模拟未知工具', () => {
    const response = mockLLM(
        createState({
            simulateToolError: true,
        })
    );

    assert.equal(response.type, 'tool_call');

    if (response.type !== 'tool_call') {
        throw new Error('Expected tool_call');
    }

    assert.equal(response.toolName, 'search_files');
});

await test('Case 11: 错误 Observation 不代表搜索成功', () => {
    const response = mockLLM(
        createState({
            simulateToolError: true,
            iterations: 1,
            observations: [{
                toolName: 'search_files',
                content: 'Unknown tool: search_files',
                isError: true,
            }],
        })
    );

    assert.equal(response.type, 'tool_call');

    if (response.type !== 'tool_call') {
        throw new Error('Expected tool_call');
    }

    assert.equal(response.toolName, 'search_code');
});

await test('Case 12: search_code 执行失败时重新搜索', () => {
    const response = mockLLM(
        createState({
            iterations: 1,
            observations: [{
                toolName: 'search_code',
                content: 'Search failed',
                isError: true,
            }],
        })
    );

    assert.equal(response.type, 'tool_call');

    if (response.type !== 'tool_call') {
        throw new Error('Expected tool_call');
    }

    assert.equal(response.toolName, 'search_code');
});

await test('Case 13: read_file 使用搜索结果作为参数', () => {
    const response = mockLLM(
        createState({
            iterations: 1,
            observations: [{
                toolName: 'search_code',
                content: 'src/another-file.ts',
                isError: false,
            }],
        })
    );

    assert.deepEqual(response, {
        type: 'tool_call',
        toolName: 'read_file',
        args: {
            path: 'src/another-file.ts',
        },
    });
});

await test('Case 14: read_file 失败时不能提前结束', () => {
    const response = mockLLM(
        createState({
            iterations: 2,
            observations: [
                {
                    toolName: 'search_code',
                    content: 'src/hooks.ts',
                    isError: false,
                },
                {
                    toolName: 'read_file',
                    content: 'Read failed',
                    isError: true,
                },
            ],
        })
    );

    assert.equal(response.type, 'tool_call');

    if (response.type !== 'tool_call') {
        throw new Error('Expected tool_call');
    }

    assert.equal(response.toolName, 'read_file');
});

await test('Case 15: 两个工具成功后生成最终答案', () => {
    const response = mockLLM(
        createState({
            iterations: 2,
            observations: [
                {
                    toolName: 'search_code',
                    content: 'src/another-file.ts',
                    isError: false,
                },
                {
                    toolName: 'read_file',
                    content: 'const count = useState(0)',
                    isError: false,
                },
            ],
        })
    );

    assert.deepEqual(response, {
        type: 'final_answer',
        content:
            'useState is located in src/another-file.ts',
    });
});

// ===== Tool Execution =====

await test('Case 16: search_code 返回成功 Observation', () => {
    const update = executeTools(
        createState({
            response: {
                type: 'tool_call',
                toolName: 'search_code',
                args: { query: 'useState' },
            },
        })
    );

    assert.deepEqual(update.observations, [{
        toolName: 'search_code',
        content: 'src/hooks.ts',
        isError: false,
    }]);

    assert.deepEqual(update.logs, [
        'Tool search_code executed',
    ]);

    assert.equal(update.iterations, undefined);
});

await test('Case 17: read_file 返回成功 Observation', () => {
    const update = executeTools(
        createState({
            response: {
                type: 'tool_call',
                toolName: 'read_file',
                args: { path: 'src/hooks.ts' },
            },
        })
    );

    assert.deepEqual(update.observations, [{
        toolName: 'read_file',
        content:
            'const [count, setCount] = useState(0)',
        isError: false,
    }]);

    assert.deepEqual(update.logs, [
        'Tool read_file executed',
    ]);
});

await test('Case 18: 未知工具转换为 Error Observation', () => {
    const update = executeTools(
        createState({
            response: {
                type: 'tool_call',
                toolName: 'unknown_tool',
                args: {},
            },
        })
    );

    assert.deepEqual(update.observations, [{
        toolName: 'unknown_tool',
        content: 'Unknown tool: unknown_tool',
        isError: true,
    }]);

    assert.deepEqual(update.logs, [
        'Tool unknown_tool failed',
    ]);
});

// ===== 非法状态保护 =====

await test('Case 19: 缺失 response 时拒绝执行工具', () => {
    assert.throws(
        () => executeTools(createState()),
        /Invalid response for tool execution/
    );
});

await test('Case 20: final_answer 不能作为工具调用执行', () => {
    assert.throws(
        () => executeTools(
            createState({
                response: {
                    type: 'final_answer',
                    content: 'Done',
                },
            })
        ),
        /Invalid response for tool execution/
    );
});

await test('Case 21: routeAgent 拒绝缺失 response', () => {
    assert.throws(
        () => routeAgent(createState()),
        /Response is missing/
    );
});

await test('Case 22: finalizeSuccess 拒绝工具调用响应', () => {
    assert.throws(
        () => finalizeSuccess(
            createState({
                response: {
                    type: 'tool_call',
                    toolName: 'search_code',
                    args: {},
                },
            })
        ),
        /Invalid response for success finalization/
    );
});

// ===== State Update 语义 =====

await test('Case 23: callModel 返回迭代增量', () => {
    const state = createState({
        iterations: 3,
    });

    const update = callModel(state);

    assert.equal(update.iterations, 1);

    assert.deepEqual(update.logs, [
        'Model iteration 4',
    ]);

    assert.equal(state.iterations, 3);
});

await test('Case 24: executeTools 仅返回新增 Observation', () => {
    const state = createState({
        observations: [{
            toolName: 'search_code',
            content: 'src/hooks.ts',
            isError: false,
        }],
        response: {
            type: 'tool_call',
            toolName: 'read_file',
            args: { path: 'src/hooks.ts' },
        },
    });

    const update = executeTools(state);

    assert.equal(update.observations?.length, 1);
    assert.equal(
        update.observations?.[0]?.toolName,
        'read_file'
    );

    assert.equal(state.observations.length, 1);
    assert.equal(
        state.observations[0]?.toolName,
        'search_code'
    );
});

// ===== 路由边界 =====

await test('Case 25: 最后一轮最终答案优先判定成功', () => {
    const route = routeAgent(
        createState({
            iterations: 5,
            maxIterations: 5,
            response: {
                type: 'final_answer',
                content: 'Done',
            },
        })
    );

    assert.equal(route, 'success');
});

await test('Case 26: 最后一轮工具请求应停止执行', () => {
    const route = routeAgent(
        createState({
            iterations: 5,
            maxIterations: 5,
            response: {
                type: 'tool_call',
                toolName: 'search_code',
                args: {},
            },
        })
    );

    assert.equal(route, 'exhausted');
});

// ===== 并发隔离 =====

await test('Case 27: 并发 Agent 执行互不影响', async () => {
    const results = await Promise.all([
        graph.invoke({
            input: 'Find useState',
            simulateToolError: false,
            maxIterations: 5,
        }),
        graph.invoke({
            input: 'Find useState',
            simulateToolError: true,
            maxIterations: 5,
        }),
        graph.invoke({
            input: 'Find useState',
            maxIterations: 1,
        }),
    ]);

    assert.deepEqual(
        results.map(r => r.iterations),
        [3, 4, 1]
    );

    assert.deepEqual(
        results.map(r => r.status),
        ['success', 'success', 'failed']
    );

    assert.deepEqual(
        results.map(r => r.observations.length),
        [2, 3, 0]
    );

    assert.deepEqual(
        results.map(
            r => r.observations.filter(o => o.isError).length
        ),
        [0, 1, 0]
    );
});

// ===== Streaming =====

await test('Case 28: 正常 Agent Loop 状态快照', async () => {
    const snapshots: {
        iterations: number;
        observations: number;
        status: State['status'];
    }[] = [];

    const stream = await graph.stream(
        {
            input: 'Find useState',
            maxIterations: 5,
        },
        {
            streamMode: 'values',
            recursionLimit: 20,
        }
    );

    for await (const state of stream) {
        snapshots.push({
            iterations: state.iterations,
            observations: state.observations.length,
            status: state.status,
        });
    }

    assert.deepEqual(snapshots, [
        { iterations: 0, observations: 0, status: 'running' },
        { iterations: 1, observations: 0, status: 'running' },
        { iterations: 1, observations: 1, status: 'running' },
        { iterations: 2, observations: 1, status: 'running' },
        { iterations: 2, observations: 2, status: 'running' },
        { iterations: 3, observations: 2, status: 'running' },
        { iterations: 3, observations: 2, status: 'success' },
    ]);
});

await test('Case 29: 错误反馈先于模型恢复决策', async () => {
    const snapshots: State[] = [];

    const stream = await graph.stream(
        {
            input: 'Find useState',
            simulateToolError: true,
            maxIterations: 5,
        },
        {
            streamMode: 'values',
            recursionLimit: 20,
        }
    );

    for await (const state of stream) {
        snapshots.push(state);
    }

    const errorIndex = snapshots.findIndex(
        state => state.observations.some(
            obs => obs.isError
        )
    );

    const recoveryIndex = snapshots.findIndex(
        state =>
            state.iterations === 2 &&
            state.response?.type === 'tool_call' &&
            state.response.toolName === 'search_code'
    );

    assert.ok(errorIndex >= 0);
    assert.ok(recoveryIndex > errorIndex);

    const final = snapshots.at(-1);

    assert.equal(final?.status, 'success');
    assert.equal(final?.iterations, 4);
    assert.deepEqual(final?.logs, RECOVERY_LOGS);
});

// ===== 框架层保护 =====

await test('Case 30: Agent Loop 受 recursionLimit 保护', async () => {
    await assert.rejects(
        () => graph.invoke(
            {
                input: 'Find useState',
                maxIterations: 5,
            },
            {
                recursionLimit: 2,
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

