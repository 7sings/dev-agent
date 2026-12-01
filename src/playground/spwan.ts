import { spawn } from 'node:child_process';

interface RipgrepResult {
    stdout: string;
    stderr: string;
    exitCode: 0 | 1;
}

function runRipgrep(
    args: string[],
    signal?: AbortSignal
): Promise<RipgrepResult> {
    return new Promise((resolve, reject) => {
        // TODO 1:
        // 检查 signal 是否已经取消
        signal?.throwIfAborted();

        // TODO 2:
        // 使用 spawn 创建子进程
        // 将 signal 传入 options
        const child = spawn('rg', args, { signal, shell: false });
        let stdout = '';
        let stderr = '';
        // TODO 3:
        // 收集 stdout 和 stderr
        // 注意 UTF-8 编码问题
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            // console.log(chunk.toString());
            stdout += chunk;
        })

        child.stderr.on('data', (chunk) => {
            // console.error('stderr:', chunk.toString());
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
            if (signal?.aborted) {
                return reject(signal.reason);
            }
            if (exitSignal) {
                return reject(
                    new Error(`ripgrep terminated by ${exitSignal}`)
                );
            }
            console.log('close:', code, exitSignal);
            if (code === 0 || code === 1) {
                resolve({ stdout, stderr, exitCode: code });
            } else {
                reject(new Error(`ripgrep failed: ${stderr}`));
            }

        });
    });
}

// Case 1: 正常搜索
console.log(
    await runRipgrep(['--json', 'AbortSignal', 'src'])
);

// Case 2: 没有匹配
const keyword = 'NOT_EXIST_' + '123456';

console.log(
    await runRipgrep([keyword, 'src'])
);

// Case 3: 目录不存在
try {
    await runRipgrep(['AbortSignal', 'src/not-exist']);
} catch (error) {
    console.error(error);
}

// Case 4: 提前取消
let controller = new AbortController();

controller.abort(new Error('Task cancelled'));

try {
    await runRipgrep(
        ['AbortSignal', 'src'],
        controller.signal
    );
} catch (error) {
    console.error(error);
}

controller = new AbortController();

const reason = new Error('User cancelled');



const task = runRipgrep(
    ['AbortSignal', 'src'],
    controller.signal
);

// spawn 已经执行，立即取消
controller.abort(reason);

try {
    await task;
    console.error('FAIL: should reject');
} catch (error) {
    console.log(
        error === reason ? 'PASS' : 'FAIL',
        error
    );
}

const result = await runRipgrep([
    '-F',
    '取消',
    'src',
]);

console.log(result);

try {
    await runRipgrep(['[', 'src']);
    console.error('FAIL: should reject');
} catch (error) {
    console.log('PASS:', error);
}