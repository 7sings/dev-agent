
import { HeuristicTokenEstimator } from '../core/token-estimator.js';
import type { Message } from '../types.js';
import { getCurrentTimeTool } from '../tools/get-current-time.js';

const estimator = new HeuristicTokenEstimator();

const cases: [string, number][] = [
    ['', 0],
    ['a', 1],
    ['abcd', 1],
    ['abcde', 2],
    ['abcdefgh', 2],
    ['你好', 2],
    ['abcd你好', 3],
    ['🚀', 1],
    ['Hello，你好！', 6],
];

for (const [text, expected] of cases) {
    const actual = estimator.estimateText(text);

    console.log(
        actual === expected ? '✅' : '❌',
        JSON.stringify(text),
        { expected, actual }
    );
}

const messages: Message[] = [
    {
        role: 'system',
        content: '你是一名研发助手',
    },
    {
        role: 'user',
        content: '上海现在几点？',
    },
    {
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
        ],
    },
    {
        role: 'tool',
        tool_call_id: 'call_001',
        content: '上海现在是下午三点',
    },
];

console.log('\n--- Message Estimation ---');

for (const message of messages) {
    console.log(
        message.role,
        estimator.estimateMessage(message)
    );
}

console.log(
    'Total Message Tokens:',
    estimator.estimateMessages(messages)
);

console.log(
    'Empty Messages:',
    estimator.estimateMessages([])
);

console.log('\n--- Tool Schema Estimation ---');

console.log(
    'Empty Tools:',
    estimator.estimateTools([])
);

console.log(
    'get_current_time Schema Tokens:',
    estimator.estimateTools([
        getCurrentTimeTool.schema,
    ])
);
