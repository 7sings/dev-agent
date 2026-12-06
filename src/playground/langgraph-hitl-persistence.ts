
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

import { SqliteSaver } from
    '@langchain/langgraph-checkpoint-sqlite';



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

const executionCounts = {
    checkPermission: 0,
    humanApproval: 0,
    executeTool: 0,
    rejectTool: 0,
};

function checkPermission(state: State): Partial<State> {
    // TODO 1:
    // read_file  -> allow
    // write_file -> review
    // 其他工具   -> deny
    //
    // 返回 permission
    // logs: [`Permission: ${permission}`]
    executionCounts.checkPermission++;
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
    executionCounts.humanApproval++;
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
        toolCalls: state.toolCall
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
    executionCounts.executeTool++;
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
    executionCounts.rejectTool++;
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



type TaskStatus =
    | 'not_found'
    | 'waiting_for_human'
    | 'executed'
    | 'rejected'
    | 'failed'
    | 'pending';

async function hasCheckpoint(taskId: string): Promise<boolean> {
    const config = createConfig(taskId);

    // TODO 1:
    // 使用 graph.getStateHistory(config)
    // 通过 for await 判断是否存在历史记录
    // 找到第一条记录即可返回 true
    // 否则返回 false
    const historyList = graph.getStateHistory(config);
    for await (const history of historyList) {
        if (!!history.values) {
            return true;
        }
    }
    return false;
}


async function getTaskStatus(
    taskId: string
): Promise<TaskStatus> {
    if (!(await hasCheckpoint(taskId))) {
        return 'not_found';
    }

    const snapshot = await graph.getState(
        createConfig(taskId)
    );

    const { tasks, next, values } = snapshot;

    const hasInterrupt = tasks.some(
        task => (task.interrupts?.length ?? 0) > 0
    );

    if (hasInterrupt) {
        return 'waiting_for_human';
    }

    const hasError = tasks.some(
        task => task.error != null
    );

    if (hasError) {
        return 'failed';
    }

    if (tasks.length === 0 && next.length === 0) {
        if (
            values.status === 'executed' ||
            values.status === 'rejected'
        ) {
            return values.status;
        }
    }

    return 'pending';
}


const databasePath =
    process.env.HITL_DB_PATH ?? './hitl-checkpoints.sqlite';

const checkpointer =
    SqliteSaver.fromConnString(databasePath);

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


const ModeSchema = z.enum([
    'start',
    'status',
    'resume',
]);

async function main() {
    const mode = ModeSchema.parse(process.argv[2]);

    const taskId = z.string()
        .trim()
        .min(1)
        .parse(process.argv[3]);

    const config = createConfig(taskId);

    console.log('PID:', process.pid);
    console.log('Mode:', mode);
    console.log('Task ID:', taskId);

    const status = await getTaskStatus(taskId);
    console.log('status: ', status);

    switch (mode) {
        case 'start': {
            // TODO 7:
            // 只有 not_found 才允许创建任务
            // 否则抛出 Task already exists
            if (status !== 'not_found') {
                throw new Error('Task already exists');
            }

            // TODO 8:
            // graph.invoke({ toolCall: writeToolCall }, config)
            await graph.invoke({ toolCall: writeToolCall }, config)
            break;
        }

        case 'status': {
            // TODO 9:
            // 不调用 graph.invoke
            // 只读取任务状态和快照
            const snapshot = await graph.getState(config);
            break;
        }

        case 'resume': {
            // TODO 10:
            // 只有 waiting_for_human 才允许恢复
            // 其他状态一律抛出异常
            if (status !== 'waiting_for_human') {
                throw new Error('Invalid status');
            }

            // TODO 11:
            // 使用 DecisionSchema.parse(process.argv[4])
            // 在调用 graph.invoke 之前校验审批决定
            const result = DecisionSchema.parse(process.argv[4]);
            // TODO 12:
            // 使用 Command.resume 恢复任务
            await graph.invoke(new Command({
                resume: result,
            }), config);

            break;
        }
    }

    // TODO 13:
    // 输出最终状态
    // 如果任务存在，输出 snapshot.values
    // 展开 snapshot.tasks 中的 interrupts
    // 输出 executionCounts 和 toolExecutionCount
    const finalStatus = await getTaskStatus(taskId);

    const snapshot = finalStatus === 'not_found'
        ? undefined
        : await graph.getState(config);

    console.log('Task Status:', finalStatus);

    if (snapshot) {
        console.dir(snapshot, { depth: null });
    }

    console.log('Execution Counts:', executionCounts);
    console.log('Tool Execution Count:', toolExecutionCount);

    console.log('TEST_RESULT:' + JSON.stringify({
        pid: process.pid,
        mode,
        taskId,
        status: finalStatus,
        values: snapshot?.values,
        next: snapshot?.next,
        interrupts: snapshot?.tasks.flatMap(
            task => task.interrupts
        ) ?? [],
        checkpointId: snapshot?.config.configurable?.checkpoint_id,
        executionCounts,
        toolExecutionCount,
    }));
}

await main();
