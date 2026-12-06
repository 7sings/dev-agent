
import {
    StateSchema,
    ReducedValue,
    StateGraph,
    START,
    END,
    MemorySaver,
    Command,
    interrupt,
} from '@langchain/langgraph';

import { z } from 'zod';

const ToolCallSchema = z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    args: z.record(z.string(), z.unknown()),
});

const PermissionSchema = z.enum([
    'allow',
    'review',
    'deny',
]);

const DecisionSchema = z.discriminatedUnion('type', [
    z.strictObject({
        type: z.literal('approve'),
    }),
    z.strictObject({
        type: z.literal('reject'),
    }),
    z.strictObject({
        type: z.literal('modify'),
        args: z.record(z.string(), z.unknown()),
    }),
]);

const WriteArgsSchema = z.strictObject({
    path: z.string().trim().min(1),
    content: z.string(),
});

const ReadArgsSchema = z.strictObject({
    path: z.string().trim().min(1),
});

const ApprovalState = new StateSchema({
    toolCall: ToolCallSchema,

    permission: PermissionSchema.optional(),
    decision: DecisionSchema.optional(),

    effectiveToolCall: ToolCallSchema.optional(),

    status: z.enum([
        'pending',
        'executed',
        'rejected',
    ]).default('pending'),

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

type State = typeof ApprovalState.State;

// 模拟外部工具调用次数
let toolExecutionCount = 0;

function checkPermission(state: State): Partial<State> {
    // TODO 1:
    // read_file  -> allow
    // write_file -> review
    // 其他工具   -> deny
    //
    // 返回 permission
    // logs: [`Permission: ${permission}`]

    const permission = getPermission(state.toolCall.name);

    return {
        permission,
        logs: [`Permission: ${permission}`],
    };
}

function routePermission(state: State) {
    // TODO 2:
    // allow  -> executeTool
    // review -> humanApproval
    // deny   -> rejectTool
    //
    // 未知 permission 抛出异常
    const { permission } = state;
    switch (permission) {
        case 'allow':
            return 'executeTool';
        case 'review':
            return 'humanApproval';
        case 'deny':
            return 'rejectTool'
        default:
            throw new Error('Unknown permission');
    }

}


function humanApproval(state: State): Partial<State> {
    const answer: unknown = interrupt({
        type: 'tool_approval',
        toolCall: state.toolCall,
    });

    const decision = DecisionSchema.parse(answer);

    // TODO 1:
    // 根据 decision.type 分别处理
    //
    // approve:
    // effectiveToolCall 为原始 toolCall
    //
    // reject:
    // 不生成 effectiveToolCall
    //
    // modify:
    // 保留原始 toolCall 的 id 和 name
    // 使用 decision.args 替换 args
    //
    // 注意不要直接修改 state.toolCall
    let effectiveToolCall: z.infer<typeof ToolCallSchema> | undefined;
    switch (decision.type) {
        case 'approve':
            effectiveToolCall = state.toolCall;
            break;
        case 'reject':
            effectiveToolCall = undefined;
            break;
        case 'modify':
            effectiveToolCall = {
                ...state.toolCall,
                args: decision.args
            }

    }

    // TODO 2:
    // 返回 decision、effectiveToolCall
    // logs: [`Decision: ${decision.type}`]
    return {
        decision,
        effectiveToolCall,
        logs: [`Decision: ${decision.type}`]
    }
}


function routeDecision(state: State) {
    // TODO 5:
    // approve -> executeTool
    // reject  -> rejectTool
    // 其他情况抛出异常
    switch (state.decision?.type) {
        case 'approve':
            return 'executeTool'
        case 'reject':
            return 'rejectTool'
        case 'modify':
            return 'executeTool'
        default:
            throw new Error('Unknown decision');
    }
}



function executeTool(state: State): Partial<State> {
    const {
        permission,
        toolCall,
        effectiveToolCall,
        decision,
    } = state;

    // TODO 1:
    // 重新计算权限，校验是否与 State 一致

    const expectedPermission = getPermission(toolCall.name);

    if (permission !== expectedPermission) {
        throw new Error('Permission mismatch');
    }

    const canExecute =
        permission === 'allow' ||
        (
            permission === 'review' &&
            (
                decision?.type === 'approve' ||
                decision?.type === 'modify'
            )
        );

    if (!canExecute) {
        throw new Error('Permission denied');
    }

    const candidateToolCall =
        permission === 'allow'
            ? toolCall
            : effectiveToolCall;

    // TODO 2:
    // 校验 candidateToolCall 存在
    if (!candidateToolCall) {
        throw new Error('Invalid tool call, no tool call exist');
    }
    // TODO 3:
    // 校验 id 和 name 与原始请求一致
    if (candidateToolCall.name !== toolCall.name || candidateToolCall.id !== toolCall.id) {
        throw new Error('Invalid tool call id or name!');
    }
    const { name, args } = candidateToolCall;
    // TODO 4:
    // 根据 name 校验 args
    // 使用新的 validatedArgs 变量
    // 不修改 candidateToolCall
    let validatedArgs;
    if (name === 'read_file') {
        validatedArgs = ReadArgsSchema.parse(args)
    } else if (name === 'write_file') {
        validatedArgs = WriteArgsSchema.parse(args);
    } else {
        throw new Error('Invalid tool call name!');
    }

    // TODO 5:
    // 构造新的 finalToolCall 对象
    const finalToolCall = {
        ...candidateToolCall,
        args: validatedArgs
    }
    toolExecutionCount++;

    // TODO 6:
    // 返回 finalToolCall 作为 effectiveToolCall
    // status、result、logs 保持原来的协议
    return {
        effectiveToolCall: finalToolCall,
        status: 'executed',
        result: `Tool ${name} executed`,
        logs: [`Tool ${name} executed`]
    }
}


function rejectTool(state: State): Partial<State> {
    // TODO 8:
    // status: 'rejected'
    // result: `Rejected: ${state.toolCall.name}`
    // logs: ['Tool rejected']
    return {
        status: 'rejected',
        result: `Rejected: ${state.toolCall.name}`,
        logs: ['Tool rejected']
    }
}

function getPermission(
    name: string
): z.infer<typeof PermissionSchema> {
    switch (name) {
        case 'read_file':
            return 'allow';

        case 'write_file':
            return 'review';

        default:
            return 'deny';
    }
}

const checkpointer = new MemorySaver();

// TODO 9:
// 创建 Graph，注册四个节点
//
// START -> checkPermission
//
// checkPermission -> 条件路由
// humanApproval   -> 条件路由
//
// executeTool -> END
// rejectTool  -> END
//
// 注入 checkpointer

const graph = new StateGraph(ApprovalState)
    .addNode('checkPermission', checkPermission)
    .addNode('humanApproval', humanApproval)
    .addNode('executeTool', executeTool)
    .addNode('rejectTool', rejectTool)
    .addEdge(START, 'checkPermission')
    .addConditionalEdges('checkPermission', routePermission)
    .addConditionalEdges('humanApproval', routeDecision)
    .addEdge('executeTool', END)
    .addEdge('rejectTool', END)
    .compile({
        checkpointer
    })
function createConfig(taskId: string) {
    return {
        configurable: {
            thread_id: taskId,
        },
    };
}

const readToolCall = {
    id: 'call-1',
    name: 'read_file',
    args: {
        path: 'src/index.ts',
    },
};

const writeToolCall = {
    id: 'call-2',
    name: 'write_file',
    args: {
        path: 'src/index.ts',
        content: '// updated',
    },
};

const unknownToolCall = {
    id: 'call-3',
    name: 'web_search',
    args: {
        url: 'google.com'
    },
};

// TODO 10:
// 完成下面四个实验
// 每个实验使用独立的 thread_id
// 每次实验前重置 toolExecutionCount

// async function experiment(toolCall: z.infer<typeof ToolCallSchema>, taskId: string, resume?: z.infer<typeof DecisionSchema>) {
//     console.log(`task: ${taskId} start`);
//     toolExecutionCount = 0;
//     const config = createConfig(taskId);
//     const result = await graph.invoke({ toolCall }, config);
//     console.log(result);
//     // TODO 9:
//     // 使用 getState(config)
//     // 输出 values、next、tasks
//     // 观察 tasks 中的 interrupts
//     const beforeSnapshot = await graph.getState(config);
//     console.log('beforeSnapshot', {
//         values: beforeSnapshot.values,
//         next: beforeSnapshot.next,
//         tasks: beforeSnapshot.tasks
//     })

//     // TODO 10:
//     // 使用 new Command({ resume: 'Zeq群' })
//     // 恢复同一个 Thread
//     // 输出最终结果、executionCounts

//     if (resume !== undefined) {
//         const res = await graph.invoke(new Command({
//             resume,
//         }),
//             config);
//         console.log('Recovery Result:', res);
//         // TODO 11:
//         // 再次 getState(config)
//         // 确认 next 和 tasks 为空

//         const afterSnapshot = await graph.getState(config);

//         console.log('afterSnapshot', {
//             next: afterSnapshot.next,
//             tasks: afterSnapshot.tasks
//         })
//     }

//     console.log('Final Tool Execution Count:', toolExecutionCount);
//     console.log(`task: ${taskId} end`);


// }

// await experiment(readToolCall, 'task-1');

// await experiment(writeToolCall, 'task-2', { type: 'approve' });

// await experiment(writeToolCall, 'task-3', { type: 'reject' });

// await experiment(writeToolCall, 'task-4', {
//     type: 'modify', args: {
//         path: 'src/playground/demo.ts',
//         content: '// modified by human',
//     },
// });


// import assert from 'node:assert/strict';

// // Case 5：缺少必填参数
// await assert.rejects(
//     () => experiment(writeToolCall, 'task-5', {
//         type: 'modify',
//         args: {
//             path: 'src/playground/demo.ts',
//         },
//     }),
//     z.ZodError
// );

// assert.equal(toolExecutionCount, 0);

// console.log('✅ 缺少 content，拒绝执行');

// // Case 6：非法审批类型
// await assert.rejects(
//     () => experiment(writeToolCall, 'task-6', {
//         // @ts-ignore
//         type: 'invalid',
//         args: {
//             path: 'src/playground/demo.ts',
//             content: '// modified by human',
//         },
//     }),
//     z.ZodError
// );

// assert.equal(toolExecutionCount, 0);

// console.log('✅ 非法 decision，拒绝执行');

function getToolExecutionCount() {
    return toolExecutionCount;
}

function resetToolExecutionCount() {
    toolExecutionCount = 0;
}

export {
    graph,
    executeTool,
    getToolExecutionCount,
    resetToolExecutionCount,
};

export type { State };