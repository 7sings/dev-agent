
const MAX_TIMER_DELAY = 2147483647;



export const isPositiveInteger = (num: number): boolean => {
    return Number.isSafeInteger(num) && num > 0;
}

export const isValidDelay = (delay: number): boolean => {
    return isPositiveInteger(delay) && delay <= MAX_TIMER_DELAY;
}

export const isNonNegativeInteger = (num: number): boolean => {
    return Number.isSafeInteger(num) && num >= 0;
}
export type AsyncTask<T> = (
    signal: AbortSignal
) => Promise<T>;

export interface TimeoutOptions {
    /** 单次任务最大等待时间，单位毫秒 */
    timeoutMs: number;

    /** 外部任务取消信号 */
    signal?: AbortSignal;
}

export class TimeoutError extends Error {
    // TODO:
    // 1. 接收 timeoutMs 参数
    // 2. 调用父类构造函数
    // 3. 设置错误名称为 TimeoutError
    // 4. 保存 timeoutMs 属性
    constructor(
        public readonly timeoutMs: number
    ) {
        super(`Task timed out after ${timeoutMs}ms`);

        this.name = 'TimeoutError';
    }
}

export interface RetryOptions {
    /** 最大重试次数，不包含首次执行 */
    maxRetries: number;

    /** 第一次重试前的等待时间 */
    initialDelayMs: number;

    /** 单次退避等待上限 */
    maxDelayMs: number;

    /** 外部取消信号 */
    signal?: AbortSignal;

    /** 判断异常是否允许重试 */
    shouldRetry: (error: unknown) => boolean;
}




export async function withTimeout<T>(
    task: AsyncTask<T>,
    options: TimeoutOptions
): Promise<T> {
    const { timeoutMs, signal: externalSignal } = options;

    // TODO 1:
    // 校验 timeoutMs
    // 必须为正整数，且不超过 2147483647
    // 非法参数抛出 RangeError
    if (!isValidDelay(timeoutMs)) {
        throw RangeError(`Invalid timeoutMs: ${timeoutMs}`);
    }

    // TODO 2:
    // 检查外部 signal 是否已经 aborted
    // 已取消则直接抛出 signal.reason
    // 不启动 task
    externalSignal?.throwIfAborted();


    // TODO 3:
    // 创建内部 AbortController
    // 获取内部 AbortSignal
    const internalController = new AbortController();
    const internalSignal = internalController.signal;


    // TODO 4:
    // 创建外部取消事件处理函数
    // 将外部取消原因传播给内部 Controller
    const onExternalAbort = () => {
        internalController.abort(externalSignal?.reason);
    }


    // TODO 5:
    // 创建 abortPromise
    // 监听内部 Signal 的 abort 事件
    // 取消时 reject 内部 Signal 的 reason
    // 保留监听器引用，方便后续清理
    let onInternalAbort: (() => void) | undefined;
    const abortPromise = new Promise<never>((_, reject) => {
        onInternalAbort = () => {
            reject(internalSignal.reason);
        }
        internalSignal.addEventListener('abort', onInternalAbort);
    })


    // TODO 6:
    // 注册外部取消事件监听器
    // 创建超时定时器
    // 超时后使用 TimeoutError 取消内部 Controller
    externalSignal?.addEventListener('abort', onExternalAbort);

    const timer = setTimeout(() => {
        internalController.abort(new TimeoutError(timeoutMs));
    }, timeoutMs);




    try {
        // TODO 7:
        // 启动 task，传入内部 Signal
        // 处理 task 可能同步抛出异常的情况
        // 通过 Promise.race 竞争任务与取消结果
        // 注意 return await 的使用
        const taskPromise = Promise.resolve().then(() => {
            internalSignal.throwIfAborted();
            return task(internalSignal);
        });
        return await Promise.race([abortPromise, taskPromise]);

    } finally {
        // TODO 8:
        // 清理超时定时器
        clearTimeout(timer);
        // 移除外部 Signal 的监听器
        if (onInternalAbort) {
            internalSignal.removeEventListener('abort', onInternalAbort);
        }
        // 移除内部 Signal 的监听器
        externalSignal?.removeEventListener('abort', onExternalAbort);
    }
}


export function abortableSleep(
    ms: number,
    signal?: AbortSignal
): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        let timer: NodeJS.Timeout;
        // TODO 1:
        // 检查 signal 是否已经 aborted
        // 如果已取消，拒绝 Promise 并直接返回
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }


        // TODO 2:
        // 创建 cleanup 函数
        // 清理 timer 和 abort listener
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
        }


        // TODO 3:
        // 创建 onAbort 函数
        // 调用 cleanup
        // 使用 signal.reason 拒绝 Promise
        const onAbort = () => {
            cleanup();
            reject(signal?.reason);
        }


        // TODO 4:
        // 创建定时器
        // 定时器正常触发时：
        //   调用 cleanup
        //   resolve()
        timer = setTimeout(() => {
            cleanup();
            resolve();
        }, ms)


        // TODO 5:
        // 注册 abort 事件监听器
        // 注意 signal 是可选的
        signal?.addEventListener('abort', onAbort);

    });
}


export async function retry<T>(
    task: () => Promise<T>,
    options: RetryOptions
): Promise<T> {
    const {
        maxRetries,
        initialDelayMs,
        maxDelayMs,
        signal,
        shouldRetry,
    } = options;

    // TODO 1:
    // 参数校验
    //
    // maxRetries：非负安全整数
    // initialDelayMs：正整数
    // maxDelayMs：正整数
    // 两个 delay 均不能超过 2147483647
    // initialDelayMs <= maxDelayMs
    //
    // 非法参数抛出 RangeError
    if (!isValidDelay(initialDelayMs) || !isValidDelay(maxDelayMs) || !isNonNegativeInteger(maxRetries) || initialDelayMs > maxDelayMs) {
        throw new RangeError('Invalid retry options');
    }


    // TODO 2:
    // 建立重试循环
    // 注意 maxRetries 不包含首次执行

    for (let attempt = 0; ; attempt++) {

        // TODO 3:
        // 每次执行前检查 signal
        signal?.throwIfAborted();

        try {
            // TODO 4:
            // 执行 task
            // 成功后再次检查 signal
            // 返回任务结果
            const result = await task();
            signal?.throwIfAborted();
            return result;
        } catch (error) {

            // TODO 5:
            // 优先检查 signal
            signal?.throwIfAborted();


            // TODO 6:
            // 判断重试次数是否耗尽
            // 判断 shouldRetry(error)
            // 不允许继续时，抛出原始 error
            if (attempt >= maxRetries || !shouldRetry(error)) {
                throw error;
            }




            // TODO 7:
            // 计算本次退避时间
            // 使用带上限的指数退避
            const delay = Math.min(
                maxDelayMs,
                initialDelayMs * 2 ** attempt
            );

            // TODO 8:
            // 使用 abortableSleep 等待
            // 传入外部 signal
            await abortableSleep(delay, signal);

        }
    }
}
