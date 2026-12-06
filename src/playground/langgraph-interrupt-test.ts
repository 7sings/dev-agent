
import assert from 'node:assert/strict';
import { Command } from '@langchain/langgraph';

import {
    graph,
    executionCounts,
} from './langgraph-interrupt';

type TestCase = {
    name: string;
    run: () => void | Promise<void>;
};

const tests: TestCase[] = [];

let taskSequence = 0;

function createConfig() {
    return {
        configurable: {
            thread_id: `interrupt-test-${++taskSequence}`,
        },
    };
}

function resetCounts() {
    executionCounts.prepare = 0;
    executionCounts.askHuman = 0;
    executionCounts.finalize = 0;
}

function start(config: ReturnType<typeof createConfig>) {
    return graph.invoke(
        { input: 'Introduce yourself' },
        config
    );
}

function resume(
    config: ReturnType<typeof createConfig>,
    answer: unknown
) {
    return graph.invoke(
        new Command({ resume: answer }),
        config
    );
}

tests.push({
    name: '首次执行正确进入人工输入状态',
    async run() {
        const config = createConfig();

        await start(config);

        const snapshot = await graph.getState(config);

        assert.ok(
            snapshot.tasks.some(
                task => task.interrupts.length > 0
            )
        );

        assert.deepEqual(snapshot.next, ['askHuman']);
    },
});

tests.push({
    name: 'Interrupt payload 正确',
    async run() {
        const config = createConfig();

        await start(config);

        const snapshot = await graph.getState(config);

        const interrupts = snapshot.tasks.flatMap(
            task => task.interrupts
        );

        assert.equal(interrupts.length, 1);
        assert.ok(interrupts[0]?.id);

        assert.deepEqual(interrupts[0]?.value, {
            type: 'human_input',
            question: 'What is your name?',
        });
    },
});

tests.push({
    name: '暂停时只提交已完成节点的 State',
    async run() {
        const config = createConfig();

        await start(config);

        const snapshot = await graph.getState(config);

        assert.equal(
            snapshot.values.question,
            'What is your name?'
        );

        assert.equal(snapshot.values.name, undefined);
        assert.equal(snapshot.values.result, undefined);

        assert.deepEqual(snapshot.values.logs, [
            'prepare completed',
        ]);
    },
});

tests.push({
    name: '首次暂停前的节点执行次数正确',
    async run() {
        const config = createConfig();

        await start(config);

        assert.deepEqual(executionCounts, {
            prepare: 1,
            askHuman: 1,
            finalize: 0,
        });
    },
});

tests.push({
    name: '人工输入后正确生成最终结果',
    async run() {
        const config = createConfig();

        await start(config);

        const result = await resume(config, 'Alice');

        assert.equal(result.name, 'Alice');
        assert.equal(result.result, 'Hello, Alice!');
    },
});

tests.push({
    name: '恢复时只重放中断节点',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        assert.deepEqual(executionCounts, {
            prepare: 1,
            askHuman: 2,
            finalize: 1,
        });
    },
});

tests.push({
    name: '恢复后 logs 不重复提交',
    async run() {
        const config = createConfig();

        await start(config);

        const result = await resume(config, 'Alice');

        assert.deepEqual(result.logs, [
            'prepare completed',
            'askHuman completed',
            'finalize completed',
        ]);
    },
});

tests.push({
    name: '完成后不存在待执行节点和 Interrupt',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        const snapshot = await graph.getState(config);

        assert.deepEqual(snapshot.next, []);
        assert.deepEqual(snapshot.tasks, []);
        assert.equal(
            snapshot.values.result,
            'Hello, Alice!'
        );
    },
});

tests.push({
    name: '人工输入自动移除首尾空白',
    async run() {
        const config = createConfig();

        await start(config);

        const result = await resume(
            config,
            '  Alice  '
        );

        assert.equal(result.name, 'Alice');
        assert.equal(result.result, 'Hello, Alice!');
    },
});

tests.push({
    name: '拒绝空字符串',
    async run() {
        const config = createConfig();

        await start(config);

        await assert.rejects(
            () => resume(config, '')
        );

        assert.equal(executionCounts.finalize, 0);
    },
});

tests.push({
    name: '拒绝纯空白字符串',
    async run() {
        const config = createConfig();

        await start(config);

        await assert.rejects(
            () => resume(config, '   ')
        );

        assert.equal(executionCounts.finalize, 0);
    },
});

tests.push({
    name: '拒绝非字符串输入',
    async run() {
        const config = createConfig();

        await start(config);

        await assert.rejects(
            () => resume(config, 123)
        );

        assert.equal(executionCounts.finalize, 0);
    },
});

tests.push({
    name: '非法输入不会提交最终业务结果',
    async run() {
        const config = createConfig();

        await start(config);

        await assert.rejects(
            () => resume(config, {})
        );

        const snapshot = await graph.getState(config);

        assert.equal(snapshot.values.name, undefined);
        assert.equal(snapshot.values.result, undefined);

        assert.deepEqual(snapshot.values.logs, [
            'prepare completed',
        ]);
    },
});

tests.push({
    name: '不同 Thread 的人工输入相互隔离',
    async run() {
        const configA = createConfig();
        const configB = createConfig();

        await start(configA);
        await start(configB);

        await resume(configA, 'Alice');

        const snapshotB = await graph.getState(configB);

        assert.equal(snapshotB.values.name, undefined);

        assert.ok(
            snapshotB.tasks.some(
                task => task.interrupts.length > 0
            )
        );

        await resume(configB, 'Bob');

        const finalA = await graph.getState(configA);
        const finalB = await graph.getState(configB);

        assert.equal(finalA.values.result, 'Hello, Alice!');
        assert.equal(finalB.values.result, 'Hello, Bob!');
    },
});

tests.push({
    name: '查询 State 不会重新执行任何节点',
    async run() {
        const config = createConfig();

        await start(config);

        const before = { ...executionCounts };

        await graph.getState(config);
        await graph.getState(config);

        assert.deepEqual(executionCounts, before);
    },
});

// ==============================
// Test Runner
// ==============================

let passed = 0;
let failed = 0;

const startedAt = performance.now();

console.log('\n🧪 Interrupt & Resume Tests\n');

for (const test of tests) {
    resetCounts();

    const originalLog = console.log;

    try {
        // 避免节点内部日志干扰测试报告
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
