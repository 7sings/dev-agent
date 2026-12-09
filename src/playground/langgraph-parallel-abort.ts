
type Task = {
    id: string;
    delayMs: number;
};

const tasks: Task[] = [
    { id: 'a', delayMs: 1000 },
    { id: 'b', delayMs: 1500 },
];

export function cancellableSleep(
    ms: number,
    signal: AbortSignal
): Promise<void> {
    // TODO 1:
    // 实现一个可以取消的 sleep
    //
    // 1. 如果 signal 已经 aborted：
    //    立即拒绝 Promise
    //
    // 2. 启动 setTimeout：
    //    到时 resolve
    //
    // 3. 监听 signal 的 abort 事件：
    //    clearTimeout
    //    reject
    //
    // 4. 无论正常结束还是取消：
    //    移除 abort 事件监听器
    //
    // 提示：
    // signal.addEventListener('abort', onAbort, {
    //     once: true
    // });
    //
    // signal.removeEventListener('abort', onAbort);
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const onAbort = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
            reject(signal.reason);
        }
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal.addEventListener('abort', onAbort, {
            once: true
        });
    })
}

async function runOne(
    task: Task,
    signal: AbortSignal
): Promise<string> {
    // TODO 2:
    // 先 await cancellableSleep(...)
    //
    // 如果完成，返回 `${task.id}: completed`
    await cancellableSleep(task.delayMs, signal);
    return `${task.id}: completed`;
}
async function runAll(
    tasks: Task[],
    signal: AbortSignal
) {
    const settled = await Promise.allSettled(
        tasks.map(task => runOne(task, signal))
    );

    return settled.map((result, index) => {
        const task = tasks[index];

        if (!task) {
            throw new Error('Missing task');
        }

        if (result.status === 'fulfilled') {
            return {
                id: task.id,
                status: 'fulfilled' as const,
                value: result.value,
            };
        }

        return {
            id: task.id,
            status: 'rejected' as const,
            reason: result.reason instanceof Error
                ? result.reason.name
                : String(result.reason),
        };
    });
}

const controller = new AbortController();

// TODO 4:
// 调用 runAll
// 启动后 200ms 调用 controller.abort()
//
// 输出每个任务最终的状态
// runAll(tasks, controller.signal).then(results => {
//     console.log(results);
// })
// setTimeout(() => {
//     controller.abort();
// }, 200)




async function testPreAborted() {
    const controller = new AbortController();
    controller.abort();

    try {
        await cancellableSleep(1000, controller.signal);
        console.log('❌ pre-aborted: unexpectedly resolved');
    } catch (error) {
        console.log(
            '✅ pre-aborted:',
            error instanceof Error ? error.name : String(error)
        );
    }
}

async function testNormalCompletion() {
    const controller = new AbortController();

    await cancellableSleep(20, controller.signal);

    console.log('✅ normal completion');

    // 完成之后再取消，不应影响已完成的 Promise
    controller.abort();

    console.log('✅ abort after completion');
}

// await testPreAborted();
// await testNormalCompletion();
