import { spawn } from "child_process";
import { isPositiveInteger } from "./reliability";

export interface RipgrepResult {
    stdout: string;
    stderr: string;
    exitCode: 0 | 1;
}

export interface RipgrepOptions {
    signal?: AbortSignal;
    maxStdoutBytes?: number;
    maxStderrBytes?: number;
}

export class OutputLimitError extends Error {
    constructor(
        public readonly stream: 'stdout' | 'stderr',
        public readonly maxBytes: number
    ) {
        super(`${stream} exceeded ${maxBytes} bytes`);
        this.name = 'OutputLimitError';
    }
}

export function runRipgrep(
    args: string[],
    options: RipgrepOptions = {}
): Promise<RipgrepResult> {
    const { signal, maxStdoutBytes = 256 * 1024, maxStderrBytes = 16 * 1024, } = options;
    return new Promise((resolve, reject) => {
        // TODO 1:
        // 检查 signal 是否已经取消
        signal?.throwIfAborted();

        if (!isPositiveInteger(maxStderrBytes)) {
            throw new Error(`Invalid maxStderrBytes: ${maxStderrBytes}`);
        }

        if (!isPositiveInteger(maxStdoutBytes)) {
            throw new Error(`Invalid maxStdoutBytes: ${maxStdoutBytes}`);
        }

        // TODO 2:
        // 使用 spawn 创建子进程
        // 将 signal 传入 options
        const child = spawn('rg', args, { signal, shell: false });
        let stdout = '';
        let stderr = '';

        let stdoutBytes = 0;
        let stderrBytes = 0;

        let outputLimitExceeded = false;

        function handleOutputLimit(
            stream: 'stdout' | 'stderr',
            maxBytes: number
        ): void {
            if (outputLimitExceeded) {
                return;
            }

            outputLimitExceeded = true;

            reject(new OutputLimitError(stream, maxBytes));
            child.kill();
        }
        // TODO 3:
        // 收集 stdout 和 stderr
        // 注意 UTF-8 编码问题
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            if (outputLimitExceeded) {
                return;
            }
            // console.log(chunk.toString());
            stdoutBytes += Buffer.byteLength(chunk, 'utf8');

            if (stdoutBytes > maxStdoutBytes) {
                handleOutputLimit('stdout', maxStdoutBytes);
                return;
            }

            stdout += chunk;
        })

        child.stderr.on('data', (chunk) => {
            if (outputLimitExceeded) {
                return;
            }
            // console.error('stderr:', chunk.toString());
            stderrBytes += Buffer.byteLength(chunk, 'utf8');

            if (stderrBytes > maxStderrBytes) {
                handleOutputLimit('stderr', maxStderrBytes);
                return;
            }
            stderr += chunk;
        });

        // TODO 4:
        // 监听 error 事件
        child.on('error', (error) => {
            if (signal?.aborted) {
                reject(signal.reason);
            } else {
                reject(error);
            }
        });
        // TODO 5:
        // 监听 close 事件
        // 区分 exit code 0、1、其他情况
        // 注意取消和 signal 终止的情况
        child.on('close', (code, exitSignal) => {
            if (outputLimitExceeded) {
                return;
            }
            if (signal?.aborted) {
                return reject(signal.reason);
            }
            if (exitSignal) {
                return reject(
                    new Error(`ripgrep terminated by ${exitSignal}`)
                );
            }
            if (code === 0 || code === 1) {
                resolve({ stdout, stderr, exitCode: code });
            } else {
                reject(new Error(`ripgrep failed: ${stderr}`));
            }

        });
    });
}