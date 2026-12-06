
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

type TestCase = {
    name: string;
    run: () => void;
};

type TaskStatus =
    | 'not_found'
    | 'waiting_for_human'
    | 'executed'
    | 'rejected'
    | 'failed'
    | 'pending';

type TestResult = {
    pid: number;
    mode: string;
    taskId: string;
    status: TaskStatus;

    values?: {
        toolCall: {
            id: string;
            name: string;
            args: Record<string, unknown>;
        };
        permission?: string;
        decision?: string;
        status: string;
        result?: string;
        logs: string[];
    };

    next?: string[];

    interrupts: {
        id: string;
        value: unknown;
    }[];

    checkpointId?: string;

    executionCounts: {
        checkPermission: number;
        humanApproval: number;
        executeTool: number;
        rejectTool: number;
    };

    toolExecutionCount: number;
};

const tests: TestCase[] = [];

const temporaryDirectory = mkdtempSync(
    join(tmpdir(), 'dev-agent-hitl-')
);

const databasePath = join(
    temporaryDirectory,
    'hitl.sqlite'
);

const scriptPath = resolve(
    'src/playground/langgraph-hitl-persistence.ts'
);

const tsxPath = resolve(
    'node_modules/tsx/dist/cli.mjs'
);

let taskSequence = 0;

function createTaskId() {
    return `hitl-test-${++taskSequence}`;
}

function runCLI(
    args: string[],
    dbPath = databasePath
) {
    const result = spawnSync(
        process.execPath,
        [tsxPath, scriptPath, ...args],
        {
            encoding: 'utf8',
            timeout: 15_000,
            maxBuffer: 1024 * 1024,
            env: {
                ...process.env,
                HITL_DB_PATH: dbPath,
            },
        }
    );

    if (result.error) {
        throw result.error;
    }

    return result;
}

function expectSuccess(
    args: string[],
    dbPath = databasePath
): TestResult {
    const result = runCLI(args, dbPath);

    assert.equal(
        result.status,
        0,
        `CLI failed:\n${result.stdout}\n${result.stderr}`
    );

    const line = result.stdout
        .split(/\r?\n/)
        .find(line => line.startsWith('TEST_RESULT:'));

    assert.ok(
        line,
        `Missing TEST_RESULT:\n${result.stdout}\n${result.stderr}`
    );

    return JSON.parse(
        line.slice('TEST_RESULT:'.length)
    ) as TestResult;
}

function expectFailure(
    args: string[],
    message: RegExp,
    dbPath = databasePath
) {
    const result = runCLI(args, dbPath);

    assert.equal(result.signal, null);
    assert.notEqual(result.status, null);
    assert.notEqual(result.status, 0);

    assert.match(
        `${result.stdout}\n${result.stderr}`,
        message
    );
}

function start(taskId: string) {
    return expectSuccess(['start', taskId]);
}

function status(taskId: string) {
    return expectSuccess(['status', taskId]);
}

function approve(taskId: string) {
    return expectSuccess([
        'resume',
        taskId,
        'approve',
    ]);
}

function reject(taskId: string) {
    return expectSuccess([
        'resume',
        taskId,
        'reject',
    ]);
}

const zeroCounts = {
    checkPermission: 0,
    humanApproval: 0,
    executeTool: 0,
    rejectTool: 0,
};

// ==============================
// 基础持久化能力
// ==============================

tests.push({
    name: '首次启动正确持久化待审批任务',
    run() {
        const taskId = createTaskId();
        const result = start(taskId);

        assert.equal(
            result.status,
            'waiting_for_human'
        );

        assert.equal(result.values?.status, 'pending');
        assert.equal(result.values?.permission, 'review');
        assert.equal(result.values?.decision, undefined);

        assert.equal(result.interrupts.length, 1);
        assert.ok(result.interrupts[0]?.id);
        assert.ok(result.checkpointId);

        assert.equal(result.toolExecutionCount, 0);

        assert.deepEqual(result.executionCounts, {
            checkPermission: 1,
            humanApproval: 1,
            executeTool: 0,
            rejectTool: 0,
        });
    },
});

tests.push({
    name: '不同进程能够读取同一个待审批任务',
    run() {
        const taskId = createTaskId();

        const initial = start(taskId);
        const queried = status(taskId);

        assert.notEqual(initial.pid, queried.pid);

        assert.equal(
            queried.status,
            'waiting_for_human'
        );

        assert.deepEqual(
            queried.values,
            initial.values
        );

        assert.deepEqual(
            queried.interrupts,
            initial.interrupts
        );

        assert.equal(
            queried.checkpointId,
            initial.checkpointId
        );
    },
});

tests.push({
    name: 'status 查询不会执行任何节点',
    run() {
        const taskId = createTaskId();

        start(taskId);

        const queried = status(taskId);

        assert.deepEqual(
            queried.executionCounts,
            zeroCounts
        );

        assert.equal(queried.toolExecutionCount, 0);
    },
});

tests.push({
    name: '跨进程 approve 后正确执行工具',
    run() {
        const taskId = createTaskId();

        const initial = start(taskId);
        const final = approve(taskId);

        assert.notEqual(initial.pid, final.pid);

        assert.equal(final.status, 'executed');
        assert.equal(final.values?.decision, 'approve');

        assert.equal(
            final.values?.result,
            'Executed: write_file'
        );

        assert.equal(final.toolExecutionCount, 1);
    },
});

tests.push({
    name: 'approve 恢复只重放审批节点',
    run() {
        const taskId = createTaskId();

        start(taskId);

        const final = approve(taskId);

        assert.deepEqual(final.executionCounts, {
            checkPermission: 0,
            humanApproval: 1,
            executeTool: 1,
            rejectTool: 0,
        });
    },
});

tests.push({
    name: '跨进程恢复后日志完整且没有重复提交',
    run() {
        const taskId = createTaskId();

        start(taskId);

        const final = approve(taskId);

        assert.deepEqual(final.values?.logs, [
            'Permission: review',
            'Decision: approve',
            'Tool executed',
        ]);
    },
});

tests.push({
    name: '跨进程 reject 后不执行工具',
    run() {
        const taskId = createTaskId();

        const initial = start(taskId);
        const final = reject(taskId);

        assert.notEqual(initial.pid, final.pid);

        assert.equal(final.status, 'rejected');
        assert.equal(final.values?.decision, 'reject');
        assert.equal(final.toolExecutionCount, 0);

        assert.deepEqual(final.executionCounts, {
            checkPermission: 0,
            humanApproval: 1,
            executeTool: 0,
            rejectTool: 1,
        });
    },
});

tests.push({
    name: '任务完成后不存在待处理 Interrupt',
    run() {
        const taskId = createTaskId();

        start(taskId);

        const final = approve(taskId);

        assert.deepEqual(final.interrupts, []);
        assert.deepEqual(final.next, []);

        const queried = status(taskId);

        assert.equal(queried.status, 'executed');

        assert.deepEqual(
            queried.executionCounts,
            zeroCounts
        );
    },
});

// ==============================
// 生命周期与非法操作
// ==============================

tests.push({
    name: '拒绝重复创建待审批任务',
    run() {
        const taskId = createTaskId();

        start(taskId);

        expectFailure(
            ['start', taskId],
            /Task already exists/
        );
    },
});

tests.push({
    name: '拒绝重复创建已完成任务',
    run() {
        const taskId = createTaskId();

        start(taskId);
        approve(taskId);

        expectFailure(
            ['start', taskId],
            /Task already exists/
        );
    },
});

tests.push({
    name: '拒绝重复审批已执行任务',
    run() {
        const taskId = createTaskId();

        start(taskId);
        approve(taskId);

        expectFailure(
            ['resume', taskId, 'approve'],
            /Invalid status/
        );
    },
});

tests.push({
    name: '拒绝重新审批已拒绝任务',
    run() {
        const taskId = createTaskId();

        start(taskId);
        reject(taskId);

        expectFailure(
            ['resume', taskId, 'approve'],
            /Invalid status/
        );
    },
});

tests.push({
    name: '拒绝恢复不存在的任务',
    run() {
        expectFailure(
            ['resume', createTaskId(), 'approve'],
            /Invalid status/
        );
    },
});

tests.push({
    name: '查询不存在的任务返回 not_found',
    run() {
        const result = status(createTaskId());

        assert.equal(result.status, 'not_found');

        assert.deepEqual(
            result.executionCounts,
            zeroCounts
        );

        assert.equal(result.toolExecutionCount, 0);
    },
});

tests.push({
    name: '非法审批不会改变原有 Checkpoint',
    run() {
        const taskId = createTaskId();

        const initial = start(taskId);

        expectFailure(
            ['resume', taskId, 'invalid'],
            /ZodError/
        );

        const queried = status(taskId);

        assert.equal(
            queried.status,
            'waiting_for_human'
        );

        assert.deepEqual(
            queried.values,
            initial.values
        );

        assert.deepEqual(
            queried.interrupts,
            initial.interrupts
        );

        assert.equal(
            queried.checkpointId,
            initial.checkpointId
        );
    },
});

tests.push({
    name: '非法审批之后仍然可以合法批准',
    run() {
        const taskId = createTaskId();

        start(taskId);

        expectFailure(
            ['resume', taskId, 'invalid'],
            /ZodError/
        );

        const final = approve(taskId);

        assert.equal(final.status, 'executed');
        assert.equal(final.toolExecutionCount, 1);
    },
});

tests.push({
    name: '拒绝缺少审批决定的 resume',
    run() {
        const taskId = createTaskId();

        start(taskId);

        expectFailure(
            ['resume', taskId],
            /ZodError/
        );

        assert.equal(
            status(taskId).status,
            'waiting_for_human'
        );
    },
});

// ==============================
// 任务与数据库隔离
// ==============================

tests.push({
    name: '多个待审批任务可以独立恢复',
    run() {
        const taskA = createTaskId();
        const taskB = createTaskId();

        start(taskA);
        start(taskB);

        approve(taskA);

        assert.equal(
            status(taskB).status,
            'waiting_for_human'
        );

        reject(taskB);

        assert.equal(status(taskA).status, 'executed');
        assert.equal(status(taskB).status, 'rejected');
    },
});

tests.push({
    name: '不同任务拥有独立的 Interrupt ID',
    run() {
        const taskA = createTaskId();
        const taskB = createTaskId();

        const first = start(taskA);
        const second = start(taskB);

        const firstId = first.interrupts[0]?.id;
        const secondId = second.interrupts[0]?.id;

        assert.ok(firstId);
        assert.ok(secondId);

        assert.notEqual(firstId, secondId);
    },
});

tests.push({
    name: '不同 SQLite 数据库中的相同 taskId 相互隔离',
    run() {
        const taskId = createTaskId();

        const otherDatabase = join(
            temporaryDirectory,
            'other-hitl.sqlite'
        );

        start(taskId);

        const missing = expectSuccess(
            ['status', taskId],
            otherDatabase
        );

        assert.equal(missing.status, 'not_found');

        expectSuccess(
            ['start', taskId],
            otherDatabase
        );

        approve(taskId);

        const other = expectSuccess(
            ['status', taskId],
            otherDatabase
        );

        assert.equal(
            other.status,
            'waiting_for_human'
        );
    },
});

// ==============================
// CLI 输入边界
// ==============================

tests.push({
    name: '拒绝非法 mode',
    run() {
        expectFailure(
            ['invalid', createTaskId()],
            /ZodError/
        );
    },
});

tests.push({
    name: '拒绝缺少 taskId',
    run() {
        expectFailure(
            ['start'],
            /ZodError/
        );
    },
});

tests.push({
    name: '拒绝空字符串 taskId',
    run() {
        expectFailure(
            ['start', ''],
            /ZodError/
        );
    },
});

tests.push({
    name: '拒绝纯空白 taskId',
    run() {
        expectFailure(
            ['start', '   '],
            /ZodError/
        );
    },
});

// ==============================
// Test Runner
// ==============================

let passed = 0;
let failed = 0;

const startedAt = performance.now();

console.log('\n🧪 Persistent HITL Tests\n');

try {
    for (const test of tests) {
        try {
            test.run();

            passed++;
            console.log(`✅ ${test.name}`);
        } catch (error) {
            failed++;
            console.error(`❌ ${test.name}`);
            console.error(error);
        }
    }
} finally {
    rmSync(temporaryDirectory, {
        recursive: true,
        force: true,
    });
}

console.log('\n========== Test Summary ==========');
console.log(`Total:  ${tests.length}`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(
    `Time:   ${(performance.now() - startedAt).toFixed(2)}ms`
);
console.log('==================================');

if (failed > 0) {
    process.exitCode = 1;
}
