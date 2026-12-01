import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawn } from 'child_process';
import { runRipgrep, OutputLimitError } from '../../src/utils/ripgrep';

vi.mock('child_process', () => ({ spawn: vi.fn() }));

class MockChild extends EventEmitter {
    stdout = new PassThrough();
    stderr = new PassThrough();
    kill = vi.fn(() => true);
    close(code: number | null = 0, signal: NodeJS.Signals | null = null) {
        this.stdout.end();
        this.stderr.end();
        this.emit('close', code, signal);
    }
}

describe('runRipgrep', () => {
    let child: MockChild;
    beforeEach(() => {
        vi.resetAllMocks();
        child = new MockChild();
        vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
    });

    it('passes literal arguments and signal without a shell, collects both streams', async () => {
        const controller = new AbortController();
        const args = ['--', '--help', '/src'];
        const task = runRipgrep(args, { signal: controller.signal });
        expect(spawn).toHaveBeenCalledExactlyOnceWith('rg', args, {
            signal: controller.signal, shell: false,
        });
        child.stdout.write('hello');
        child.stdout.write('\n');
        child.stderr.write('warning');
        child.close();
        await expect(task).resolves.toEqual({
            stdout: 'hello\n', stderr: 'warning', exitCode: 0,
        });
    });

    it('treats exit 1 as no matches', async () => {
        const task = runRipgrep([]);
        child.close(1);
        await expect(task).resolves.toEqual({ stdout: '', stderr: '', exitCode: 1 });
    });

    it('rejects other exit codes with stderr', async () => {
        const task = runRipgrep([]);
        child.stderr.write('bad path');
        child.close(2);
        await expect(task).rejects.toThrow('ripgrep failed: bad path');
    });

    it('rejects signal termination', async () => {
        const task = runRipgrep([]);
        child.close(null, 'SIGTERM');
        await expect(task).rejects.toThrow('ripgrep terminated by SIGTERM');
    });

    it('preserves spawn error even if close follows', async () => {
        const error = new Error('ENOENT');
        const task = runRipgrep([]);
        child.emit('error', error);
        child.close(0);
        await expect(task).rejects.toBe(error);
    });

    it('preserves synchronous spawn failure', async () => {
        const error = new Error('spawn failed');
        vi.mocked(spawn).mockImplementationOnce(() => { throw error; });
        await expect(runRipgrep([])).rejects.toBe(error);
    });

    it.each(['stdout', 'stderr'] as const)('kills once on %s overflow and ignores late events', async (stream) => {
        const task = runRipgrep([], { maxStdoutBytes: 3, maxStderrBytes: 3 });
        child[stream].write('1234');
        // Subsequent data must not even be measured by the collectors.
        const byteLength = vi.spyOn(Buffer, 'byteLength');
        try {
            child.stdout.emit('data', 'late stdout');
            child.stderr.emit('data', 'late stderr');
            expect(byteLength).not.toHaveBeenCalled();
        } finally {
            byteLength.mockRestore();
        }
        child.emit('error', new Error('late error'));
        child.close(null, 'SIGTERM');
        expect(child.kill).toHaveBeenCalledTimes(1);
        await expect(task).rejects.toBeInstanceOf(OutputLimitError);
        await expect(task).rejects.toMatchObject({ stream, maxBytes: 3 });
    });

    it('allows exact independent UTF-8 budgets across split chunks', async () => {
        const task = runRipgrep([], { maxStdoutBytes: 7, maxStderrBytes: 3 });
        const bytes = Buffer.from('你好\n');
        child.stdout.write(bytes.subarray(0, 2));
        child.stdout.write(bytes.subarray(2));
        child.stderr.write('你');
        child.close();
        await expect(task).resolves.toEqual({ stdout: '你好\n', stderr: '你', exitCode: 0 });
        expect(child.kill).not.toHaveBeenCalled();
    });

    it('counts accumulated bytes, not string length', async () => {
        const task = runRipgrep([], { maxStdoutBytes: 5 });
        child.stdout.write('你');
        child.stdout.write('好');
        child.close();
        await expect(task).rejects.toMatchObject({ stream: 'stdout', maxBytes: 5 });
        expect(child.kill).toHaveBeenCalledTimes(1);
    });

    it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
        'rejects invalid budgets before spawning: %s', async (value) => {
            await expect(runRipgrep([], { maxStdoutBytes: value })).rejects.toThrow('Invalid maxStdoutBytes');
            await expect(runRipgrep([], { maxStderrBytes: value })).rejects.toThrow('Invalid maxStderrBytes');
            expect(spawn).not.toHaveBeenCalled();
        }
    );

    it('does not spawn on pre-abort and preserves arbitrary reason', async () => {
        const controller = new AbortController();
        const reason = { code: 'CANCELLED' };
        controller.abort(reason);
        await expect(runRipgrep([], { signal: controller.signal })).rejects.toBe(reason);
        expect(spawn).not.toHaveBeenCalled();
    });

    it.each(['error', 'close'] as const)('preserves cancellation reason on %s', async (event) => {
        const controller = new AbortController();
        const reason = new Error('cancelled');
        const task = runRipgrep([], { signal: controller.signal });
        controller.abort(reason);
        if (event === 'error') child.emit('error', new Error('AbortError'));
        child.close(null, 'SIGTERM');
        await expect(task).rejects.toBe(reason);
    });
});
