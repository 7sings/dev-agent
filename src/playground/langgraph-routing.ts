
import {
    StateSchema,
    StateGraph,
    START,
    END,
    ReducedValue,
} from '@langchain/langgraph';

import { z } from 'zod';

const IntentSchema = z.enum([
    'review',
    'search',
    'chat',
]);

type Intent = z.infer<typeof IntentSchema>;

const WorkflowState = new StateSchema({
    input: z.string(),

    intent: IntentSchema.optional(),

    result: z.string().optional(),

    logs: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) =>
                [...current, ...update],
        }
    ),

    executedNodes: new ReducedValue(
        z.number().default(0),
        {
            reducer: (current, update) =>
                current + update,
        }
    ),
});

type State = typeof WorkflowState.State;

// TODO 1：实现意图分类
// 忽略大小写
// review 优先于 search
// 默认 chat
function classifyIntent(state: State) {
    let intent: Intent = 'chat';
    const input = state.input.toLowerCase();
    // Your code
    if (input.includes('review')) {
        intent = 'review';
    } else if (input.includes('search')) {
        intent = 'search';
    }

    return {
        intent,
        logs: ['classifyIntent executed'],
        executedNodes: 1,
    };
}

// TODO 2：实现路由函数
// 检查 intent 是否存在
// 返回对应的路由标识
function routeIntent(state: State): Intent {
    // Your code
    if (!state.intent) {
        throw new Error('Intent not found');
    }
    return state.intent;
}

// TODO 3：实现三个业务节点
function codeReview(state: State) {
    // 返回 Review completed
    // 记录日志和执行次数
    return {
        result: 'Review completed',
        logs: ['codeReview executed'],
        executedNodes: 1,
    }
}

function codeSearch(state: State) {
    // 返回 Search completed
    // 记录日志和执行次数
    return {
        result: 'Search completed',
        logs: ['codeSearch executed'],
        executedNodes: 1,
    }
}

function generalChat(state: State) {
    // 返回 Chat completed
    // 记录日志和执行次数
    return {
        result: 'Chat completed',
        logs: ['generalChat executed'],
        executedNodes: 1,
    }
}

// TODO 4：构建 Graph
const graph = new StateGraph(WorkflowState)
    .addNode('classifyIntent', classifyIntent)
    .addNode('codeReview', codeReview)
    .addNode('codeSearch', codeSearch)
    .addNode('generalChat', generalChat)

    // 注册三个业务节点

    .addEdge(START, 'classifyIntent')
    .addConditionalEdges('classifyIntent', routeIntent, {
        review: 'codeReview',
        search: 'codeSearch',
        chat: 'generalChat',
    })
    .addEdge('codeReview', END)
    .addEdge('codeSearch', END)
    .addEdge('generalChat', END)

    // 使用 addConditionalEdges 实现条件路由

    // 三个业务节点分别连接 END

    .compile();

// const result = await graph.invoke({
//     input: 'Review src/core',
// });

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

console.log('\n🧪 LangGraph Routing Tests\n');

const cases = [
    {
        name: 'Review 意图',
        input: 'Review src/core',
        intent: 'review',
        node: 'codeReview',
        result: 'Review completed',
    },
    {
        name: 'Search 意图',
        input: 'Search for useState',
        intent: 'search',
        node: 'codeSearch',
        result: 'Search completed',
    },
    {
        name: '普通聊天',
        input: 'Hello',
        intent: 'chat',
        node: 'generalChat',
        result: 'Chat completed',
    },
    {
        name: '忽略大小写',
        input: 'REVIEW agent.ts',
        intent: 'review',
        node: 'codeReview',
        result: 'Review completed',
    },
    {
        name: 'Review 优先于 Search',
        input: 'Search and review files',
        intent: 'review',
        node: 'codeReview',
        result: 'Review completed',
    },
    {
        name: '空字符串进入默认分支',
        input: '',
        intent: 'chat',
        node: 'generalChat',
        result: 'Chat completed',
    },
];

for (const [index, item] of cases.entries()) {
    await test(`Case ${index + 1}: ${item.name}`, async () => {
        const result = await graph.invoke({
            input: item.input,
        });

        assert.equal(result.input, item.input);
        assert.equal(result.intent, item.intent);
        assert.equal(result.result, item.result);
        assert.equal(result.executedNodes, 2);

        assert.deepEqual(result.logs, [
            'classifyIntent executed',
            `${item.node} executed`,
        ]);
    });
}

await test('Case 7: 初始日志和计数正确累加', async () => {
    const result = await graph.invoke({
        input: 'Review files',
        logs: ['initial'],
        executedNodes: 10,
    });

    assert.equal(result.executedNodes, 12);

    assert.deepEqual(result.logs, [
        'initial',
        'classifyIntent executed',
        'codeReview executed',
    ]);
});

await test('Case 8: 路由函数拒绝缺失意图', () => {
    assert.throws(() => {
        routeIntent({
            input: 'Hello',
            intent: undefined,
            result: undefined,
            logs: [],
            executedNodes: 0,
        });
    }, /Intent not found/);
});

await test('Case 9: 多次执行不会残留上次路由状态', async () => {
    const first = await graph.invoke({
        input: 'Review files',
    });

    const second = await graph.invoke({
        input: 'Hello',
    });

    assert.equal(first.intent, 'review');
    assert.equal(second.intent, 'chat');

    assert.equal(first.executedNodes, 2);
    assert.equal(second.executedNodes, 2);

    assert.deepEqual(second.logs, [
        'classifyIntent executed',
        'generalChat executed',
    ]);
});

await test('Case 10: 并发 invoke 路由相互隔离', async () => {
    const [review, search, chat] = await Promise.all([
        graph.invoke({ input: 'Review files' }),
        graph.invoke({ input: 'Search files' }),
        graph.invoke({ input: 'Hello' }),
    ]);

    assert.equal(review.result, 'Review completed');
    assert.equal(search.result, 'Search completed');
    assert.equal(chat.result, 'Chat completed');

    for (const result of [review, search, chat]) {
        assert.equal(result.executedNodes, 2);
        assert.equal(result.logs.length, 2);
    }
});

await test('Case 11: 路由读取 Reducer 更新后的状态', async () => {
    const observations: {
        intent: State['intent'];
        executedNodes: number;
        logs: string[];
    }[] = [];

    const observedGraph = new StateGraph(WorkflowState)
        .addNode('classifyIntent', classifyIntent)
        .addNode('codeReview', codeReview)
        .addNode('codeSearch', codeSearch)
        .addNode('generalChat', generalChat)
        .addEdge(START, 'classifyIntent')
        .addConditionalEdges(
            'classifyIntent',
            (state): Intent => {
                observations.push({
                    intent: state.intent,
                    executedNodes: state.executedNodes,
                    logs: [...state.logs],
                });

                return routeIntent(state);
            },
            {
                review: 'codeReview',
                search: 'codeSearch',
                chat: 'generalChat',
            }
        )
        .addEdge('codeReview', END)
        .addEdge('codeSearch', END)
        .addEdge('generalChat', END)
        .compile();

    await observedGraph.invoke({
        input: 'Review files',
        executedNodes: 10,
        logs: ['initial'],
    });

    assert.deepEqual(observations, [{
        intent: 'review',
        executedNodes: 11,
        logs: [
            'initial',
            'classifyIntent executed',
        ],
    }]);
});

await test('Case 12: 静态边与条件边叠加导致冲突', async () => {
    const conflictGraph = new StateGraph(WorkflowState)
        .addNode('classifyIntent', classifyIntent)
        .addNode('codeReview', codeReview)
        .addNode('codeSearch', codeSearch)
        .addNode('generalChat', generalChat)
        .addEdge(START, 'classifyIntent')

        // 故意添加静态边
        .addEdge('classifyIntent', 'generalChat')

        .addConditionalEdges(
            'classifyIntent',
            routeIntent,
            {
                review: 'codeReview',
                search: 'codeSearch',
                chat: 'generalChat',
            }
        )
        .addEdge('codeReview', END)
        .addEdge('codeSearch', END)
        .addEdge('generalChat', END)
        .compile();

    await assert.rejects(
        () => conflictGraph.invoke({
            input: 'Review files',
        }),
        /LastValue|Invalid update|INVALID_CONCURRENT_GRAPH_UPDATE/i
    );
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
