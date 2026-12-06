
import assert from 'node:assert/strict';
import { Command } from '@langchain/langgraph';

import {
    graph,
    executeTool,
    getToolExecutionCount,
    resetToolExecutionCount,
    type State,
} from './langgraph-approval-modify';

type TestCase = {
    name: string;
    run: () => void | Promise<void>;
};

const tests: TestCase[] = [];

let taskSequence = 0;

function createConfig() {
    return {
        configurable: {
            thread_id: `modify-test-${++taskSequence}`,
        },
    };
}

type Config = ReturnType<typeof createConfig>;

function createReadCall() {
    return {
        id: 'call-1',
        name: 'read_file',
        args: {
            path: 'src/index.ts',
        },
    };
}

function createWriteCall() {
    return {
        id: 'call-2',
        name: 'write_file',
        args: {
            path: 'src/index.ts',
            content: '// updated',
        },
    };
}

function createModifiedArgs() {
    return {
        path: 'src/playground/demo.ts',
        content: '// modified by human',
    };
}

async function startWrite(config: Config) {
    return graph.invoke(
        { toolCall: createWriteCall() },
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

function createState(
    overrides: Partial<State> = {}
): State {
    return {
        toolCall: createWriteCall(),
        permission: 'review',
        decision: { type: 'approve' },
        effectiveToolCall: createWriteCall(),
        status: 'pending',
        result: undefined,
        logs: [],
        ...overrides,
    };
}

// ==============================
// 正常业务流程
// ==============================

tests.push({
    name: 'read_file 自动执行并生成 effectiveToolCall',
    async run() {
        const toolCall = createReadCall();

        const result = await graph.invoke(
            { toolCall },
            createConfig()
        );

        assert.equal(result.status, 'executed');
        assert.deepEqual(
            result.effectiveToolCall,
            toolCall
        );

        assert.equal(getToolExecutionCount(), 1);
    },
});

tests.push({
    name: 'write_file 审批前不存在 effectiveToolCall',
    async run() {
        const result = await startWrite(
            createConfig()
        );

        assert.equal(result.status, 'pending');
        assert.equal(result.effectiveToolCall, undefined);
        assert.equal(getToolExecutionCount(), 0);
    },
});

tests.push({
    name: 'approve 执行原始参数',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, {
            type: 'approve',
        });

        assert.equal(result.status, 'executed');
        assert.deepEqual(
            result.effectiveToolCall,
            createWriteCall()
        );

        assert.equal(getToolExecutionCount(), 1);
    },
});

tests.push({
    name: 'reject 不生成实际工具请求',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, {
            type: 'reject',
        });

        assert.equal(result.status, 'rejected');
        assert.equal(result.effectiveToolCall, undefined);
        assert.equal(getToolExecutionCount(), 0);
    },
});

tests.push({
    name: 'modify 正确执行修改后的参数',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, {
            type: 'modify',
            args: createModifiedArgs(),
        });

        assert.equal(result.status, 'executed');

        assert.deepEqual(
            result.effectiveToolCall?.args,
            createModifiedArgs()
        );

        assert.equal(getToolExecutionCount(), 1);
    },
});

tests.push({
    name: 'modify 后原始工具请求保持不变',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, {
            type: 'modify',
            args: createModifiedArgs(),
        });

        assert.deepEqual(
            result.toolCall,
            createWriteCall()
        );
    },
});

tests.push({
    name: 'modify 保留原始工具 ID 和名称',
    async run() {
        const config = createConfig();

        await startWrite(config);

        const result = await resume(config, {
            type: 'modify',
            args: createModifiedArgs(),
        });

        assert.equal(
            result.effectiveToolCall?.id,
            result.toolCall.id
        );

        assert.equal(
            result.effectiveToolCall?.name,
            result.toolCall.name
        );
    },
});

tests.push({
    name: 'modify 成功后任务正确结束',
    async run() {
        const config = createConfig();

        await startWrite(config);

        await resume(config, {
            type: 'modify',
            args: createModifiedArgs(),
        });

        const snapshot = await graph.getState(config);

        assert.deepEqual(snapshot.next, []);
        assert.deepEqual(snapshot.tasks, []);
        assert.equal(snapshot.values.status, 'executed');
    },
});

tests.push({
    name: '未知工具默认拒绝',
    async run() {
        const result = await graph.invoke(
            {
                toolCall: {
                    id: 'unknown-call',
                    name: 'unknown_tool',
                    args: {},
                },
            },
            createConfig()
        );

        assert.equal(result.permission, 'deny');
        assert.equal(result.status, 'rejected');
        assert.equal(getToolExecutionCount(), 0);
    },
});

// ==============================
// 非法审批和参数
// ==============================

const invalidDecisions: {
    name: string;
    value: unknown;
}[] = [
        {
            name: '拒绝旧版字符串审批协议',
            value: 'approve',
        },
        {
            name: '拒绝未知 decision type',
            value: { type: 'invalid' },
        },
        {
            name: '拒绝缺少 args 的 modify',
            value: { type: 'modify' },
        },
        {
            name: '拒绝缺少 content 的 modify',
            value: {
                type: 'modify',
                args: {
                    path: 'src/demo.ts',
                },
            },
        },
        {
            name: '拒绝空白文件路径',
            value: {
                type: 'modify',
                args: {
                    path: '   ',
                    content: 'hello',
                },
            },
        },
        {
            name: '拒绝非字符串 content',
            value: {
                type: 'modify',
                args: {
                    path: 'src/demo.ts',
                    content: 123,
                },
            },
        },
        {
            name: '拒绝额外的工具参数字段',
            value: {
                type: 'modify',
                args: {
                    path: 'src/demo.ts',
                    content: 'hello',
                    force: true,
                },
            },
        },
        {
            name: '拒绝 approve 携带额外参数',
            value: {
                type: 'approve',
                args: createModifiedArgs(),
            },
        },
        {
            name: '拒绝 modify 尝试修改工具名称',
            value: {
                type: 'modify',
                name: 'read_file',
                args: createModifiedArgs(),
            },
        },
        {
            name: '拒绝 modify 尝试修改调用 ID',
            value: {
                type: 'modify',
                id: 'another-call',
                args: createModifiedArgs(),
            },
        },
    ];

for (const { name, value } of invalidDecisions) {
    tests.push({
        name,
        async run() {
            const config = createConfig();

            await startWrite(config);

            await assert.rejects(
                () => resume(config, value)
            );

            assert.equal(getToolExecutionCount(), 0);

            const snapshot = await graph.getState(config);

            assert.equal(
                snapshot.values.status,
                'pending'
            );

            assert.equal(
                snapshot.values.result,
                undefined
            );
        },
    });
}

// ==============================
// 防御性权限检查
// ==============================

const invalidStates: {
    name: string;
    overrides: Partial<State>;
}[] = [
        {
            name: '拒绝伪造 allow 权限的 write_file',
            overrides: {
                permission: 'allow',
                decision: undefined,
            },
        },
        {
            name: '拒绝缺少审批决策的 write_file',
            overrides: {
                decision: undefined,
            },
        },
        {
            name: '拒绝已经被用户拒绝的工具',
            overrides: {
                decision: { type: 'reject' },
            },
        },
        {
            name: '拒绝缺少 effectiveToolCall',
            overrides: {
                effectiveToolCall: undefined,
            },
        },
        {
            name: '拒绝实际工具调用 ID 不一致',
            overrides: {
                effectiveToolCall: {
                    ...createWriteCall(),
                    id: 'different-call',
                },
            },
        },
        {
            name: '拒绝实际工具名称不一致',
            overrides: {
                effectiveToolCall: {
                    ...createWriteCall(),
                    name: 'read_file',
                },
            },
        },
        {
            name: '拒绝 deny 权限即使用户已经 approve',
            overrides: {
                permission: 'deny',
            },
        },
        {
            name: '拒绝缺少 permission',
            overrides: {
                permission: undefined,
            },
        },
        {
            name: '拒绝伪造权限的未知工具',
            overrides: {
                permission: 'allow',
                toolCall: {
                    id: 'unknown-call',
                    name: 'unknown_tool',
                    args: {},
                },
            },
        },
    ];

for (const { name, overrides } of invalidStates) {
    tests.push({
        name,
        run() {
            const state = createState(overrides);

            assert.throws(
                () => executeTool(state)
            );

            assert.equal(getToolExecutionCount(), 0);
        },
    });
}

// ==============================
// State 不可变性
// ==============================

tests.push({
    name: 'executeTool 不修改原始 State',
    run() {
        const state = createState();

        const before = structuredClone(state);

        executeTool(state);

        assert.deepEqual(state, before);
    },
});

tests.push({
    name: '参数 trim 不会修改原始工具请求',
    run() {
        const toolCall = {
            id: 'call-1',
            name: 'read_file',
            args: {
                path: '  src/index.ts  ',
            },
        };

        const state = createState({
            toolCall,
            permission: 'allow',
            decision: undefined,
            effectiveToolCall: undefined,
        });

        const before = structuredClone(state);

        const result = executeTool(state);

        assert.deepEqual(state, before);

        assert.deepEqual(
            result.effectiveToolCall?.args,
            {
                path: 'src/index.ts',
            }
        );

        assert.equal(getToolExecutionCount(), 1);
    },
});

tests.push({
    name: 'approve 后参数校验不会修改共享引用',
    run() {
        const toolCall = {
            ...createWriteCall(),
            args: {
                path: '  src/index.ts  ',
                content: 'hello',
            },
        };

        const state = createState({
            toolCall,
            effectiveToolCall: toolCall,
        });

        const before = structuredClone(state);

        const result = executeTool(state);

        assert.deepEqual(state, before);

        assert.notEqual(
            result.effectiveToolCall,
            state.toolCall
        );

        assert.deepEqual(
            result.effectiveToolCall?.args,
            {
                path: 'src/index.ts',
                content: 'hello',
            }
        );
    },
});

tests.push({
    name: 'modify 参数校验不修改 decision 或原始 State',
    run() {
        const args = {
            path: '  src/demo.ts  ',
            content: 'hello',
        };

        const state = createState({
            decision: {
                type: 'modify',
                args,
            },
            effectiveToolCall: {
                ...createWriteCall(),
                args,
            },
        });

        const before = structuredClone(state);

        const result = executeTool(state);

        assert.deepEqual(state, before);

        assert.deepEqual(
            result.effectiveToolCall?.args,
            {
                path: 'src/demo.ts',
                content: 'hello',
            }
        );
    },
});

// ==============================
// Thread 隔离
// ==============================

tests.push({
    name: '不同 Thread 的修改参数相互隔离',
    async run() {
        const configA = createConfig();
        const configB = createConfig();

        await startWrite(configA);
        await startWrite(configB);

        await resume(configA, {
            type: 'modify',
            args: {
                path: 'src/a.ts',
                content: 'A',
            },
        });

        const pendingB = await graph.getState(configB);

        assert.equal(
            pendingB.values.effectiveToolCall,
            undefined
        );

        assert.equal(pendingB.values.status, 'pending');

        await resume(configB, {
            type: 'modify',
            args: {
                path: 'src/b.ts',
                content: 'B',
            },
        });

        const finalA = await graph.getState(configA);
        const finalB = await graph.getState(configB);

        assert.deepEqual(
            finalA.values.effectiveToolCall?.args,
            {
                path: 'src/a.ts',
                content: 'A',
            }
        );

        assert.deepEqual(
            finalB.values.effectiveToolCall?.args,
            {
                path: 'src/b.ts',
                content: 'B',
            }
        );

        assert.equal(getToolExecutionCount(), 2);
    },
});

// ==============================
// Test Runner
// ==============================

let passed = 0;
let failed = 0;

const startedAt = performance.now();

console.log('\n🧪 Approval Modify Tests\n');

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
