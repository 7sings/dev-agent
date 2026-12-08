
import { performance } from 'node:perf_hooks';
import { subagentGraph } from './langgraph-subagent';

const tasks = [
    {
        id: 'a',
        task: 'Count TODO comments.',
        code: '// TODO: first',
        delayMs: 200,
    },
    {
        id: 'b',
        task: 'Count TODO comments.',
        code: '// TODO: second',
        delayMs: 200,
    },
];

type Task = (typeof tasks)[number];

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => {
        setTimeout(resolve, ms);
    });
}

async function runOne(input: Task) {
    // TODO 1:
    // 先 await sleep(input.delayMs)
    //
    // 再调用 subagentGraph.invoke()
    // recursionLimit: 10
    //
    // 返回：
    // {
    //    id: input.id,
    //    answer: result.answer,
    // }

    const { delayMs, id, task, code } = input;
    await sleep(delayMs);
    const result = await subagentGraph.invoke({
        task,
        code
    }, {
        recursionLimit: 10
    });
    return {
        id,
        answer: result.answer
    }
}

async function runSequential(inputs: Task[]) {
    // TODO 2:
    // 使用 for...of + await
    // 顺序执行每个 runOne
    // 返回所有结果
    const res = [];
    let index = 0;
    for (const input of inputs) {
        res[index++] = await runOne(input);
    }
    return res;
}

async function runConcurrent(inputs: Task[]) {
    // TODO 3:
    // 使用 Promise.all
    // 同时运行所有 runOne
    // 返回所有结果
    return Promise.all(inputs.map(runOne));
}

async function measure<T>(
    name: string,
    fn: () => Promise<T>
) {
    const start = performance.now();

    const result = await fn();

    const elapsedMs = performance.now() - start;

    console.log(name, {
        elapsedMs: elapsedMs.toFixed(2),
        result,
    });

    return elapsedMs;
}

// TODO 4:
// 分别测量串行和并发执行
//
const sequentialMs = await measure('runSequential', () => runSequential(tasks));
const concurrentMs = await measure('runConcurrent', () => runConcurrent(tasks));
//
// 打印加速比：
console.log('speed rate of sequent/concurrent run: ', sequentialMs / concurrentMs)
