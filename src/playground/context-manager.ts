
import { ContextManager, groupMessages, type ContextOptions } from '../core/context-manager.js';
import type { TokenEstimator } from '../core/token-estimator.js';
import type { Message } from '../types.js';

const S: Message = {
    role: 'system',
    content: 'You are an assistant',
};

const U1: Message = {
    role: 'user',
    content: '上海现在几点？',
};

const U2: Message = {
    role: 'user',
    content: '解释 Promise',
};

const A1: Message = {
    role: 'assistant',
    content: '现在是下午三点',
};

const A2: Message = {
    role: 'assistant',
    content: 'Promise 是异步操作的抽象',
};

const AC: Message = {
    role: 'assistant',
    content: null,
    tool_calls: [
        {
            id: 'call_001',
            type: 'function',
            function: {
                name: 'get_current_time',
                arguments: '{"timezone":"Asia/Shanghai"}',
            },
        },
        {
            id: 'call_002',
            type: 'function',
            function: {
                name: 'get_current_time',
                arguments: '{"timezone":"Asia/Tokyo"}',
            },
        },
    ],
};

const T1: Message = {
    role: 'tool',
    tool_call_id: 'call_001',
    content: '15:00:00',
};

const T2: Message = {
    role: 'tool',
    tool_call_id: 'call_002',
    content: '16:00:00',
};

const cases: {
    name: string;
    input: Message[];
    systems: number;
    turnSizes: number[];
}[] = [
        {
            name: '空数组',
            input: [],
            systems: 0,
            turnSizes: [],
        },
        {
            name: '只有 System',
            input: [S],
            systems: 1,
            turnSizes: [],
        },
        {
            name: '多个 System',
            input: [S, S, U1, A1],
            systems: 2,
            turnSizes: [2],
        },
        {
            name: '没有 System',
            input: [U1, A1],
            systems: 0,
            turnSizes: [2],
        },
        {
            name: '多轮普通对话',
            input: [S, U1, A1, U2, A2],
            systems: 1,
            turnSizes: [2, 2],
        },
        {
            name: '完整工具调用链',
            input: [S, U1, AC, T1, T2, A1],
            systems: 1,
            turnSizes: [5],
        },
        {
            name: '正在执行的任务',
            input: [S, U1, AC, T1, T2],
            systems: 1,
            turnSizes: [4],
        },
        {
            name: '历史对话与当前任务',
            input: [S, U1, A1, U2],
            systems: 1,
            turnSizes: [2, 1],
        },
    ];

for (const test of cases) {
    const before = structuredClone(test.input);
    const result = groupMessages(test.input);

    const sizes = result.turns.map(
        turn => turn.messages.length
    );

    const flattened = [
        ...result.systemMessages,
        ...result.turns.flatMap(turn => turn.messages),
    ];

    const passed =
        result.systemMessages.length === test.systems &&
        JSON.stringify(sizes) === JSON.stringify(test.turnSizes) &&
        JSON.stringify(flattened) === JSON.stringify(before) &&
        JSON.stringify(test.input) === JSON.stringify(before) &&
        new Set(result.turns).size === result.turns.length;

    console.log(passed ? '✅' : '❌', test.name, {
        systems: result.systemMessages.length,
        turnSizes: sizes,
    });
}

const invalidCases: {
    name: string;
    input: Message[];
}[] = [
        { name: '孤立 Assistant', input: [S, A1] },
        { name: '孤立 Tool', input: [T1] },
        { name: '中间出现 System', input: [S, U1, S] },
        {
            name: '不支持的角色',
            input: [
                { role: 'developer', content: 'test' },
            ],
        },
    ];

for (const test of invalidCases) {
    try {
        groupMessages(test.input);
        console.log('❌', test.name, '应该抛出异常');
    } catch (error) {
        console.log('✅', test.name,
            error instanceof Error ? error.message : error
        );
    }
}


function createMockEstimator(toolTokens: number): TokenEstimator {
    return {
        estimateText: () => 0,
        estimateMessage: () => 0,
        estimateMessages: () => 0,
        estimateTools: () => toolTokens,
    };
}

console.log('\n--- Context Budget ---');

const budgetCases = [
    {
        options: {
            contextWindow: 10000,
            reservedOutputTokens: 2000,
            safetyMargin: 1000,
        },
        toolTokens: 500,
        expected: 6500,
    },
    {
        options: {
            contextWindow: 10000,
            reservedOutputTokens: 2000,
        },
        toolTokens: 0,
        expected: 8000,
    },
    {
        options: {
            contextWindow: 10000,
            reservedOutputTokens: 0,
            safetyMargin: 0,
        },
        toolTokens: 0,
        expected: 10000,
    },
    {
        options: {
            contextWindow: 100,
            reservedOutputTokens: 50,
            safetyMargin: 20,
        },
        toolTokens: 29,
        expected: 1,
    },
];

for (const test of budgetCases) {
    const manager = new ContextManager(
        createMockEstimator(test.toolTokens),
        test.options
    );

    const result = manager.calculateBudget();

    const passed =
        result.messageBudget === test.expected &&
        result.toolTokens === test.toolTokens &&
        result.inputBudget ===
        test.expected + test.toolTokens;

    console.log(
        passed ? '✅' : '❌',
        '预算计算',
        result
    );
}

console.log('\n--- Invalid Configuration ---');

const invalidOptions: ContextOptions[] = [
    { contextWindow: 0, reservedOutputTokens: 0 },
    { contextWindow: -100, reservedOutputTokens: 0 },
    { contextWindow: 100.5, reservedOutputTokens: 0 },
    { contextWindow: Infinity, reservedOutputTokens: 0 },
    { contextWindow: NaN, reservedOutputTokens: 0 },
    { contextWindow: 100, reservedOutputTokens: -1 },
    { contextWindow: 100, reservedOutputTokens: 1.5 },
    {
        contextWindow: 100,
        reservedOutputTokens: 0,
        safetyMargin: -1,
    },
    {
        contextWindow: 100,
        reservedOutputTokens: 0,
        safetyMargin: 0.5,
    },
    {
        contextWindow: 100,
        reservedOutputTokens: 100,
    },
    {
        contextWindow: 100,
        reservedOutputTokens: 80,
        safetyMargin: 30,
    },
];

for (const options of invalidOptions) {
    try {
        new ContextManager(createMockEstimator(0), options);
        console.log('❌ 应该拒绝非法配置', options);
    } catch (error) {
        console.log(
            '✅ 拒绝非法配置',
            options,
            error instanceof Error ? error.message : error
        );
    }
}

console.log('\n--- Insufficient Message Budget ---');

for (const toolTokens of [30, 31, 100]) {
    const manager = new ContextManager(
        createMockEstimator(toolTokens),
        {
            contextWindow: 100,
            reservedOutputTokens: 50,
            safetyMargin: 20,
        }
    );

    try {
        manager.calculateBudget();
        console.log('❌ 应该拒绝预算不足', toolTokens);
    } catch (error) {
        console.log('✅ 正确拒绝预算不足', toolTokens);
    }
}


console.log('\n--- Sliding Window ---');

const SW_SYSTEM: Message = {
    role: 'system',
    content: 'System Prompt',
};

const SW_U1: Message = {
    role: 'user',
    content: 'Turn 1 question',
};

const SW_A1: Message = {
    role: 'assistant',
    content: 'Turn 1 answer',
};

const SW_U2: Message = {
    role: 'user',
    content: 'Turn 2 question',
};

const SW_A2: Message = {
    role: 'assistant',
    content: 'Turn 2 answer',
};

const SW_U3: Message = {
    role: 'user',
    content: 'Turn 3 question',
};

const SW_A3: Message = {
    role: 'assistant',
    content: 'Turn 3 answer',
};

const SW_CURRENT: Message = {
    role: 'user',
    content: 'Current task',
};

// 使用已经定义好的工具调用消息 AC、T1、T2
const slidingMessages: Message[] = [
    SW_SYSTEM,
    SW_U1, SW_A1,
    SW_U2, SW_A2,
    SW_U3, SW_A3,
    SW_CURRENT, AC, T1, T2,
];

const tokenCosts = new Map<Message, number>([
    [SW_SYSTEM, 100],

    [SW_U1, 100],
    [SW_A1, 200],

    [SW_U2, 200],
    [SW_A2, 300],

    [SW_U3, 100],
    [SW_A3, 300],

    [SW_CURRENT, 100],
    [AC, 100],
    [T1, 200],
    [T2, 200],
]);

function createSlidingEstimator(
    toolTokens = 0
): TokenEstimator {
    const estimateMessage = (message: Message): number => {
        const cost = tokenCosts.get(message);

        if (cost === undefined) {
            throw new Error('Unexpected message in test');
        }

        return cost;
    };

    return {
        estimateText: () => 0,
        estimateMessage,
        estimateMessages: messages =>
            messages.reduce(
                (total, message) =>
                    total + estimateMessage(message),
                0
            ),
        estimateTools: () => toolTokens,
    };
}


const slidingCases = [
    { budget: 2000, tokens: 1900, removed: 0 },
    { budget: 1900, tokens: 1900, removed: 0 },
    { budget: 1600, tokens: 1600, removed: 1 },
    { budget: 1599, tokens: 1100, removed: 2 },
    { budget: 1200, tokens: 1100, removed: 2 },
    { budget: 1100, tokens: 1100, removed: 2 },
    { budget: 1099, tokens: 700, removed: 3 },
    { budget: 700, tokens: 700, removed: 3 },
];

for (const test of slidingCases) {
    const estimator = createSlidingEstimator();

    const manager = new ContextManager(estimator, {
        contextWindow: test.budget,
        reservedOutputTokens: 0,
    });

    const before = structuredClone(slidingMessages);

    const result = manager.prepare(slidingMessages);

    // 每个历史 Turn 恰好包含两条消息
    const expectedMessages = [
        SW_SYSTEM,
        ...slidingMessages.slice(1 + test.removed * 2),
    ];

    const passed =
        result.messageTokens === test.tokens &&
        result.estimatedInputTokens === test.tokens &&
        result.toolTokens === 0 &&
        result.removedTurns === test.removed &&
        result.messageTokens <= test.budget &&
        estimator.estimateMessages(result.messages)
        === result.messageTokens &&
        JSON.stringify(result.messages)
        === JSON.stringify(expectedMessages) &&
        JSON.stringify(slidingMessages)
        === JSON.stringify(before);

    console.log(
        passed ? '✅' : '❌',
        `Budget ${test.budget}`,
        {
            messageTokens: result.messageTokens,
            removedTurns: result.removedTurns,
            messageCount: result.messages.length,
            prunedToolResults: result.prunedToolResults
        }
    );
}


console.log('\n--- Sliding Window Edge Cases ---');

const edgeCases: {
    name: string;
    messages: Message[];
    budget: number;
    expectedTokens: number;
}[] = [
        {
            name: '空消息数组',
            messages: [],
            budget: 100,
            expectedTokens: 0,
        },
        {
            name: '只有 System',
            messages: [SW_SYSTEM],
            budget: 100,
            expectedTokens: 100,
        },
        {
            name: '只有当前用户消息',
            messages: [SW_CURRENT],
            budget: 100,
            expectedTokens: 100,
        },
        {
            name: 'System 与完整当前任务',
            messages: [SW_SYSTEM, SW_CURRENT, AC, T1, T2],
            budget: 700,
            expectedTokens: 700,
        },
    ];

for (const test of edgeCases) {
    const manager = new ContextManager(
        createSlidingEstimator(),
        {
            contextWindow: test.budget,
            reservedOutputTokens: 0,
        }
    );

    const result = manager.prepare(test.messages);

    const passed =
        result.messageTokens === test.expectedTokens &&
        result.estimatedInputTokens === test.expectedTokens &&
        result.toolTokens === 0 &&
        result.removedTurns === 0 &&
        JSON.stringify(result.messages)
        === JSON.stringify(test.messages);

    console.log(
        passed ? '✅' : '❌',
        test.name,
        {
            messageTokens: result.messageTokens,
            removedTurns: result.removedTurns,
            prunedToolResults: result.prunedToolResults
        }
    );
}


const overflowCases = [
    {
        name: 'System 本身超限',
        messages: [SW_SYSTEM],
        budget: 99,
    },
    {
        name: '当前任务本身超限',
        messages: [SW_CURRENT, AC, T1, T2],
        budget: 599,
    },
    {
        name: 'System 与当前任务合计超限',
        messages: slidingMessages,
        budget: 699,
    },
];

for (const test of overflowCases) {
    const manager = new ContextManager(
        createSlidingEstimator(),
        {
            contextWindow: test.budget,
            reservedOutputTokens: 0,
        }
    );

    const before = structuredClone(test.messages);

    try {
        manager.prepare(test.messages);

        console.log('❌ 应该抛出异常', test.name);
    } catch (error) {
        const passed =
            error instanceof Error &&
            error.message === 'Model context is not enough' &&
            JSON.stringify(test.messages)
            === JSON.stringify(before);

        console.log(
            passed ? '✅' : '❌',
            test.name,
            error instanceof Error ? error.message : error
        );
    }
}


console.log('\n--- Integrated Budget ---');

const integratedManager = new ContextManager(
    createSlidingEstimator(400),
    {
        contextWindow: 2000,
        reservedOutputTokens: 300,
        safetyMargin: 100,
    }
);

const integratedResult =
    integratedManager.prepare(slidingMessages);

const integratedPassed =
    integratedResult.messageTokens === 1100 &&
    integratedResult.toolTokens === 400 &&
    integratedResult.estimatedInputTokens === 1500 &&
    integratedResult.removedTurns === 2 &&
    JSON.stringify(integratedResult.messages) ===
    JSON.stringify([
        SW_SYSTEM,
        SW_U3, SW_A3,
        SW_CURRENT, AC, T1, T2,
    ]);

console.log(
    integratedPassed ? '✅' : '❌',
    '完整预算计算',
    integratedResult
);

const continuousManager = new ContextManager(
    createSlidingEstimator(),
    {
        contextWindow: 1450,
        reservedOutputTokens: 0,
    }
);

const continuousResult =
    continuousManager.prepare(slidingMessages);

// 保留 System、Turn 3、当前任务后剩余 350。
// Turn 2 需要 500，无法容纳。
// Turn 1 虽然只需要 300，但不能跳过 Turn 2 保留它。
const continuousPassed =
    continuousResult.messageTokens === 1100 &&
    continuousResult.removedTurns === 2 &&
    JSON.stringify(continuousResult.messages) ===
    JSON.stringify([
        SW_SYSTEM,
        SW_U3, SW_A3,
        SW_CURRENT, AC, T1, T2,
    ]);

console.log(
    continuousPassed ? '✅' : '❌',
    '禁止跳跃式选择历史',
    {
        messageTokens: continuousResult.messageTokens,
        removedTurns: continuousResult.removedTurns,
        prunedToolResults: continuousResult.prunedToolResults
    }
);
