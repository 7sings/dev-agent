
import { subagentGraph } from './langgraph-subagent';

type ReviewTask = {
    id: string;
    task: string;
    code: string;
};

type ReviewResult =
    | {
        id: string;
        status: 'success';
        answer: string;
        iterations: number;
        messageCount: number;
    }
    | {
        id: string;
        status: 'failed';
        error: string;
    };

const tasks: ReviewTask[] = [
    {
        id: 'review-a',
        task: 'Count TODO comments.',
        code: `
// TODO: add validation
const a = 1;
// TODO: add tests
`,
    },
    {
        id: 'review-b',
        task: 'Count TODO comments.',
        code: `
const b = 2;
// TODO: improve naming
`,
    },
    {
        id: 'review-c',
        task: '   ',
        code: '// TODO: test'
    }
];

async function reviewOne(
    input: ReviewTask
): Promise<ReviewResult> {
    if (!input.task.trim()) {
        throw new Error('Task cannot be empty');
    }
    const { task, code, id } = input;
    // TODO 1:
    // 调用 subagentGraph.invoke
    // 输入只包括 task、code
    // recursionLimit: 10
    //
    // 校验 answer 非空
    //
    // 返回：
    // {
    //   id,
    //   status: 'success',
    //   answer,
    //   iterations,
    //   messageCount,
    // }
    //
    // 不返回完整 messages
    const result = await subagentGraph.invoke({
        task,
        code,
    }, {
        recursionLimit: 10
    });
    if (!result.answer) {
        throw new Error('Empty answer got!');
    }

    const { answer, iterations, messages } = result;

    return {
        id,
        status: 'success',
        answer,
        iterations,
        messageCount: messages.length

    }
}

async function reviewAll(
    inputs: ReviewTask[]
): Promise<ReviewResult[]> {
    // TODO 2:
    // 使用 Promise.allSettled
    // 并行执行 reviewOne
    //
    // TODO 3:
    // 按照原始 inputs 顺序组装结果
    // fulfilled → 保留 ReviewResult
    // rejected  → { id, status: 'failed', error }
    //
    // 注意：
    // 单个任务失败不能导致其他结果丢失
    const results = await Promise.allSettled(inputs.map(reviewOne));

    return inputs.map((item, index) => {
        const settled = results[index];
        if (!settled) {
            throw new Error('Missing settled result');
        }
        if (settled.status === 'fulfilled') {
            return settled.value;
        } else {
            return {
                id: item.id,
                status: 'failed',
                error: settled.reason instanceof Error
                    ? settled.reason.message
                    : String(settled.reason),
            }
        }
    })
}

const results = await reviewAll(tasks);

console.dir(results, { depth: null });
