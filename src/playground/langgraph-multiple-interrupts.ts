
import {
    StateSchema,
    StateGraph,
    START,
    END,
    MemorySaver,
    interrupt,
    Command,
} from '@langchain/langgraph';

import { z } from 'zod';

const InformationState = new StateSchema({
    input: z.string(),
    name: z.string().trim().min(1),
    age: z.number().optional(),
    result: z.string().optional(),
});

type State = typeof InformationState.State;

const executionCounts = {
    nodeEntry: 0,
    beforeName: 0,
    afterName: 0,
    beforeAge: 0,
    afterAge: 0,
    completed: 0,
};

function collectInformation(
    state: State
): Partial<State> {
    executionCounts.nodeEntry++;

    console.log('[Node Entry]');

    executionCounts.beforeName++;

    // TODO 1:
    // 使用 interrupt 请求姓名
    // payload:
    // { type: 'name', question: 'What is your name?' }
    //
    // 使用 Zod 校验非空白字符串
    const name = z.string().trim().min(1).parse(interrupt({
        type: 'name',
        question: 'What is your name?'
    }));

    executionCounts.afterName++;

    // TODO 2:
    // 打印获得的 name
    console.log(`Interrupted name: ${name}`);
    executionCounts.beforeAge++;

    // TODO 3:
    // 使用 interrupt 请求年龄
    // payload:
    // { type: 'age', question: 'How old are you?' }
    //
    // 使用 Zod 校验整数，范围 0~150
    const age = z.int().min(0).max(150).parse(interrupt({ type: 'age', question: 'How old are you?' }));
    executionCounts.afterAge++;

    // TODO 4:
    // 打印获得的 age
    console.log(`Interrupted age: ${age}`);

    executionCounts.completed++;

    // TODO 5:
    // 返回 name、age
    // result: `${name} is ${age} years old`
    return {
        name, age,
        result: `${name} is ${age} years old`,
    }
}

const checkpointer = new MemorySaver();

// TODO 6:
// 创建单节点 Graph
// START -> collectInformation -> END
const graph = new StateGraph(InformationState)
    .addNode('collectInformation', collectInformation)
    .addEdge(START, 'collectInformation')
    .addEdge('collectInformation', END)
    .compile({ checkpointer });

const config = {
    configurable: {
        thread_id: 'multiple-interrupts-task',
    },
};
let currentIndex = 1;
async function experiment(
    input: string | number,
    resume = false
) {
    console.log(`${currentIndex} run start`);

    if (!resume && typeof input !== 'string') {
        throw new Error('Initial input must be a string');
    }

    const res = resume
        ? await graph.invoke(
            new Command({ resume: input }),
            config
        )
        : await graph.invoke(
            { input: String(input) },
            config
        );

    console.dir({
        result: res,
        executionCounts: { ...executionCounts },
        snapshot: await graph.getState(config),
    }, { depth: null });

    console.log(`${currentIndex} run end`);

    currentIndex++;
}

// TODO 7:
// 第一次 invoke
// 输入 { input: 'Collect information' }
//
// 输出 invoke 结果、executionCounts
// 使用 getState 查看当前 State
// await experiment('Collect information')


// // TODO 8:
// // 第二次 invoke
// // new Command({ resume: 'Alice' })
// //
// // 输出 invoke 结果、executionCounts
// // 使用 getState 查看当前 State
// await experiment('Alice', true);


// // TODO 9:
// // 第三次 invoke
// // new Command({ resume: 28 })
// //
// // 输出最终结果、executionCounts
// // 确认 next 和 tasks 为空
// await experiment(28, true);

export {
    graph,
    executionCounts,
};
