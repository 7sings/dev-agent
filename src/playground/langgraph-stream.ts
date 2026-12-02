
import {
    StateSchema,
    StateGraph,
    START,
    END,
    ReducedValue,
} from '@langchain/langgraph';

import type {
    LangGraphRunnableConfig
} from '@langchain/langgraph';

import { z } from 'zod';

import { setTimeout as sleep } from 'node:timers/promises';

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

type ProgressEvent = {
    type: 'progress';
    node: string;
    progress: number;
    message?: string;
};
// TODO 1:
// 定义共享 State Schema
const WorkflowState = new StateSchema({
    input: z.string(),
    normalized: z.string().optional(),
    charCount: z.number().optional(),
    wordCount: z.number().optional(),
    summary: z.string().optional(),
    logs: new ReducedValue(
        z.array(z.string()).default(() => []),
        {
            reducer: (current, update) => {
                // TODO 1：实现日志累加
                return [...current, ...update];
            },
        }
    ),

    executedNodes: new ReducedValue(
        z.number().default(0),
        {
            reducer: (current, update) => current + update,
        }
    )
});


// TODO 2:
// 实现 normalize 节点
// 去除首尾空格并转为小写
function normalize(state: typeof WorkflowState.State) {
    // Your code
    return {
        normalized: state.input.trim().toLowerCase(),
        logs: ['normalize executed'],
        executedNodes: 1
    }
}


// TODO 3:
// 实现 analyze 节点
// 统计字符数（包含中间空格）
// 统计单词数（连续空白作为分隔符）
// 空字符串的单词数应为 0
async function countWords(
    state: typeof WorkflowState.State,
    config: LangGraphRunnableConfig
) {
    const { normalized } = state;

    if (normalized === undefined) {
        throw new Error('normalized 字段未定义');
    }

    // TODO 1：封装 emitProgress 方法
    // 通过 config.writer 发送 ProgressEvent
    const emitProgress = (progress: number) => {
        const event: ProgressEvent = {
            type: 'progress',
            node: 'countWords',
            progress,
        }
        config.writer?.(event);
    }

    // TODO 2：发送 0% 进度
    emitProgress(0);

    // TODO 3：模拟四个执行阶段
    // 每个阶段 sleep(500)
    // 分别发送 25%、50%、75%、100%
    for (const progress of [25, 50, 75, 100]) {
        await sleep(20);
        emitProgress(progress);
    }

    // TODO 4：统计单词数量
    const wordCount = normalized.split(/\s+/).filter(Boolean).length;
    // TODO 5：返回原有局部 State 更新
    return {
        wordCount,
        logs: ['countWords executed'],
        executedNodes: 1
    }
}

async function countCharacters(state: typeof WorkflowState.State) {
    const { normalized } = state;
    if (normalized === undefined) {
        throw new Error('normalized 字段未定义');
    }
    // console.log('[countChars] start');
    await sleep(20);
    const charCount = normalized.length;
    // console.log('[countChars] end');
    // Your code
    return {
        charCount,
        logs: ['countCharacters executed'],
        executedNodes: 1
    }
}


// TODO 4:
// 实现 summarize 节点
// 输出 Characters: 15, Words: 2
function summarize(state: typeof WorkflowState.State) {
    const { charCount, wordCount } = state;

    if (charCount === undefined || wordCount === undefined) {
        throw new Error('Analysis result is missing');
    }

    return {
        summary: `Characters: ${charCount}, Words: ${wordCount}`,
        logs: ['summarize executed'],
        executedNodes: 1,
    };
}


// TODO 5:
// 使用 addNode 注册三个节点
// 使用 addEdge 串联执行流程
// START -> normalize -> countCharacters | countWords -> summarize -> END

const graph = new StateGraph(WorkflowState).addNode('normalize', normalize)
    .addNode('countCharacters', countCharacters)
    .addNode('countWords', countWords)
    .addNode('summarize', summarize)
    .addEdge(START, 'normalize')
    .addEdge('normalize', 'countCharacters')
    .addEdge('normalize', 'countWords')
    .addEdge(['countCharacters', 'countWords'], 'summarize')
    .addEdge('summarize', END)
    // Your code
    .compile();


const start = performance.now();

const stream = await graph.stream(
    {
        input: 'Hello World',
    },
    {
        streamMode: [
            'custom',
            'updates',
            'values',
        ],
    }
);

// for await (const [mode, chunk] of stream) {
//     const elapsed = performance.now() - start;

//     console.log(
//         `[${elapsed.toFixed(2)}ms] [${mode}]`,
//         JSON.stringify(chunk, null, 2)
//     );
// }


let passed = 0;
let failed = 0;

type StreamEvent = {
    mode: string;
    chunk: unknown;
};

const progressEventSchema = z.object({
    type: z.literal('progress'),
    node: z.literal('countWords'),
    progress: z.number().min(0).max(100),
});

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

async function collectEvents(
    input = 'Hello World'
): Promise<StreamEvent[]> {
    const events: StreamEvent[] = [];

    const stream = await graph.stream(
        { input },
        {
            streamMode: [
                'custom',
                'updates',
                'values',
            ],
        }
    );

    for await (const [mode, chunk] of stream) {
        events.push({ mode, chunk });
    }

    return events;
}

console.log('\n🧪 LangGraph Streaming Tests\n');

await test('Case 1: 三种 Streaming Mode 均有输出', async () => {
    const events = await collectEvents();

    const modes = new Set(
        events.map(event => event.mode)
    );

    assert.deepEqual(
        [...modes].sort(),
        ['custom', 'updates', 'values']
    );
});

await test('Case 2: Custom 进度完整且递增', async () => {
    const events = await collectEvents();

    const progress = events
        .filter(event => event.mode === 'custom')
        .map(event =>
            progressEventSchema.parse(event.chunk).progress
        );

    assert.deepEqual(
        progress,
        [0, 25, 50, 75, 100]
    );
});

await test('Case 3: 四个节点各产生一次更新', async () => {
    const events = await collectEvents();

    const updates = events.filter(
        event => event.mode === 'updates'
    );

    const names = updates.flatMap(event =>
        Object.keys(z.record(
            z.string(),
            z.unknown()
        ).parse(event.chunk))
    );

    assert.equal(updates.length, 4);

    assert.deepEqual(names.sort(), [
        'countCharacters',
        'countWords',
        'normalize',
        'summarize',
    ]);
});

await test('Case 4: Values 展示 Reducer 合并结果', async () => {
    const events = await collectEvents();

    const counterSchema = z.object({
        executedNodes: z.number(),
    });

    const counts = events
        .filter(event => event.mode === 'values')
        .map(event =>
            counterSchema.parse(event.chunk).executedNodes
        );

    assert.deepEqual(counts, [0, 1, 3, 4]);
});

await test('Case 5: Custom 事件先于节点最终更新', async () => {
    const events = await collectEvents();

    const progressIndex = events.findIndex(event => {
        if (event.mode !== 'custom') return false;

        return progressEventSchema
            .parse(event.chunk).progress === 100;
    });

    const updateIndex = events.findIndex(event => {
        if (event.mode !== 'updates') return false;

        const update = z.record(
            z.string(),
            z.unknown()
        ).parse(event.chunk);

        return Object.hasOwn(update, 'countWords');
    });

    assert.ok(progressIndex >= 0);
    assert.ok(updateIndex > progressIndex);
});

await test('Case 6: Custom 数据不会自动写入 State', async () => {
    const events = await collectEvents();

    const values = events.filter(
        event => event.mode === 'values'
    );

    for (const event of values) {
        const state = z.record(
            z.string(),
            z.unknown()
        ).parse(event.chunk);

        assert.equal(
            Object.hasOwn(state, 'progress'),
            false
        );
    }
});

await test('Case 7: 最终 Values 与 invoke 结果一致', async () => {
    const events = await collectEvents();

    const finalEvent = events
        .filter(event => event.mode === 'values')
        .at(-1);

    assert.ok(finalEvent);

    const result = await graph.invoke({
        input: 'Hello World',
    });

    assert.deepEqual(finalEvent.chunk, result);
});

await test('Case 8: 多次 Stream 执行相互隔离', async () => {
    const first = await collectEvents('First');
    const second = await collectEvents('Hello World');

    const finalSchema = z.object({
        input: z.string(),
        executedNodes: z.number(),
        summary: z.string(),
    });

    const firstState = finalSchema.parse(
        first.filter(e => e.mode === 'values')
            .at(-1)?.chunk
    );

    const secondState = finalSchema.parse(
        second.filter(e => e.mode === 'values')
            .at(-1)?.chunk
    );

    assert.equal(firstState.input, 'First');
    assert.equal(secondState.input, 'Hello World');

    assert.equal(firstState.executedNodes, 4);
    assert.equal(secondState.executedNodes, 4);

    assert.equal(
        firstState.summary,
        'Characters: 5, Words: 1'
    );

    assert.equal(
        secondState.summary,
        'Characters: 11, Words: 2'
    );
});

await test('Case 9: 已发送 Custom 事件不因异常撤回', async () => {
    const ErrorState = new StateSchema({
        input: z.string(),
    });

    const errorGraph = new StateGraph(ErrorState)
        .addNode(
            'failingNode',
            async (
                _state,
                config: LangGraphRunnableConfig
            ) => {
                config.writer?.({ progress: 50 });

                await sleep(20);

                throw new Error('Expected node failure');
            }
        )
        .addEdge(START, 'failingNode')
        .addEdge('failingNode', END)
        .compile();

    const received: unknown[] = [];

    await assert.rejects(async () => {
        const stream = await errorGraph.stream(
            { input: 'test' },
            { streamMode: 'custom' }
        );

        for await (const chunk of stream) {
            received.push(chunk);
        }
    }, /Expected node failure/);

    assert.deepEqual(received, [
        { progress: 50 },
    ]);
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
