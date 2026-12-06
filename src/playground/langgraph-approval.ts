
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

const DecisionSchema = z.enum([
    'approve',
    'reject',
]);

const ApprovalState = new StateSchema({
    toolCall: ToolCallSchema,

    permission: PermissionSchema.optional(),
    decision: DecisionSchema.optional(),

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

    const { toolCall } = state;
    let permission: 'allow' | 'review' | 'deny' = 'deny';
    if (toolCall.name === 'read_file') {
        permission = 'allow';
    }
    if (toolCall.name === 'write_file') {
        permission = 'review';
    }
    return {
        permission,
        logs: [`Permission: ${permission}`]
    }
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
    // TODO 3:
    // 使用 interrupt 请求人工审批
    //
    // payload:
    // {
    //     type: 'tool_approval',
    //     toolCall: state.toolCall
    // }
    const answer = interrupt({
        type: 'tool_approval',
        toolCall: state.toolCall
    })

    // TODO 4:
    // 使用 DecisionSchema 校验人工决策
    //
    // 返回 decision
    // logs: [`Decision: ${decision}`]
    const decision = DecisionSchema.parse(answer);

    return {
        decision,
        logs: [`Decision: ${decision}`]
    }
}

function routeDecision(state: State) {
    // TODO 5:
    // approve -> executeTool
    // reject  -> rejectTool
    // 其他情况抛出异常
    switch (state.decision) {
        case 'approve':
            return 'executeTool'
        case 'reject':
            return 'rejectTool'
        default:
            throw new Error('Unknown decision');
    }
}

function executeTool(state: State): Partial<State> {
    const { permission, decision } = state;
    // TODO 6:
    // 防御性权限检查：
    //
    // permission === 'allow'
    // 或者
    // permission === 'review'
    // 且 decision === 'approve'
    //
    // 不满足条件则抛出异常
    // 注意：必须先检查，再执行工具
    const canExecute =
        permission === 'allow' ||
        (
            permission === 'review' &&
            decision === 'approve'
        );

    if (!canExecute) {
        throw new Error('No permission to execute tool!');
    }

    toolExecutionCount++;

    // TODO 7:
    // 模拟工具成功
    // status: 'executed'
    // result: `Executed: ${state.toolCall.name}`
    // logs: ['Tool executed']
    return {
        status: 'executed',
        result: `Executed: ${state.toolCall.name}`,
        logs: ['Tool executed']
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

async function experiment(toolCall: z.infer<typeof ToolCallSchema>, taskId: string, resume?: 'approve' | 'reject') {
    console.log(`task: ${taskId} start`);
    toolExecutionCount = 0;
    const config = createConfig(taskId);
    const result = await graph.invoke({ toolCall }, config);
    console.log(result);
    // TODO 9:
    // 使用 getState(config)
    // 输出 values、next、tasks
    // 观察 tasks 中的 interrupts
    const beforeSnapshot = await graph.getState(config);
    console.log('beforeSnapshot', {
        values: beforeSnapshot.values,
        next: beforeSnapshot.next,
        tasks: beforeSnapshot.tasks
    })

    // TODO 10:
    // 使用 new Command({ resume: 'Zeq群' })
    // 恢复同一个 Thread
    // 输出最终结果、executionCounts

    if (resume) {
        const res = await graph.invoke(new Command({
            resume,
        }),
            config);
        console.log('Recovery Result:', res);
        // TODO 11:
        // 再次 getState(config)
        // 确认 next 和 tasks 为空

        const afterSnapshot = await graph.getState(config);

        console.log('afterSnapshot', {
            next: afterSnapshot.next,
            tasks: afterSnapshot.tasks
        })
    }

    console.log('Final Tool Execution Count:', toolExecutionCount);
    console.log(`task: ${taskId} end`);


}

// await experiment(readToolCall, 'task-1');

// await experiment(writeToolCall, 'task-2', 'approve');

// await experiment(writeToolCall, 'task-3', 'reject');

// await experiment(unknownToolCall, 'task-4');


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
