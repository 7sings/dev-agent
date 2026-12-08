
type Message = {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content: string;
};

const task = 'Review this code and summarize the findings.';

const toolResults = [
    'SOURCE_CODE_A: ' + 'a'.repeat(10_000),
    'SOURCE_CODE_B: ' + 'b'.repeat(15_000),
    'SEARCH_RESULTS: ' + 'c'.repeat(8_000),
];

const summaries = [
    'Module A: 2 TODOs, no critical issues.',
    'Module B: 1 TODO, potential performance issue.',
    'Search: found 3 related references.',
];

// 实验用字符数指标，不是真实 Token 数
function contextChars(messages: Message[]): number {
    return messages.reduce(
        (total, message) => total + message.content.length,
        0
    );
}

// ==============================
// Strategy A: Shared Context
// ==============================

function buildSharedContext(): Message[] {
    // TODO 1:
    // 返回完整的消息数组：
    //
    // system: You are a code review assistant.
    // user: task
    //
    // 然后把 toolResults 中每一个结果
    // 都作为 tool message 添加进来
    //
    // 最后添加 assistant message，
    // content 是 summaries.join('\n')
    const messages: Message[] = [
        {
            role: 'system',
            content: 'You are a code review assistant.'
        },
        {
            role: 'user',
            content: task
        }
    ];

    for (const result of toolResults) {
        messages.push({
            role: 'tool',
            content: result
        })
    }

    messages.push({
        role: 'assistant',
        content: summaries.join('\n')
    })

    return messages;
}

// ==============================
// Strategy B: Isolated Context
// ==============================

function buildIsolatedContext(): {
    supervisorMessages: Message[];
    subagentMessages: Message[][];
} {
    // TODO 2:
    // 创建 supervisorMessages：
    //
    // system: You are a supervisor.
    // user: task
    //
    // 只添加 summaries 作为 assistant message
    // 不包含原始 toolResults

    const supervisorMessages: Message[] = [
        {
            role: 'system',
            content: 'You are a supervisor.'
        },
        {
            role: 'user',
            content: task
        },
        {
            role: 'assistant',
            content: summaries.join('\n')
        }
    ];

    //
    // TODO 3:
    // 对每个 toolResult 创建一个独立的
    // Subagent 消息数组：
    //
    // system: You are a specialized code reviewer.
    // user: task
    // tool: 对应的 toolResult
    // assistant: 对应的 summary
    //
    // 返回 supervisorMessages、subagentMessages
    const subagentMessages: Message[][] = [];
    for (let i = 0; i < toolResults.length; i++) {
        const result = toolResults[i];
        if (!result) {
            throw new Error('Empty tool result!');
        }
        const toolMessage: Message[] = [
            {
                role: 'system',
                content: 'You are a specialized code reviewer.'
            },
            {
                role: 'user',
                content: task,
            },
            {
                role: 'tool',
                content: result
            },
            {
                role: 'assistant',
                content: summaries[i]!

            }
        ]
        subagentMessages.push(toolMessage);
    }
    return {
        supervisorMessages,
        subagentMessages
    }
}

// ==============================
// Measurement
// ==============================

// TODO 4:
// 构造两种 Strategy
//
const sharedContextChars = contextChars(buildSharedContext());
console.log(`sharedContextChars: ${sharedContextChars}`)

const { supervisorMessages, subagentMessages } = buildIsolatedContext();

const isolatedSupervisorChars = contextChars(supervisorMessages);

console.log(`isolatedSupervisorChars: ${isolatedSupervisorChars}`);
let i = 0;
for (const subagentMessage of subagentMessages) {
    const subagentContextChars = contextChars(subagentMessage);
    console.log(`${i++}: subagentContextChars: ${subagentContextChars}`)
}

const supervisorReductionRate = 1 - isolatedSupervisorChars / sharedContextChars;

console.log(`supervisorReductionRate is: ${supervisorReductionRate}`);
// TODO 5:
// 分别统计：
// sharedContextChars
// isolatedSupervisorChars
// subagentContextChars（每个子 Agent）
//
// TODO 6:
// 计算：
// supervisorReductionRate
// = 1 - isolatedSupervisorChars / sharedContextChars
//
// 输出完整的统计结果
