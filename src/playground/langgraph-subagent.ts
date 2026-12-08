import { END, ReducedValue, START, StateGraph, StateSchema } from "@langchain/langgraph";
import { z } from "zod";

type AgentMessage =
    | {
        role: 'system' | 'user';
        content: string;
    }
    | {
        role: 'assistant';
        content: string;
    }
    | {
        role: 'tool';
        name: string;
        content: string;
    };
const MAX_ITERATIONS = 2;

const SubagentState = new StateSchema({
    task: z.string(),
    code: z.string(),

    messages: new ReducedValue(
        z.array(z.custom<AgentMessage>())
            .default(() => []),
        {
            reducer: (current, update) => [
                ...current,
                ...update,
            ],
        }
    ),

    requestedTool: z.string().optional(),
    answer: z.string().optional(),

    iterations: new ReducedValue(
        z.number().default(0),
        {
            reducer: (current, update) => current + update,
        }
    ),
});


type SubagentStateType = typeof SubagentState.State;

function initialize(
    state: SubagentStateType
): Partial<SubagentStateType> {
    return {
        messages: [
            {
                role: 'system',
                content: 'You are a code review assistant.',
            },
            {
                role: 'user',
                content: state.task,
            },
        ],
    };
}

function callModel(
    state: SubagentStateType
): Partial<SubagentStateType> {
    if (state.iterations >= MAX_ITERATIONS) {
        throw new Error(
            `Max iterations reached: ${MAX_ITERATIONS}`
        );
    }
    const toolMessage = state.messages.find(
        item =>
            item.role === 'tool' &&
            item.name === 'count_todos'
    );

    if (!toolMessage) {
        return {
            iterations: 1,
            requestedTool: 'count_todos',
            answer: '',
            messages: [{
                role: 'assistant',
                content: 'Requesting tool: count_todos',
            }],
        };
    }

    const answer = `Found ${toolMessage.content} TODO lines.`;

    return {
        iterations: 1,
        requestedTool: '',
        answer,
        messages: [{
            role: 'assistant',
            content: answer,
        }],
    };
}

function executeTool(
    state: SubagentStateType
): Partial<SubagentStateType> {
    const { requestedTool, code } = state;
    // TODO 2:
    // 校验 requestedTool === 'count_todos'
    //
    // 统计 state.code 中包含 TODO 的行数
    // 空字符串返回 0
    //
    // 返回：
    // messages: [{
    //   role: 'tool',
    //   name: 'count_todos',
    //   content: String(todoCount)
    // }]
    if (requestedTool !== 'count_todos') {
        throw new Error('Invalid tool call!');
    }

    const todoCount = code === '' ? 0 : code.split(/\r?\n/).reduce((total, prev) => {
        return total + (prev.includes('TODO') ? 1 : 0)
    }, 0)

    return {
        messages: [
            {
                role: 'tool',
                name: 'count_todos',
                content: String(todoCount)
            }
        ]
    }
}

function routeModel(
    state: SubagentStateType
): 'tools' | 'finish' {
    // TODO 3:
    // 有工具请求 -> tools
    // 已生成 answer -> finish
    // 其他情况抛出异常
    const { requestedTool, answer } = state;

    if (requestedTool) {
        return 'tools'
    }
    if (answer) {
        return 'finish'
    }
    throw new Error('Invalid state!');
}

// TODO 4:
// 构建子 Agent Graph
//
// START -> initialize -> callModel
//
// callModel 根据 routeModel 条件分支：
//   tools  -> executeTool
//   finish -> END
//
// executeTool -> callModel
//
// 设置适当的 recursionLimit 防止无限循环
export const subagentGraph = new StateGraph(SubagentState)
    .addNode('initialize', initialize)
    .addNode('callModel', callModel)
    .addNode('executeTool', executeTool)
    .addEdge(START, 'initialize')
    .addEdge('initialize', 'callModel')
    .addConditionalEdges('callModel', routeModel, {
        'tools': 'executeTool',
        'finish': END,
    }).addEdge('executeTool', 'callModel')
    .compile()


// const result = await subagentGraph.invoke(
//     {
//         task: 'Count TODO comments in this code.',
//         code: `
// const a = 1;
// // TODO: validate
// // TODO: add tests
// `,
//     },
//     { recursionLimit: 10 }
// );

// console.dir(result, { depth: null });


const SupervisorState = new StateSchema({
    task: z.string(),
    code: z.string(),

    report: z.string().optional(),
});

type SupervisorStateType =
    typeof SupervisorState.State;

// 用于实验观测
const observations = {
    childMessageCount: 0,
    childIterations: 0,
    parentStateKeys: [] as string[],
};

// ==============================
// Delegation Adapter
// ==============================

async function delegateToSubagent(
    state: SupervisorStateType
): Promise<Partial<SupervisorStateType>> {

    // TODO 1:
    // 调用 subagentGraph.invoke()
    //
    // 只传递：
    // {
    //     task: state.task,
    //     code: state.code,
    // }
    //
    // recursionLimit: 10
    const result = await subagentGraph.invoke({
        task: state.task,
        code: state.code
    })

    // TODO 2:
    // 校验子 Agent 的 answer
    // 必须为非空字符串
    if (!result.answer) {
        throw new Error('Agent answer cannot be empty!');
    }

    // TODO 3:
    // 更新 observations：
    //
    // childMessageCount = result.messages.length
    // childIterations = result.iterations
    observations.childMessageCount = result.messages.length;
    observations.childIterations = result.iterations;

    // TODO 4:
    // 只返回：
    // { report: result.answer }
    //
    // 不要把 messages 返回给 Supervisor
    return {
        report: result.answer
    }
}

// ==============================
// Supervisor Graph
// ==============================

// TODO 5:
//
// START
//   -> delegateToSubagent
//   -> END
//
// 构建并编译 supervisorGraph
export const supervisorGraph = new StateGraph(SupervisorState)
    .addNode('delegateToSubagent', delegateToSubagent)
    .addEdge(START, 'delegateToSubagent')
    .addEdge('delegateToSubagent', END)
    .compile();

// ==============================
// Experiment
// ==============================

// const result = await supervisorGraph.invoke({
//     task: 'Count TODO comments in this code.',
//     code: `
// const a = 1;
// // TODO: validate
// // TODO: add tests
// `,
// });

// observations.parentStateKeys = Object.keys(result);

// console.dir({
//     result,
//     observations,
// }, { depth: null });