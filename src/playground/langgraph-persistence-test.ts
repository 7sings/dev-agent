
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

type TestResult = {
    pid: number;
    mode: 'start' | 'resume';
    taskId: string;
    values: {
        input?: string;
        plan?: string;
        toolResult?: string;
        result?: string;
        logs?: string[];
    };
    next: string[];
    executionCounts: {
        prepare: number;
        execute: number;
        finalize: number;
    };
};

type ProcessResult = {
    status: number | null;
    stdout: string;
    stderr: string;
    result?: TestResult;
};

let passed = 0;
let failed = 0;

const startedAt = performance.now();

const tempDir = await mkdtemp(
    join(tmpdir(), 'dev-agent-persistence-')
);

const databasePath = join(
    tempDir,
    'checkpoints.sqlite'
);

const scriptPath = resolve(
    'src/playground/langgraph-persistence.ts'
);

const tsxPath = resolve(
    'node_modules/tsx/dist/cli.mjs'
);

function runProcess(
    mode: string,
    taskId?: string,
    dbPath = databasePath
): ProcessResult {
    const args = [
        tsxPath,
        scriptPath,
        mode,
    ];

    if (taskId !== undefined) {
        args.push(taskId);
    }

    const child = spawnSync(
        process.execPath,
        args,
        {
            encoding: 'utf8',
            timeout: 15000,
            maxBuffer: 1024 * 1024,
            env: {
                ...process.env,
                CHECKPOINT_DB_PATH: dbPath,
            },
        }
    );

    if (child.error) {
        throw child.error;
    }

    const stdout = child.stdout ?? '';
    const stderr = child.stderr ?? '';

    const resultLine = stdout
        .split(/\r?\n/)
        .find(line =>
            line.startsWith('TEST_RESULT:')
        );

    const result = resultLine
        ? JSON.parse(
            resultLine.slice('TEST_RESULT:'.length)
        ) as TestResult
        : undefined;

    return {
        status: child.status,
        stdout,
        stderr,
        result,
    };
}

function expectSuccess(
    processResult: ProcessResult
): TestResult {
    assert.equal(
        processResult.status,
        0,
        processResult.stderr
    );

    assert.ok(
        processResult.result,
        [
            'Missing TEST_RESULT output',
            `stdout:\n${processResult.stdout}`,
            `stderr:\n${processResult.stderr}`,
        ].join('\n')
    );

    return processResult.result;
}

function expectFailure(
    processResult: ProcessResult,
    message: RegExp
) {
    assert.notEqual(processResult.status, 0);

    assert.match(
        processResult.stdout
        + processResult.stderr,
        message
    );
}

async function test(
    name: string,
    fn: () => void | Promise<void>
) {
    try {
        await fn();
        passed++;
        console.log(`✅ ${name}`);
    } catch (error) {
        failed++;
        console.error(`❌ ${name}`);
        console.error(error);
    }
}

console.log('\n🧪 Persistence Tests\n');

try {
    // Case 1
    await test('首次启动正确保存失败现场', () => {
        const result = expectSuccess(
            runProcess('start', 'initial')
        );

        assert.deepEqual(result.next, ['execute']);

        assert.equal(
            result.values.plan,
            'Plan for: Review code'
        );

        assert.equal(
            result.values.toolResult,
            undefined
        );

        assert.equal(
            result.values.result,
            undefined
        );

        assert.deepEqual(
            result.executionCounts,
            {
                prepare: 1,
                execute: 1,
                finalize: 0,
            }
        );

        assert.deepEqual(result.values.logs, [
            'prepare completed',
        ]);
    });

    // Case 2
    await test('不同进程能够恢复同一个任务', () => {
        const first = expectSuccess(
            runProcess('start', 'cross-process')
        );

        const second = expectSuccess(
            runProcess('resume', 'cross-process')
        );

        assert.notEqual(first.pid, second.pid);

        assert.equal(
            second.values.plan,
            first.values.plan
        );

        assert.equal(
            second.values.result,
            'Final: Executed: Plan for: Review code'
        );

        assert.deepEqual(
            second.executionCounts,
            {
                prepare: 0,
                execute: 1,
                finalize: 1,
            }
        );

        assert.deepEqual(second.next, []);
    });

    // Case 3
    await test('跨进程恢复后完整保留 logs', () => {
        expectSuccess(
            runProcess('start', 'logs')
        );

        const result = expectSuccess(
            runProcess('resume', 'logs')
        );

        assert.deepEqual(result.values.logs, [
            'prepare completed',
            'execute completed',
            'finalize completed',
        ]);
    });

    // Case 4
    await test('拒绝重复启动未完成任务', () => {
        expectSuccess(
            runProcess('start', 'duplicate-pending')
        );

        expectFailure(
            runProcess('start', 'duplicate-pending'),
            /Task already exists/
        );
    });

    // Case 5
    await test('拒绝重复启动已完成任务', () => {
        expectSuccess(
            runProcess('start', 'duplicate-completed')
        );

        expectSuccess(
            runProcess('resume', 'duplicate-completed')
        );

        expectFailure(
            runProcess('start', 'duplicate-completed'),
            /Task already exists/
        );
    });

    // Case 6
    await test('拒绝恢复不存在的任务', () => {
        expectFailure(
            runProcess('resume', 'not-found'),
            /Task not found/
        );
    });

    // Case 7
    await test('拒绝恢复已经完成的任务', () => {
        expectSuccess(
            runProcess('start', 'completed')
        );

        expectSuccess(
            runProcess('resume', 'completed')
        );

        expectFailure(
            runProcess('resume', 'completed'),
            /No pending nodes/
        );
    });

    // Case 8
    await test('不同任务之间不存在历史污染', () => {
        expectSuccess(
            runProcess('start', 'isolation-A')
        );

        expectSuccess(
            runProcess('resume', 'isolation-A')
        );

        const b = expectSuccess(
            runProcess('start', 'isolation-B')
        );

        assert.equal(
            b.values.toolResult,
            undefined
        );

        assert.equal(
            b.values.result,
            undefined
        );

        assert.deepEqual(b.values.logs, [
            'prepare completed',
        ]);
    });

    // Case 9
    await test('多个未完成任务可以独立恢复', () => {
        expectSuccess(
            runProcess('start', 'independent-A')
        );

        expectSuccess(
            runProcess('start', 'independent-B')
        );

        const a = expectSuccess(
            runProcess('resume', 'independent-A')
        );

        const b = expectSuccess(
            runProcess('resume', 'independent-B')
        );

        assert.deepEqual(a.next, []);
        assert.deepEqual(b.next, []);

        assert.deepEqual(
            a.values.logs,
            b.values.logs
        );

        assert.equal(a.executionCounts.prepare, 0);
        assert.equal(b.executionCounts.prepare, 0);

        assert.equal(a.taskId, 'independent-A');
        assert.equal(b.taskId, 'independent-B');
    });

    // Case 10
    await test('相同 taskId 在不同数据库中互相隔离', () => {
        const otherDatabase = join(
            tempDir,
            'another.sqlite'
        );

        expectSuccess(
            runProcess('start', 'same-id')
        );

        expectFailure(
            runProcess(
                'resume',
                'same-id',
                otherDatabase
            ),
            /Task not found/
        );

        const other = expectSuccess(
            runProcess(
                'start',
                'same-id',
                otherDatabase
            )
        );

        assert.deepEqual(other.values.logs, [
            'prepare completed',
        ]);

        assert.equal(
            other.values.result,
            undefined
        );
    });

    // Case 11
    await test('缺少 taskId 时拒绝执行', () => {
        const result = runProcess('start');

        assert.notEqual(result.status, 0);
    });

    // Case 12
    await test('非法 mode 时拒绝执行', () => {
        const result = runProcess(
            'invalid-mode',
            'invalid'
        );

        assert.notEqual(result.status, 0);
    });

    // Case 13
    await test('空 taskId 时拒绝执行', () => {
        const result = runProcess('start', '');

        assert.notEqual(result.status, 0);
    });

    // Case 14
    await test('纯空格 taskId 时拒绝执行', () => {
        const result = runProcess('start', '   ');

        assert.notEqual(result.status, 0);
    });

} finally {
    await rm(tempDir, {
        recursive: true,
        force: true,
    });
}

console.log('\n========== Test Summary ==========');
console.log(`Total:  ${passed + failed}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(
    `Time:   ${(performance.now() - startedAt).toFixed(2)}ms`
);
console.log('==================================');

if (failed > 0) {
    process.exitCode = 1;
}
