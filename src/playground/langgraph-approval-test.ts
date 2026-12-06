
import assert from 'node:assert/strict';
import { Command } from '@langchain/langgraph';

import {
    graph,
    executeTool,
    type State,
    getToolExecutionCount,
    resetToolExecutionCount,
} from './langgraph-approval';

type TestCase = {
    name: string;
    run: () => void | Promise<void>;
};

const tests: TestCase[] = [];

let taskSequence = 0;

function createConfig() {
    return {
        configurable: {
            thread_id: `approval-test-${++taskSequence}`,
        },
    };
}

type Config = ReturnType<typeof createConfig>;

const readToolCall = {
    id: 'call-1',
    name: 'read_file',
    args: {
        path: 'src/index.ts',
    },
};

const writeToolCall = {
    id: 'call-2',
    name: 'write_file',
    args: {
        path: 'src/index.ts',
        content: '// updated',
    },
};

const unknownToolCall = {
    id: 'call-3',
    name: 'unknown_tool',
    args: {},
};

async function startWrite(config: Config) {
    return graph.invoke(
        { toolCall: writeToolCall },
        config
    );
}

async function resume(
    config: Config,
    decision: unknown
) {
    return graph.invoke(
        new Command({ resume: decision }),
        config
    );
}

tests.push({
    name: '只读工具无需审批直接执行',
    async run() {
        const config = createConfig();

        const result = await graph.invoke(
            { toolCall: readToolCall },
            config
        );

        assert.equal(result.permission, 'allow');
        assert.equal(result.decision, undefined);
        assert.equal(result.status, 'executed');
        assert.equal(getToolExecutionCount(), 1);
    },
});

tests.push({
    name: '只读工具执行后不存在 Interrupt',
    async run() {
        const config = createConfig();

        await graph.invoke(
            { toolCall: readToolCall },
            config
        );

        const snapshot = await graph.getState(config);

        assert.deepEqual(snapshot.next, []);
        assert.deepEqual(snapshot.tasks, []);
    },
});

tests.push({
    name: '写入工具必须进入人工审批',
    async run() {
        const config = createConfig();

        const result = await startWrite(config);

        assert.equal(result.permission, 'review');
        assert.equal(result.status, 'pending');
        assert.equal(result.decision, undefined);
    },
});

tests.push({
    name: '审批前不产生工具副作用',
    async run() {
        const config = createConfig();

        await startWrite(config);

        assert.equal(getToolExecutionCount(), 0);

        const snapshot = await graph.getState(config);

        assert.equal(snapshot.values.result, undefined);
        assert.deepEqual(snapshot.values.logs, [
            'Permission: review',
        ]);
    },
});

tests.push({
    name: '审批请求包含正确的工具调用信息',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const snapshot = await graph.getState(config);

        const interrupts = snapshot.tasks.flatMap(
            task => task.interrupts
        );

        assert.equal(interrupts.length, 1);
        assert.ok(interrupts[0]?.id);

        assert.deepEqual(interrupts[0]?.value, {
            type: 'tool_approval',
            toolCall: writeToolCall,
        });
    },
});

tests.push({
    name: 'approve 后成功执行工具',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, 'approve');

        assert.equal(result.decision, 'approve');
        assert.equal(result.status, 'executed');
        assert.equal(result.result, 'Executed: write_file');
        assert.equal(getToolExecutionCount(), 1);
    },
});

tests.push({
    name: 'approve 后日志完整且没有重复提交',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, 'approve');

        assert.deepEqual(result.logs, [
            'Permission: review',
            'Decision: approve',
            'Tool executed',
        ]);
    },
});

tests.push({
    name: 'approve 后任务正确结束',
    async run() {
        const config = createConfig();

        await startWrite(config);
        await resume(config, 'approve');

        const snapshot = await graph.getState(config);

        assert.deepEqual(snapshot.next, []);
        assert.deepEqual(snapshot.tasks, []);
        assert.equal(snapshot.values.status, 'executed');
    },
});

tests.push({
    name: 'reject 后正常结束而不是抛出异常',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, 'reject');

        assert.equal(result.decision, 'reject');
        assert.equal(result.status, 'rejected');
        assert.equal(result.result, 'Rejected: write_file');
        assert.equal(getToolExecutionCount(), 0);
    },
});

tests.push({
    name: 'reject 后日志完整且任务已结束',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, 'reject');

        assert.deepEqual(result.logs, [
            'Permission: review',
            'Decision: reject',
            'Tool rejected',
        ]);

        const snapshot = await graph.getState(config);

        assert.deepEqual(snapshot.next, []);
        assert.deepEqual(snapshot.tasks, []);
    },
});

tests.push({
    name: '未知工具默认拒绝且不发起审批',
    async run() {
        const config = createConfig();

        const result = await graph.invoke(
            { toolCall: unknownToolCall },
            config
        );

        assert.equal(result.permission, 'deny');
        assert.equal(result.status, 'rejected');
        assert.equal(result.decision, undefined);
        assert.equal(getToolExecutionCount(), 0);

        const snapshot = await graph.getState(config);

        assert.deepEqual(snapshot.next, []);
        assert.deepEqual(snapshot.tasks, []);
    },
});

tests.push({
    name: '非法审批字符串不会执行工具',
    async run() {
        const config = createConfig();

        await startWrite(config);

        await assert.rejects(
            () => resume(config, 'invalid')
        );

        assert.equal(getToolExecutionCount(), 0);
    },
});

tests.push({
    name: '布尔值 true 不等于 approve',
    async run() {
        const config = createConfig();

        await startWrite(config);

        await assert.rejects(
            () => resume(config, true)
        );

        assert.equal(getToolExecutionCount(), 0);
    },
});

tests.push({
    name: '非法审批对象不会执行工具',
    async run() {
        const config = createConfig();

        await startWrite(config);

        await assert.rejects(
            () => resume(config, {
                type: 'approve',
            })
        );

        assert.equal(getToolExecutionCount(), 0);
    },
});

tests.push({
    name: '非法审批不会提交 executed 状态',
    async run() {
        const config = createConfig();

        await startWrite(config);

        await assert.rejects(
            () => resume(config, 'invalid')
        );

        const snapshot = await graph.getState(config);

        assert.equal(snapshot.values.status, 'pending');
        assert.equal(snapshot.values.decision, undefined);
        assert.equal(snapshot.values.result, undefined);
        assert.equal(getToolExecutionCount(), 0);
    },
});

tests.push({
    name: '不同 Thread 的审批请求相互隔离',
    async run() {
        const configA = createConfig();
        const configB = createConfig();

        await startWrite(configA);
        await startWrite(configB);

        await resume(configA, 'approve');

        const snapshotB = await graph.getState(configB);

        assert.equal(snapshotB.values.status, 'pending');
        assert.equal(snapshotB.values.decision, undefined);

        assert.ok(
            snapshotB.tasks.some(
                task => task.interrupts.length > 0
            )
        );

        await resume(configB, 'reject');

        const finalA = await graph.getState(configA);
        const finalB = await graph.getState(configB);

        assert.equal(finalA.values.status, 'executed');
        assert.equal(finalB.values.status, 'rejected');

        assert.equal(getToolExecutionCount(), 1);
    },
});

tests.push({
    name: '不同 Thread 拥有独立的 Interrupt ID',
    async run() {
        const configA = createConfig();
        const configB = createConfig();

        await startWrite(configA);
        await startWrite(configB);

        const snapshotA = await graph.getState(configA);
        const snapshotB = await graph.getState(configB);

        const interruptA = snapshotA.tasks.flatMap(
            task => task.interrupts
        )[0];

        const interruptB = snapshotB.tasks.flatMap(
            task => task.interrupts
        )[0];

        assert.ok(interruptA?.id);
        assert.ok(interruptB?.id);

        assert.notEqual(
            interruptA.id,
            interruptB.id
        );
    },
});

tests.push({
    name: '重复查询审批状态不会执行工具',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const before = await graph.getState(config);

        await graph.getState(config);
        await graph.getState(config);

        const after = await graph.getState(config);

        assert.equal(getToolExecutionCount(), 0);
        assert.deepEqual(before.values, after.values);
        assert.deepEqual(before.config, after.config);
    },
});

// Permission enforcement truth table (migrated from the original demo).
const permissions = ['allow', 'review', 'deny', undefined] as const;
const decisions = ['approve', 'reject', undefined] as const;
const expected = [
    [true, true, true],
    [true, false, false],
    [false, false, false],
    [false, false, false],
] as const;

for (const [i, permission] of permissions.entries()) {
    for (const [j, decision] of decisions.entries()) {
        const allowed = expected[i]?.[j];
        assert.notEqual(allowed, undefined);
        tests.push({
            name: `permission=${permission}, decision=${decision}`,
            run() {
                const state: State = {
                    toolCall: writeToolCall,
                    permission,
                    decision,
                    status: 'pending',
                    result: undefined,
                    logs: [],
                };
                if (allowed) {
                    assert.equal(executeTool(state).status, 'executed');
                    assert.equal(getToolExecutionCount(), 1);
                } else {
                    assert.throws(
                        () => executeTool(state),
                        /No permission to execute tool/
                    );
                    assert.equal(getToolExecutionCount(), 0);
                }
            },
        });
    }
}

// ==============================
// Test Runner
// ==============================

let passed = 0;
let failed = 0;

const startedAt = performance.now();

console.log('\n🧪 Human Approval Tests\n');

for (const test of tests) {
    resetToolExecutionCount();

    const originalLog = console.log;

    try {
        console.log = () => { };

        await test.run();

        console.log = originalLog;

        passed++;
        console.log(`✅ ${test.name}`);
    } catch (error) {
        console.log = originalLog;

        failed++;
        console.error(`❌ ${test.name}`);
        console.error(error);
    } finally {
        console.log = originalLog;
    }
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
