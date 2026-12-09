
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
    subagentGraph,
    supervisorGraph,
} from './langgraph-subagent';

type TestCase = {
    name: string;
    run: () => void | Promise<void>;
};

const task = 'Count TODO comments.';

const sampleCode = `const a = 1;
// TODO: validate
// TODO: add tests`;

const config = {
    recursionLimit: 10,
};

const cases: TestCase[] = [
    // ==============================
    // Subagent: basic behavior
    // ==============================
    {
        name: '01. Correct TODO count',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: sampleCode },
                config
            );

            assert.equal(
                result.answer,
                'Found 2 TODO lines.'
            );
        },
    },
    {
        name: '02. Exactly two model iterations',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: sampleCode },
                config
            );

            assert.equal(result.iterations, 2);
        },
    },
    {
        name: '03. Complete message history',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: sampleCode },
                config
            );

            assert.equal(result.messages.length, 5);

            assert.deepEqual(
                result.messages.map(message => message.role),
                [
                    'system',
                    'user',
                    'assistant',
                    'tool',
                    'assistant',
                ]
            );
        },
    },
    {
        name: '04. Correct tool result',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: sampleCode },
                config
            );

            const tools = result.messages.filter(
                message => message.role === 'tool'
            );

            assert.equal(tools.length, 1);

            const tool = tools[0];

            assert.ok(tool);
            assert.equal(tool.name, 'count_todos');
            assert.equal(tool.content, '2');
        },
    },
    {
        name: '05. No pending tool after completion',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: sampleCode },
                config
            );

            assert.equal(result.requestedTool, '');
        },
    },
    {
        name: '06. Final assistant message matches answer',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: sampleCode },
                config
            );

            const last = result.messages.at(-1);

            assert.ok(last);
            assert.equal(last.role, 'assistant');
            assert.equal(last.content, result.answer);
        },
    },

    // ==============================
    // Subagent: edge cases
    // ==============================
    {
        name: '07. Empty source',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: '' },
                config
            );

            assert.equal(result.answer, 'Found 0 TODO lines.');
        },
    },
    {
        name: '08. Source without TODO',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: 'const a = 1;' },
                config
            );

            assert.equal(result.answer, 'Found 0 TODO lines.');
        },
    },
    {
        name: '09. TODO on the first line',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: '// TODO' },
                config
            );

            assert.equal(result.answer, 'Found 1 TODO lines.');
        },
    },
    {
        name: '10. Multiple TODOs on one line',
        async run() {
            const result = await subagentGraph.invoke(
                { task, code: '// TODO TODO TODO' },
                config
            );

            assert.equal(result.answer, 'Found 1 TODO lines.');
        },
    },
    {
        name: '11. CRLF support',
        async run() {
            const result = await subagentGraph.invoke(
                {
                    task,
                    code: '// TODO\r\nconst a = 1;\r\n// TODO',
                },
                config
            );

            assert.equal(result.answer, 'Found 2 TODO lines.');
        },
    },
    {
        name: '12. Case-sensitive TODO matching',
        async run() {
            const result = await subagentGraph.invoke(
                {
                    task,
                    code: '// todo\n// Todo\n// TODO',
                },
                config
            );

            assert.equal(result.answer, 'Found 1 TODO lines.');
        },
    },

    // ==============================
    // State isolation
    // ==============================
    {
        name: '13. Sequential invocations are isolated',
        async run() {
            const first = await subagentGraph.invoke(
                { task, code: sampleCode },
                config
            );

            const second = await subagentGraph.invoke(
                { task, code: '' },
                config
            );

            assert.equal(first.answer, 'Found 2 TODO lines.');
            assert.equal(second.answer, 'Found 0 TODO lines.');

            assert.equal(first.messages.length, 5);
            assert.equal(second.messages.length, 5);

            assert.equal(first.iterations, 2);
            assert.equal(second.iterations, 2);

            assert.notEqual(first.messages, second.messages);
        },
    },
    {
        name: '14. Concurrent invocations are isolated',
        async run() {
            const results = await Promise.all([
                subagentGraph.invoke(
                    { task: 'Task A', code: sampleCode },
                    config
                ),
                subagentGraph.invoke(
                    { task: 'Task B', code: '// TODO' },
                    config
                ),
                subagentGraph.invoke(
                    { task: 'Task C', code: '' },
                    config
                ),
            ]);

            assert.deepEqual(
                results.map(result => result.answer),
                [
                    'Found 2 TODO lines.',
                    'Found 1 TODO lines.',
                    'Found 0 TODO lines.',
                ]
            );

            for (const result of results) {
                assert.equal(result.messages.length, 5);
                assert.equal(result.iterations, 2);
            }

            assert.deepEqual(
                results.map(
                    result => result.messages[1]?.content
                ),
                ['Task A', 'Task B', 'Task C']
            );
        },
    },

    // ==============================
    // Execution budgets
    // ==============================
    {
        name: '15. Business iteration budget rejects excess',
        async run() {
            await assert.rejects(
                () => subagentGraph.invoke(
                    {
                        task,
                        code: sampleCode,
                        iterations: 2,
                    },
                    config
                ),
                /Max iterations reached: 2/
            );
        },
    },
    {
        name: '16. Graph recursion limit is enforced',
        async run() {
            await assert.rejects(
                () => subagentGraph.invoke(
                    { task, code: sampleCode },
                    { recursionLimit: 1 }
                ),
                /recursion limit/i
            );
        },
    },
    {
        name: '17. Graph remains usable after failure',
        async run() {
            await assert.rejects(
                () => subagentGraph.invoke(
                    {
                        task,
                        code: sampleCode,
                        iterations: 2,
                    },
                    config
                ),
                /Max iterations reached/
            );

            const result = await subagentGraph.invoke(
                { task, code: sampleCode },
                config
            );

            assert.equal(result.answer, 'Found 2 TODO lines.');
            assert.equal(result.iterations, 2);
        },
    },

    // ==============================
    // Supervisor delegation
    // ==============================
    {
        name: '18. Supervisor receives correct report',
        async run() {
            const result = await supervisorGraph.invoke({
                task,
                code: sampleCode,
            });

            assert.equal(
                result.report,
                'Found 2 TODO lines.'
            );
        },
    },
    {
        name: '19. Supervisor excludes child state',
        async run() {
            const result = await supervisorGraph.invoke({
                task,
                code: sampleCode,
            });

            assert.deepEqual(
                Object.keys(result).sort(),
                ['code', 'report', 'task']
            );

            for (const key of [
                'messages',
                'iterations',
                'requestedTool',
                'answer',
            ]) {
                assert.equal(
                    Object.hasOwn(result, key),
                    false
                );
            }
        },
    },
    {
        name: '20. Supervisor preserves original input',
        async run() {
            const input = {
                task,
                code: sampleCode,
            };

            const result = await supervisorGraph.invoke(input);

            assert.equal(result.task, input.task);
            assert.equal(result.code, input.code);

            assert.deepEqual(input, {
                task,
                code: sampleCode,
            });
        },
    },
    {
        name: '21. Supervisor handles empty source',
        async run() {
            const result = await supervisorGraph.invoke({
                task,
                code: '',
            });

            assert.equal(
                result.report,
                'Found 0 TODO lines.'
            );
        },
    },
    {
        name: '22. Concurrent supervisor calls isolate reports',
        async run() {
            const results = await Promise.all([
                supervisorGraph.invoke({
                    task: 'Review A',
                    code: sampleCode,
                }),
                supervisorGraph.invoke({
                    task: 'Review B',
                    code: '// TODO',
                }),
                supervisorGraph.invoke({
                    task: 'Review C',
                    code: '',
                }),
            ]);

            assert.deepEqual(
                results.map(result => result.report),
                [
                    'Found 2 TODO lines.',
                    'Found 1 TODO lines.',
                    'Found 0 TODO lines.',
                ]
            );

            assert.deepEqual(
                results.map(result => result.task),
                ['Review A', 'Review B', 'Review C']
            );

            for (const result of results) {
                assert.equal(
                    Object.hasOwn(result, 'messages'),
                    false
                );
            }
        },
    },
];

// ==============================
// Test runner
// ==============================
const start = performance.now();

let passed = 0;
let failed = 0;

for (const test of cases) {
    try {
        await test.run();
        passed++;
        console.log(`✅ ${test.name}`);
    } catch (error) {
        failed++;
        console.error(`❌ ${test.name}`);
        console.error(error);
    }
}

console.log('\n========== Test Summary ==========');
console.log(`Total:    ${cases.length}`);
console.log(`Passed:   ${passed}`);
console.log(`Failed:   ${failed}`);
console.log(
    `Duration: ${(performance.now() - start).toFixed(2)}ms`
);

if (failed > 0) {
    process.exitCode = 1;
}
