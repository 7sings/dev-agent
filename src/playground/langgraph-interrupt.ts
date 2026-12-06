
import {
    StateSchema,
    ReducedValue,
    StateGraph,
    START,
    END,
    MemorySaver,
    interrupt,
    Command,
} from '@langchain/langgraph';

import { z } from 'zod';

const InterruptState = new StateSchema({
    input: z.string(),
    question: z.string().optional(),
    name: z.string().optional(),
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

type State = typeof InterruptState.State;

// 外部计数器，记录节点真实执行次数
const executionCounts = {
    prepare: 0,
    askHuman: 0,
    finalize: 0,
};

function prepare(state: State): Partial<State> {
    executionCounts.prepare++;

    // TODO 1:
    // 返回 question: 'What is your name?'
    // logs: ['prepare completed']
    return {
        question: 'What is your name?',
        logs: ['prepare completed']
    }
}

function askHuman(state: State): Partial<State> {
    executionCounts.askHuman++;

    console.log('[askHuman] Before interrupt');

    // TODO 2:
    // 校验 question 是否存在
    if (!state.question) {
        throw new Error('question missing');
    }
    // TODO 3:
    // 使用 interrupt 请求人工输入
    // 传入对象：
    // {
    //     type: 'human_input',
    //     question: state.question
    // }
    //
    // 使用 unknown 接收返回值
    const answer: unknown = interrupt({
        type: 'human_input',
        question: state.question,
    });


    // const answer: unknown = ...

    console.log('[askHuman] After interrupt');

    // TODO 4:
    // 使用 Zod 校验 answer 为非空白字符串
    // z.string().trim().min(1).parse(...)
    const name = z.string().trim().min(1).parse(answer);

    // TODO 5:
    // 返回 name 和 logs: ['askHuman completed']
    return {
        name,
        logs: ['askHuman completed'],
    }
}

function finalize(state: State): Partial<State> {
    executionCounts.finalize++;

    // TODO 6:
    // 校验 name 存在
    // 返回 result: `Hello, ${state.name}!`
    // logs: ['finalize completed']
    const { name } = state;
    if (!name) {
        throw new Error('No name found');
    }

    return {
        result: `Hello, ${state.name}!`,
        logs: ['finalize completed']
    }
}

const checkpointer = new MemorySaver();

// TODO 7:
// 创建并编译 Graph
// START -> prepare -> askHuman -> finalize -> END
const graph = new StateGraph(InterruptState)
    .addNode('prepare', prepare)
    .addNode('askHuman', askHuman)
    .addNode('finalize', finalize)
    .addEdge(START, 'prepare')
    .addEdge('prepare', 'askHuman')
    .addEdge('askHuman', 'finalize')
    .addEdge('finalize', END)
    .compile({ checkpointer })

const config = {
    configurable: {
        thread_id: 'interrupt-task-1',
    },
};

// TODO 8:
// 第一次 invoke
// 输入 { input: 'Introduce yourself' }
// 输出 invoke 返回值
// 输出 executionCounts
const result = await graph.invoke({ input: 'Introduce yourself' }, config);

console.log(result);

console.log(executionCounts)
// TODO 9:
// 使用 getState(config)
// 输出 values、next、tasks
// 观察 tasks 中的 interrupts
const snapShot = await graph.getState(config);
console.log('first snapshot', {
    values: snapShot.values,
    next: snapShot.next,
    tasks: snapShot.tasks
})

// TODO 10:
// 使用 new Command({ resume: 'Zeq群' })
// 恢复同一个 Thread
// 输出最终结果、executionCounts

const res = await graph.invoke(new Command({
    resume: 'Zeq群',
}),
    config);

// TODO 11:
// 再次 getState(config)
// 确认 next 和 tasks 为空

const snap = await graph.getState(config);

console.log('second snapshot', {
    next: snap.next,
    tasks: snap.tasks
})


export {
    graph,
    executionCounts,
};