import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getEventListeners } from 'node:events';
import { abortableSleep, withTimeout, retry, TimeoutError, isValidDelay, isPositiveInteger, isNonNegativeInteger } from '../../src/utils/reliability.js';

const policy = { maxRetries: 2, initialDelayMs: 20, maxDelayMs: 50, shouldRetry: () => true };
const listeners = (signal: AbortSignal) => getEventListeners(signal, 'abort').length;
const pending = <T>() => new Promise<T>(() => {});

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('reliability validators', () => {
    it('accepts the exact timer and retry boundaries', () => {
        expect(isValidDelay(2147483647)).toBe(true);
        expect(isValidDelay(2147483648)).toBe(false);
        expect(isPositiveInteger(0)).toBe(false);
        expect(isNonNegativeInteger(0)).toBe(true);
        expect(isNonNegativeInteger(Number.MAX_SAFE_INTEGER)).toBe(true);
    });
    it.each([0, -1, 1.5, NaN, Infinity, 2147483648])('rejects invalid timeout %s before starting work', async timeoutMs => {
        const task = vi.fn(async () => 1);
        await expect(withTimeout(task, { timeoutMs })).rejects.toBeInstanceOf(RangeError);
        expect(task).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('abortableSleep', () => {
    it('waits for the requested delay and cleans up', async () => {
        const c = new AbortController();
        const done = vi.fn();
        const p = abortableSleep(20, c.signal).then(done);
        expect(listeners(c.signal)).toBe(1);
        await vi.advanceTimersByTimeAsync(19);
        expect(done).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await p;
        expect(done).toHaveBeenCalledOnce();
        expect(listeners(c.signal)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('rejects with the exact reason when cancelled during sleep', async () => {
        const c = new AbortController();
        const reason = { cancelled: true };
        const p = abortableSleep(100, c.signal);
        const check = expect(p).rejects.toBe(reason);
        c.abort(reason);
        await check;
        expect(listeners(c.signal)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('does not schedule work when already cancelled', async () => {
        const c = new AbortController();
        c.abort('stop');
        await expect(abortableSleep(100, c.signal)).rejects.toBe('stop');
        expect(vi.getTimerCount()).toBe(0);
        expect(listeners(c.signal)).toBe(0);
    });
    it('works without a signal', async () => {
        const p = abortableSleep(5);
        await vi.advanceTimersByTimeAsync(5);
        await expect(p).resolves.toBeUndefined();
    });
});

describe('withTimeout', () => {
    it('returns success and clears both listeners and timer', async () => {
        const c = new AbortController();
        let inner!: AbortSignal;
        await expect(withTimeout(async s => { inner = s; return 42; }, { timeoutMs: 10, signal: c.signal })).resolves.toBe(42);
        expect(inner).not.toBe(c.signal);
        expect(listeners(inner)).toBe(0);
        expect(listeners(c.signal)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
        c.abort('late');
        await vi.advanceTimersByTimeAsync(20);
        expect(inner.aborted).toBe(false);
    });
    it.each([true, false])('preserves a task failure (synchronous=%s)', async sync => {
        const c = new AbortController();
        const error = new Error('failure');
        let inner!: AbortSignal;
        await expect(withTimeout(s => {
            inner = s;
            if (sync) throw error;
            return Promise.reject(error);
        }, { timeoutMs: 20, signal: c.signal })).rejects.toBe(error);
        expect(listeners(inner)).toBe(0);
        expect(listeners(c.signal)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('times out even if the task ignores its signal', async () => {
        const c = new AbortController();
        let inner!: AbortSignal;
        const p = withTimeout(s => { inner = s; return pending(); }, { timeoutMs: 20, signal: c.signal });
        const check = expect(p).rejects.toMatchObject({ name: 'TimeoutError', timeoutMs: 20 });
        await vi.advanceTimersByTimeAsync(20);
        await check;
        expect(inner.reason).toBeInstanceOf(TimeoutError);
        expect(c.signal.aborted).toBe(false);
        expect(listeners(inner)).toBe(0);
        expect(listeners(c.signal)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('propagates an external cancellation to the cooperative task', async () => {
        const c = new AbortController();
        const reason = new Error('stop');
        let inner!: AbortSignal;
        const p = withTimeout(async s => { inner = s; await abortableSleep(100, s); }, { timeoutMs: 200, signal: c.signal });
        const check = expect(p).rejects.toBe(reason);
        await Promise.resolve();
        c.abort(reason);
        await check;
        expect(inner.reason).toBe(reason);
        expect(listeners(inner)).toBe(0);
        expect(listeners(c.signal)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it.each([true, false])('does not start a cancelled task (pre-cancel=%s)', async pre => {
        const c = new AbortController();
        const task = vi.fn(async () => 1);
        const reason = new Error('stop');
        if (pre) c.abort(reason);
        const p = withTimeout(task, { timeoutMs: 20, signal: c.signal });
        const check = expect(p).rejects.toBe(reason);
        if (!pre) c.abort(reason);
        await check;
        expect(task).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
        expect(listeners(c.signal)).toBe(0);
    });
    it('observes a late rejection after timeout without changing the result', async () => {
        const error = new Error('late');
        let reject!: (e: Error) => void;
        const p = withTimeout(() => new Promise((_, r) => { reject = r; }), { timeoutMs: 10 });
        const check = expect(p).rejects.toBeInstanceOf(TimeoutError);
        await vi.advanceTimersByTimeAsync(10);
        await check;
        reject(error);
        await Promise.resolve();
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('retry', () => {
    it('returns first success without timers or policy calls', async () => {
        const task = vi.fn(async () => 1);
        const shouldRetry = vi.fn(() => true);
        await expect(retry(task, { ...policy, shouldRetry })).resolves.toBe(1);
        expect(task).toHaveBeenCalledOnce();
        expect(shouldRetry).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });
    it('uses exact exponential delays and caps subsequent delays', async () => {
        vi.setSystemTime(0);
        const times: number[] = [];
        const task = vi.fn(async () => {
            times.push(Date.now());
            if (times.length < 5) throw new Error('transient');
            return 'ok';
        });
        const p = retry(task, { ...policy, maxRetries: 4 });
        await vi.advanceTimersByTimeAsync(19);
        expect(times).toEqual([0]);
        await vi.advanceTimersByTimeAsync(1);
        expect(times).toEqual([0, 20]);
        await vi.advanceTimersByTimeAsync(40);
        expect(times).toEqual([0, 20, 60]);
        await vi.advanceTimersByTimeAsync(100);
        await expect(p).resolves.toBe('ok');
        expect(times).toEqual([0, 20, 60, 110, 160]);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('preserves the last error on exhaustion', async () => {
        const errors = [new Error('1'), new Error('2'), new Error('3')];
        let i = 0;
        const task = vi.fn(async () => { throw errors[i++]; });
        const p = retry(task, policy);
        const check = expect(p).rejects.toBe(errors[2]);
        await vi.advanceTimersByTimeAsync(60);
        await check;
        expect(task).toHaveBeenCalledTimes(3);
    });
    it.each([0, 2])('stops for zero retries or a non-retryable failure (%s)', async maxRetries => {
        const error = new Error('permanent');
        const task = vi.fn(async () => { throw error; });
        await expect(retry(task, { ...policy, maxRetries, shouldRetry: () => false })).rejects.toBe(error);
        expect(task).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it('cancels backoff immediately and removes listeners', async () => {
        const c = new AbortController();
        const task = vi.fn(async () => { throw new Error('transient'); });
        const p = retry(task, { ...policy, signal: c.signal });
        const check = expect(p).rejects.toBe('stop');
        await vi.advanceTimersByTimeAsync(0);
        expect(listeners(c.signal)).toBe(1);
        c.abort('stop');
        await check;
        expect(task).toHaveBeenCalledOnce();
        expect(listeners(c.signal)).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
    it.each([true, false])('cancellation wins over a task result or error (%s)', async success => {
        const c = new AbortController();
        const shouldRetry = vi.fn(() => true);
        const task = vi.fn(async () => {
            c.abort('stop');
            if (success) return 1;
            throw new Error('failed');
        });
        await expect(retry(task, { ...policy, signal: c.signal, shouldRetry })).rejects.toBe('stop');
        expect(task).toHaveBeenCalledOnce();
        expect(shouldRetry).not.toHaveBeenCalled();
    });
    it('does not start a pre-cancelled task', async () => {
        const c = new AbortController();
        c.abort('stop');
        const task = vi.fn(async () => 1);
        await expect(retry(task, { ...policy, signal: c.signal })).rejects.toBe('stop');
        expect(task).not.toHaveBeenCalled();
    });
    it.each([{ maxRetries: -1 }, { maxRetries: 1.5 }, { maxRetries: Infinity }, { initialDelayMs: 0 }, { maxDelayMs: 2147483648 }, { initialDelayMs: 60 }])('rejects invalid retry options %j', async patch => {
        const task = vi.fn(async () => 1);
        await expect(retry(task, { ...policy, ...patch })).rejects.toBeInstanceOf(RangeError);
        expect(task).not.toHaveBeenCalled();
    });
});
