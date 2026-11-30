
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { abortableSleep, isNonNegativeInteger, isPositiveInteger, isValidDelay, retry, TimeoutError, withTimeout, type RetryOptions } from '../utils/reliability';

const start = Date.now();

function log(message: string): void {
    console.log(`[${Date.now() - start}ms] ${message}`);
}

async function slowTask(): Promise<string> {
    log('底层任务开始');

    await new Promise<void>(resolve => {
        setTimeout(resolve, 3000);
    });

    log('底层任务执行完成');

    return 'success';
}

async function main(): Promise<void> {
    try {
        const result = await Promise.race([
            slowTask(),

            new Promise<never>((_, reject) => {
                setTimeout(() => {
                    reject(new Error('Timeout'));
                }, 1000);
            }),
        ]);

        log(`获得结果: ${result}`);
    } catch (error) {
        log(`捕获异常: ${(error as Error).message}`);
    }

    log('main 执行结束');
}

// await main();


async function abortableTask(
    signal: AbortSignal
): Promise<string> {
    log('可取消任务开始');

    await abortableSleep(3000, signal);

    log('可取消任务执行完成');

    return 'success';
}

async function abortDemo(): Promise<void> {
    const controller = new AbortController();

    setTimeout(() => {
        log('触发取消信号');

        controller.abort(new Error('Timeout'));
    }, 1000);

    try {
        const result = await abortableTask(
            controller.signal
        );

        log(`获得结果: ${result}`);
    } catch (error) {
        log(`捕获异常: ${(error as Error).message}`);
    }

    log('abortDemo 执行结束');
}

// await abortDemo();

// const controller = new AbortController();

// controller.abort(new Error('Already cancelled'));

// const promise = abortableSleep(
//     3000,
//     controller.signal
// );

// await promise;

// console.log(promise)

async function testAbortableSleep(): Promise<void> {
    let passed = 0;

    async function test(
        name: string,
        fn: () => Promise<void>
    ): Promise<void> {
        await fn();
        passed++;
        console.log(`✅ ${name}`);
    }

    // Case 1：不传 Signal
    await test('普通 sleep 正常完成', async () => {
        await abortableSleep(20);
    });

    // Case 2：带 Signal 正常完成
    await test('正常完成后清理监听器', async () => {
        const controller = new AbortController();
        const { signal } = controller;

        const promise = abortableSleep(20, signal);

        assert.equal(
            getEventListeners(signal, 'abort').length,
            1
        );

        await promise;

        assert.equal(signal.aborted, false);

        assert.equal(
            getEventListeners(signal, 'abort').length,
            0
        );
    });

    // Case 3：执行中取消
    await test('执行中取消并清理监听器', async () => {
        const controller = new AbortController();
        const { signal } = controller;
        const reason = new Error('Cancelled');

        const promise = abortableSleep(3000, signal);

        const assertion = assert.rejects(
            promise,
            error => error === reason
        );

        controller.abort(reason);

        await assertion;

        assert.equal(
            getEventListeners(signal, 'abort').length,
            0
        );
    });

    // Case 4：预取消
    await test('预取消直接拒绝', async () => {
        const controller = new AbortController();
        const reason = new Error('Already cancelled');

        controller.abort(reason);

        await assert.rejects(
            abortableSleep(3000, controller.signal),
            error => error === reason
        );

        assert.equal(
            getEventListeners(
                controller.signal,
                'abort'
            ).length,
            0
        );
    });

    // Case 5：正常完成之后再取消
    await test('完成后取消不影响原结果', async () => {
        const controller = new AbortController();
        const { signal } = controller;

        const promise = abortableSleep(20, signal);

        await promise;

        assert.equal(
            getEventListeners(signal, 'abort').length,
            0
        );

        controller.abort(new Error('Too late'));

        await promise;
    });

    // Case 6：重复取消
    await test('重复取消保留首次原因', async () => {
        const controller = new AbortController();

        const firstReason = new Error('First');
        const secondReason = new Error('Second');

        const promise = abortableSleep(
            3000,
            controller.signal
        );

        const assertion = assert.rejects(
            promise,
            error => error === firstReason
        );

        controller.abort(firstReason);
        controller.abort(secondReason);

        await assertion;

        assert.equal(
            controller.signal.reason,
            firstReason
        );

        assert.equal(
            getEventListeners(
                controller.signal,
                'abort'
            ).length,
            0
        );
    });

    // Case 7：多个任务共享 Signal
    await test('多个任务响应同一个取消信号', async () => {
        const controller = new AbortController();
        const { signal } = controller;
        const reason = new Error('Cancel all');

        const promises = [
            abortableSleep(3000, signal),
            abortableSleep(3000, signal),
            abortableSleep(3000, signal),
        ];

        assert.equal(
            getEventListeners(signal, 'abort').length,
            3
        );

        const assertions = promises.map(promise =>
            assert.rejects(
                promise,
                error => error === reason
            )
        );

        controller.abort(reason);

        await Promise.all(assertions);

        assert.equal(
            getEventListeners(signal, 'abort').length,
            0
        );
    });

    // Case 8：重复使用 Signal 不积累监听器
    await test('重复执行不存在监听器累积', async () => {
        const controller = new AbortController();
        const { signal } = controller;

        for (let i = 0; i < 20; i++) {
            await abortableSleep(1, signal);

            assert.equal(
                getEventListeners(signal, 'abort').length,
                0
            );
        }
    });

    console.log(`\n测试完成：${passed}/8`);
}

await testAbortableSleep();


async function testWithTimeout(): Promise<void> {
    let passed = 0;

    async function test(
        name: string,
        fn: () => Promise<void>
    ): Promise<void> {
        await fn();
        passed++;
        console.log(`✅ ${name}`);
    }

    // ==============================
    // 一、正常完成与异常传播
    // ==============================

    // Case 1
    await test('正常返回任务结果', async () => {
        const result = await withTimeout(
            async signal => {
                await abortableSleep(10, signal);
                return 123;
            },
            { timeoutMs: 1000 }
        );

        assert.equal(result, 123);
    });

    // Case 2
    await test('异步异常原样传播', async () => {
        const reason = new Error('Async failure');

        await assert.rejects(
            withTimeout(
                async () => {
                    throw reason;
                },
                { timeoutMs: 1000 }
            ),
            error => error === reason
        );
    });

    // Case 3
    await test('同步异常原样传播', async () => {
        const reason = new Error('Sync failure');

        await assert.rejects(
            withTimeout(
                () => {
                    throw reason;
                },
                { timeoutMs: 1000 }
            ),
            error => error === reason
        );
    });

    // ==============================
    // 二、超时控制
    // ==============================

    // Case 4
    await test('协作式任务超时取消', async () => {
        let capturedSignal: AbortSignal | undefined;

        await assert.rejects(
            withTimeout(
                async signal => {
                    capturedSignal = signal;

                    await abortableSleep(1000, signal);
                },
                { timeoutMs: 20 }
            ),
            error =>
                error instanceof TimeoutError &&
                error.timeoutMs === 20
        );

        assert.equal(capturedSignal?.aborted, true);

        assert.ok(
            capturedSignal?.reason instanceof TimeoutError
        );
    });

    // Case 5
    await test('非协作式任务仍能超时', async () => {
        let finished = false;

        const underlyingTask = withTimeout(
            async () => {
                // 故意不使用 signal
                await abortableSleep(100);
                finished = true;
            },
            { timeoutMs: 10 }
        );

        await assert.rejects(
            underlyingTask,
            TimeoutError
        );

        // 包装器已经拒绝，但底层仍未完成
        assert.equal(finished, false);

        await abortableSleep(120);

        // 底层最终还是执行完成
        assert.equal(finished, true);
    });

    // Case 6
    await test('内部超时不影响外部 Signal', async () => {
        const controller = new AbortController();

        await assert.rejects(
            withTimeout(
                signal => abortableSleep(1000, signal),
                {
                    timeoutMs: 20,
                    signal: controller.signal,
                }
            ),
            TimeoutError
        );

        assert.equal(controller.signal.aborted, false);
        assert.equal(controller.signal.reason, undefined);
    });

    // ==============================
    // 三、外部取消与启动时机
    // ==============================

    // Case 7
    await test('执行中外部取消', async () => {
        const controller = new AbortController();
        const reason = new Error('User cancelled');

        let capturedSignal: AbortSignal | undefined;

        const promise = withTimeout(
            async signal => {
                capturedSignal = signal;

                await abortableSleep(1000, signal);
            },
            {
                timeoutMs: 2000,
                signal: controller.signal,
            }
        );

        const assertion = assert.rejects(
            promise,
            error => error === reason
        );

        // 让 task 先启动
        await Promise.resolve();

        controller.abort(reason);

        await assertion;

        assert.equal(capturedSignal?.aborted, true);
        assert.equal(capturedSignal?.reason, reason);
    });

    // Case 8
    await test('外部预取消不启动任务', async () => {
        const controller = new AbortController();
        const reason = new Error('Already cancelled');

        controller.abort(reason);

        let started = false;

        await assert.rejects(
            withTimeout(
                async () => {
                    started = true;
                },
                {
                    timeoutMs: 1000,
                    signal: controller.signal,
                }
            ),
            error => error === reason
        );

        assert.equal(started, false);
    });

    // Case 9
    await test('微任务启动前取消', async () => {
        const controller = new AbortController();
        const reason = new Error('Cancelled before start');

        let started = false;

        const promise = withTimeout(
            async () => {
                started = true;
            },
            {
                timeoutMs: 1000,
                signal: controller.signal,
            }
        );

        // 此时 task 对应的微任务尚未执行
        controller.abort(reason);

        await assert.rejects(
            promise,
            error => error === reason
        );

        assert.equal(started, false);
    });

    // Case 10
    await test('同步取消后同步抛错', async () => {
        const controller = new AbortController();

        const cancelReason = new Error('Cancelled');
        const taskError = new Error('Task failed');

        await assert.rejects(
            withTimeout(
                () => {
                    controller.abort(cancelReason);
                    throw taskError;
                },
                {
                    timeoutMs: 1000,
                    signal: controller.signal,
                }
            ),
            error => error === cancelReason
        );
    });

    // ==============================
    // 四、参数校验
    // ==============================

    // Case 11
    await test('非法 timeoutMs 不启动任务', async () => {
        const invalidValues = [
            0,
            -1,
            1.5,
            NaN,
            Infinity,
            2147483648,
        ];

        let started = false;

        for (const timeoutMs of invalidValues) {
            await assert.rejects(
                withTimeout(
                    async () => {
                        started = true;
                    },
                    { timeoutMs }
                ),
                RangeError
            );
        }

        assert.equal(started, false);
    });

    // ==============================
    // 五、资源清理
    // ==============================

    // Case 12
    await test('正常完成后清理监听器和超时行为', async () => {
        const controller = new AbortController();

        let capturedSignal: AbortSignal | undefined;

        await withTimeout(
            async signal => {
                capturedSignal = signal;
                return 'success';
            },
            {
                timeoutMs: 30,
                signal: controller.signal,
            }
        );

        assert.equal(
            getEventListeners(
                controller.signal,
                'abort'
            ).length,
            0
        );

        assert.ok(capturedSignal);

        assert.equal(
            getEventListeners(
                capturedSignal,
                'abort'
            ).length,
            0
        );

        // 超过原来的超时限制
        await abortableSleep(50);

        assert.equal(capturedSignal.aborted, false);

        // 外部取消也不应再传播
        controller.abort();

        assert.equal(capturedSignal.aborted, false);
    });

    // Case 13
    await test('失败后清理内外部监听器', async () => {
        const controller = new AbortController();

        let capturedSignal: AbortSignal | undefined;

        await assert.rejects(
            withTimeout(
                async signal => {
                    capturedSignal = signal;
                    throw new Error('Failed');
                },
                {
                    timeoutMs: 1000,
                    signal: controller.signal,
                }
            )
        );

        assert.ok(capturedSignal);

        assert.equal(
            getEventListeners(
                capturedSignal,
                'abort'
            ).length,
            0
        );

        assert.equal(
            getEventListeners(
                controller.signal,
                'abort'
            ).length,
            0
        );
    });

    console.log(`\nwithTimeout 测试完成：${passed}/13`);
}

await testWithTimeout();



async function testRetry(): Promise<void> {
    let passed = 0;

    const defaultOptions: RetryOptions = {
        maxRetries: 2,
        initialDelayMs: 5,
        maxDelayMs: 20,
        shouldRetry: () => true,
    };

    async function test(
        name: string,
        fn: () => Promise<void>
    ): Promise<void> {
        await fn();
        passed++;
        console.log(`✅ ${name}`);
    }

    // ==============================
    // 一、重试控制
    // ==============================

    // Case 1
    await test('首次成功，不进行重试', async () => {
        let calls = 0;

        const result = await retry(
            async () => {
                calls++;
                return 'success';
            },
            defaultOptions
        );

        assert.equal(result, 'success');
        assert.equal(calls, 1);
    });

    // Case 2
    await test('前两次失败，第三次成功', async () => {
        let calls = 0;

        const result = await retry(
            async () => {
                calls++;

                if (calls < 3) {
                    throw new Error('Temporary failure');
                }

                return 123;
            },
            defaultOptions
        );

        assert.equal(result, 123);
        assert.equal(calls, 3);
    });

    // Case 3
    await test('次数耗尽，透传最后一次异常', async () => {
        let calls = 0;

        const errors = [
            new Error('First'),
            new Error('Second'),
            new Error('Third'),
        ];

        await assert.rejects(
            retry(
                async () => {
                    throw errors[calls++];
                },
                defaultOptions
            ),
            error => error === errors[2]
        );

        assert.equal(calls, 3);
    });

    // Case 4
    await test('shouldRetry 拒绝重试', async () => {
        let calls = 0;
        const reason = new Error('Permission denied');

        await assert.rejects(
            retry(
                async () => {
                    calls++;
                    throw reason;
                },
                {
                    ...defaultOptions,
                    shouldRetry: () => false,
                }
            ),
            error => error === reason
        );

        assert.equal(calls, 1);
    });

    // Case 5
    await test('maxRetries 为 0，只执行一次', async () => {
        let calls = 0;
        let policyCalls = 0;

        const reason = new Error('Failed');

        await assert.rejects(
            retry(
                () => {
                    calls++;
                    throw reason;
                },
                {
                    ...defaultOptions,
                    maxRetries: 0,
                    shouldRetry: () => {
                        policyCalls++;
                        return true;
                    },
                }
            ),
            error => error === reason
        );

        assert.equal(calls, 1);
        assert.equal(policyCalls, 0);
    });

    // ==============================
    // 二、取消机制
    // ==============================

    // Case 6
    await test('预取消，不启动任务', async () => {
        const controller = new AbortController();
        const reason = new Error('Already cancelled');

        controller.abort(reason);

        let calls = 0;

        await assert.rejects(
            retry(
                async () => {
                    calls++;
                },
                {
                    ...defaultOptions,
                    signal: controller.signal,
                }
            ),
            error => error === reason
        );

        assert.equal(calls, 0);
    });

    // Case 7
    await test('执行中取消，不进入重试策略', async () => {
        const controller = new AbortController();
        const reason = new Error('Cancelled');

        let calls = 0;
        let policyCalls = 0;

        const promise = retry(
            async () => {
                calls++;

                controller.abort(reason);

                throw new Error('Task failed');
            },
            {
                ...defaultOptions,
                signal: controller.signal,
                shouldRetry: () => {
                    policyCalls++;
                    return true;
                },
            }
        );

        await assert.rejects(
            promise,
            error => error === reason
        );

        assert.equal(calls, 1);
        assert.equal(policyCalls, 0);
    });

    // Case 8
    await test('取消后底层成功，不返回成功结果', async () => {
        const controller = new AbortController();
        const reason = new Error('Cancelled');

        await assert.rejects(
            retry(
                async () => {
                    controller.abort(reason);

                    return 'success';
                },
                {
                    ...defaultOptions,
                    signal: controller.signal,
                }
            ),
            error => error === reason
        );
    });

    // Case 9
    await test('退避期间取消，不启动下一次任务', async () => {
        const controller = new AbortController();
        const { signal } = controller;

        const reason = new Error('Cancelled during backoff');

        let calls = 0;
        let notifyBackoff!: () => void;

        const backoffStarted = new Promise<void>(resolve => {
            notifyBackoff = resolve;
        });

        const promise = retry(
            async () => {
                calls++;
                throw new Error('Temporary failure');
            },
            {
                ...defaultOptions,
                initialDelayMs: 1000,
                maxDelayMs: 1000,
                signal,
                shouldRetry: () => {
                    notifyBackoff();
                    return true;
                },
            }
        );

        const assertion = assert.rejects(
            promise,
            error => error === reason
        );

        await backoffStarted;

        // 此时 abortableSleep 已建立监听器
        assert.equal(
            getEventListeners(signal, 'abort').length,
            1
        );

        controller.abort(reason);

        await assertion;

        assert.equal(calls, 1);

        assert.equal(
            getEventListeners(signal, 'abort').length,
            0
        );
    });

    // ==============================
    // 三、组合能力
    // ==============================

    // Case 10
    await test('超时后重试，使用新的内部 Signal', async () => {
        const controller = new AbortController();

        const signals: AbortSignal[] = [];

        const result = await retry(
            () => withTimeout(
                async signal => {
                    signals.push(signal);

                    if (signals.length === 1) {
                        await abortableSleep(1000, signal);
                    }

                    return 'success';
                },
                {
                    timeoutMs: 20,
                    signal: controller.signal,
                }
            ),
            {
                ...defaultOptions,
                signal: controller.signal,
                shouldRetry: error =>
                    error instanceof TimeoutError,
            }
        );

        assert.equal(result, 'success');
        assert.equal(signals.length, 2);

        assert.notEqual(signals[0], signals[1]);

        assert.equal(signals[0]?.aborted, true);
        assert.equal(signals[1]?.aborted, false);

        assert.equal(controller.signal.aborted, false);
    });

    // Case 11
    await test('指数退避与等待上限', async () => {
        const timestamps: number[] = [];

        await retry(
            async () => {
                timestamps.push(performance.now());

                if (timestamps.length < 5) {
                    throw new Error('Temporary failure');
                }
            },
            {
                ...defaultOptions,
                maxRetries: 4,
                initialDelayMs: 20,
                maxDelayMs: 50,
            }
        );

        const delays = timestamps.slice(1).map(
            (time, index) => time - timestamps[index]!
        );

        const expected = [20, 40, 50, 50];

        assert.equal(delays.length, expected.length);

        delays.forEach((delay, index) => {
            // 真实定时器允许少量时间误差
            assert.ok(delay >= expected[index]! - 3);
        });

        console.log(
            '   实际退避间隔:',
            delays.map(ms => Math.round(ms)),
            'ms'
        );
    });

    // ==============================
    // 四、参数校验
    // ==============================

    // Case 12
    await test('非法参数不启动任务', async () => {
        const invalidOptions: Partial<RetryOptions>[] = [
            { maxRetries: -1 },
            { maxRetries: 1.5 },
            { maxRetries: Infinity },
            { maxRetries: NaN },
            { maxRetries: Number.MAX_SAFE_INTEGER + 1 },
            { initialDelayMs: 0 },
            { initialDelayMs: -1 },
            { initialDelayMs: 1.5 },
            { maxDelayMs: 0 },
            { maxDelayMs: Infinity },
            { maxDelayMs: 2147483648 },
            { initialDelayMs: 30, maxDelayMs: 20 },
        ];

        let calls = 0;

        for (const options of invalidOptions) {
            await assert.rejects(
                retry(
                    async () => {
                        calls++;
                    },
                    {
                        ...defaultOptions,
                        ...options,
                    }
                ),
                RangeError
            );
        }

        assert.equal(calls, 0);
    });

    // Case 13
    await test('参数校验合法边界', async () => {
        assert.equal(isPositiveInteger(0), false);
        assert.equal(isPositiveInteger(1), true);

        assert.equal(isNonNegativeInteger(0), true);
        assert.equal(isNonNegativeInteger(-1), false);

        assert.equal(isValidDelay(0), false);
        assert.equal(isValidDelay(1), true);
        assert.equal(isValidDelay(2147483647), true);
        assert.equal(isValidDelay(2147483648), false);

        // 最大延时配置合法，但首次成功，不实际等待
        const result = await retry(
            async () => 'success',
            {
                ...defaultOptions,
                maxRetries: 0,
                initialDelayMs: 2147483647,
                maxDelayMs: 2147483647,
            }
        );

        assert.equal(result, 'success');
    });

    console.log(`\nRetry 测试完成：${passed}/13`);
}

await testRetry();
