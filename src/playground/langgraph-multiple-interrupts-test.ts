
import assert from 'node:assert/strict';
import { Command } from '@langchain/langgraph';

import {
    graph,
    executionCounts,
} from './langgraph-multiple-interrupts';

type TestCase = {
    name: string;
    run: () => void | Promise<void>;
};

const tests: TestCase[] = [];

let taskSequence = 0;

function createConfig() {
    return {
        configurable: {
            thread_id: `multiple-interrupt-test-${++taskSequence}`,
        },
    };
}

type Config = ReturnType<typeof createConfig>;

function resetCounts() {
    executionCounts.nodeEntry = 0;
    executionCounts.beforeName = 0;
    executionCounts.afterName = 0;
    executionCounts.beforeAge = 0;
    executionCounts.afterAge = 0;
    executionCounts.completed = 0;
}

function start(config: Config) {
    return graph.invoke(
        { input: 'Collect information' },
        config
    );
}

function resume(config: Config, value: unknown) {
    return graph.invoke(
        new Command({ resume: value }),
        config
    );
}

async function getInterrupts(config: Config) {
    const snapshot = await graph.getState(config);

    return snapshot.tasks.flatMap(
        task => task.interrupts
    );
}

// ==============================
// 中断顺序与节点重放
// ==============================

tests.push({
    name: '首次执行只请求姓名',
    async run() {
        const config = createConfig();

        await start(config);

        const interrupts = await getInterrupts(config);

        assert.equal(interrupts.length, 1);

        assert.deepEqual(interrupts[0]?.value, {
            type: 'name',
            question: 'What is your name?',
        });
    },
});

tests.push({
    name: '首次中断时执行次数正确',
    async run() {
        const config = createConfig();

        await start(config);

        assert.deepEqual(executionCounts, {
            nodeEntry: 1,
            beforeName: 1,
            afterName: 0,
            beforeAge: 0,
            afterAge: 0,
            completed: 0,
        });
    },
});

tests.push({
    name: '第一次恢复后进入年龄审批',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        const interrupts = await getInterrupts(config);

        assert.equal(interrupts.length, 1);

        assert.deepEqual(interrupts[0]?.value, {
            type: 'age',
            question: 'How old are you?',
        });
    },
});

tests.push({
    name: '第一次恢复后的执行次数正确',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        assert.deepEqual(executionCounts, {
            nodeEntry: 2,
            beforeName: 2,
            afterName: 1,
            beforeAge: 1,
            afterAge: 0,
            completed: 0,
        });
    },
});

tests.push({
    name: '第二次恢复后正确生成完整结果',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        const result = await resume(config, 28);

        assert.equal(result.name, 'Alice');
        assert.equal(result.age, 28);
        assert.equal(
            result.result,
            'Alice is 28 years old'
        );
    },
});

tests.push({
    name: '三次 invoke 后累计执行次数正确',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');
        await resume(config, 28);

        assert.deepEqual(executionCounts, {
            nodeEntry: 3,
            beforeName: 3,
            afterName: 2,
            beforeAge: 2,
            afterAge: 1,
            completed: 1,
        });
    },
});

// ==============================
// State 提交机制
// ==============================

tests.push({
    name: '第一次中断没有提交姓名和年龄',
    async run() {
        const config = createConfig();

        await start(config);

        const snapshot = await graph.getState(config);

        assert.equal(snapshot.values.name, undefined);
        assert.equal(snapshot.values.age, undefined);
        assert.equal(snapshot.values.result, undefined);
    },
});

tests.push({
    name: '第二次中断时已获取姓名但尚未提交 State',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        const snapshot = await graph.getState(config);

        assert.equal(executionCounts.afterName, 1);

        assert.equal(snapshot.values.name, undefined);
        assert.equal(snapshot.values.age, undefined);
        assert.equal(snapshot.values.result, undefined);
    },
});

tests.push({
    name: '第二次中断仍然存在待处理 Interrupt',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        const snapshot = await graph.getState(config);

        // 不依赖 next.length 判断任务是否完成
        assert.ok(
            snapshot.tasks.some(
                task => task.interrupts.length > 0
            )
        );

        assert.equal(executionCounts.completed, 0);
    },
});

tests.push({
    name: '节点完成后一次性提交完整业务 State',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');
        await resume(config, 28);

        const snapshot = await graph.getState(config);

        assert.deepEqual(snapshot.values, {
            input: 'Collect information',
            name: 'Alice',
            age: 28,
            result: 'Alice is 28 years old',
        });

        assert.deepEqual(snapshot.next, []);
        assert.deepEqual(snapshot.tasks, []);
    },
});

// ==============================
// 输入校验
// ==============================

const invalidNames: {
    name: string;
    value: unknown;
}[] = [
        {
            name: '拒绝空姓名',
            value: '',
        },
        {
            name: '拒绝纯空白姓名',
            value: '   ',
        },
        {
            name: '拒绝数字类型姓名',
            value: 123,
        },
    ];

for (const { name, value } of invalidNames) {
    tests.push({
        name,
        async run() {
            const config = createConfig();

            await start(config);

            await assert.rejects(
                () => resume(config, value)
            );

            assert.equal(executionCounts.afterName, 0);
            assert.equal(executionCounts.beforeAge, 0);
            assert.equal(executionCounts.completed, 0);
        },
    });
}

const invalidAges: {
    name: string;
    value: unknown;
}[] = [
        {
            name: '拒绝负数年龄',
            value: -1,
        },
        {
            name: '拒绝超过最大范围的年龄',
            value: 151,
        },
        {
            name: '拒绝小数年龄',
            value: 28.5,
        },
        {
            name: '拒绝字符串类型年龄',
            value: '28',
        },
    ];

for (const { name, value } of invalidAges) {
    tests.push({
        name,
        async run() {
            const config = createConfig();

            await start(config);
            await resume(config, 'Alice');

            await assert.rejects(
                () => resume(config, value)
            );

            assert.equal(executionCounts.afterAge, 0);
            assert.equal(executionCounts.completed, 0);

            const snapshot = await graph.getState(config);

            assert.equal(
                snapshot.values.result,
                undefined
            );
        },
    });
}

tests.push({
    name: '接受年龄下界 0',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        const result = await resume(config, 0);

        assert.equal(result.age, 0);
        assert.equal(executionCounts.completed, 1);
    },
});

tests.push({
    name: '接受年龄上界 150',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        const result = await resume(config, 150);

        assert.equal(result.age, 150);
        assert.equal(executionCounts.completed, 1);
    },
});

tests.push({
    name: '姓名自动移除首尾空白',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, '  Alice  ');

        const result = await resume(config, 28);

        assert.equal(result.name, 'Alice');
    },
});

// ==============================
// Thread 隔离与状态查询
// ==============================

tests.push({
    name: '不同 Thread 的中断进度相互独立',
    async run() {
        const configA = createConfig();
        const configB = createConfig();

        await start(configA);
        await start(configB);

        await resume(configA, 'Alice');

        const interruptsA = await getInterrupts(configA);
        const interruptsB = await getInterrupts(configB);

        assert.deepEqual(interruptsA[0]?.value, {
            type: 'age',
            question: 'How old are you?',
        });

        assert.deepEqual(interruptsB[0]?.value, {
            type: 'name',
            question: 'What is your name?',
        });
    },
});

tests.push({
    name: '交错恢复不同 Thread 不会混淆恢复值',
    async run() {
        const configA = createConfig();
        const configB = createConfig();

        await start(configA);
        await start(configB);

        await resume(configA, 'Alice');
        await resume(configB, 'Bob');

        await resume(configB, 30);
        await resume(configA, 28);

        const finalA = await graph.getState(configA);
        const finalB = await graph.getState(configB);

        assert.equal(
            finalA.values.result,
            'Alice is 28 years old'
        );

        assert.equal(
            finalB.values.result,
            'Bob is 30 years old'
        );
    },
});

tests.push({
    name: '查询第二次中断状态不会触发节点重放',
    async run() {
        const config = createConfig();

        await start(config);
        await resume(config, 'Alice');

        const before = { ...executionCounts };

        await graph.getState(config);
        await getInterrupts(config);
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

console.log('\n🧪 Multiple Interrupts Tests\n');

for (const test of tests) {
    resetCounts();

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
