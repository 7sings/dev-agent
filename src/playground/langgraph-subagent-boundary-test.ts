
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { getEventListeners } from 'node:events';
import { z } from 'zod';

import {
    cancellableSleep,
} from './langgraph-parallel-abort';

import {
    buildReport,
    SubagentReportSchema,
} from './langgraph-subagent-report';

type TestCase = {
    name: string;
    run: () => void | Promise<void>;
};

const file = 'src/index.ts';

const cases: TestCase[] = [
    // ==============================
    // AbortSignal
    // ==============================
    {
        name: '01. Normal completion',
        async run() {
            const controller = new AbortController();

            await cancellableSleep(10, controller.signal);

            assert.equal(controller.signal.aborted, false);
        },
    },
    {
        name: '02. Pre-aborted signal',
        async run() {
            const controller = new AbortController();
            controller.abort();

            await assert.rejects(
                () => cancellableSleep(1000, controller.signal),
                { name: 'AbortError' }
            );
        },
    },
    {
        name: '03. Abort during execution',
        async run() {
            const controller = new AbortController();

            const pending = cancellableSleep(
                1000,
                controller.signal
            );

            const assertion = assert.rejects(
                pending,
                { name: 'AbortError' }
            );

            controller.abort();

            await assertion;
        },
    },
    {
        name: '04. Preserve original abort reason',
        async run() {
            const controller = new AbortController();
            const reason = new Error('Supervisor cancelled');

            const pending = cancellableSleep(
                1000,
                controller.signal
            );

            const assertion = assert.rejects(
                pending,
                error => error === reason
            );

            controller.abort(reason);

            await assertion;
        },
    },
    {
        name: '05. Shared signal cancels multiple tasks',
        async run() {
            const controller = new AbortController();

            const pending = Promise.allSettled([
                cancellableSleep(1000, controller.signal),
                cancellableSleep(1500, controller.signal),
                cancellableSleep(2000, controller.signal),
            ]);

            controller.abort();

            const results = await pending;

            assert.equal(results.length, 3);

            for (const result of results) {
                assert.equal(result.status, 'rejected');

                if (result.status === 'rejected') {
                    assert.equal(
                        result.reason,
                        controller.signal.reason
                    );
                }
            }
        },
    },
    {
        name: '06. Independent signals isolate cancellation',
        async run() {
            const a = new AbortController();
            const b = new AbortController();

            const pending = Promise.allSettled([
                cancellableSleep(1000, a.signal),
                cancellableSleep(10, b.signal),
            ]);

            a.abort();

            const results = await pending;

            assert.equal(results[0]?.status, 'rejected');
            assert.equal(results[1]?.status, 'fulfilled');
            assert.equal(b.signal.aborted, false);
        },
    },
    {
        name: '07. Listener removed after normal completion',
        async run() {
            const controller = new AbortController();
            const signal = controller.signal;

            const before = getEventListeners(
                signal,
                'abort'
            ).length;

            await cancellableSleep(10, signal);

            assert.equal(
                getEventListeners(signal, 'abort').length,
                before
            );
        },
    },
    {
        name: '08. Listener removed after cancellation',
        async run() {
            const controller = new AbortController();
            const signal = controller.signal;

            const before = getEventListeners(
                signal,
                'abort'
            ).length;

            const pending = cancellableSleep(1000, signal);

            assert.equal(
                getEventListeners(signal, 'abort').length,
                before + 1
            );

            const assertion = assert.rejects(pending);

            controller.abort();

            await assertion;

            assert.equal(
                getEventListeners(signal, 'abort').length,
                before
            );
        },
    },
    {
        name: '09. Pre-aborted signal adds no listener',
        async run() {
            const controller = new AbortController();

            controller.abort();

            const before = getEventListeners(
                controller.signal,
                'abort'
            ).length;

            await assert.rejects(
                cancellableSleep(1000, controller.signal)
            );

            assert.equal(
                getEventListeners(
                    controller.signal,
                    'abort'
                ).length,
                before
            );
        },
    },
    {
        name: '10. Abort after completion changes no result',
        async run() {
            const controller = new AbortController();

            const pending = cancellableSleep(
                10,
                controller.signal
            );

            await pending;

            controller.abort();

            await assert.doesNotReject(pending);
        },
    },

    // ==============================
    // Structured Subagent Report
    // ==============================
    {
        name: '11. Correct finding count',
        run() {
            const report = buildReport(
                file,
                '// TODO: A\nconst a = 1;\n// TODO: B'
            );

            assert.equal(report.findings.length, 2);
            assert.equal(report.summary, 'Found 2 TODO lines.');
            assert.equal(report.needsFollowUp, true);
        },
    },
    {
        name: '12. Correct one-based line numbers',
        run() {
            const report = buildReport(
                file,
                'const a = 1;\n// TODO: A\nconst b = 2;\n// TODO: B'
            );

            assert.deepEqual(
                report.findings.map(finding => finding.line),
                [2, 4]
            );
        },
    },
    {
        name: '13. Empty source',
        run() {
            const report = buildReport(file, '');

            assert.deepEqual(report.findings, []);
            assert.equal(report.needsFollowUp, false);
            assert.equal(report.summary, 'Found 0 TODO lines.');
        },
    },
    {
        name: '14. Source without TODO',
        run() {
            const report = buildReport(file, 'const a = 1;');

            assert.equal(report.findings.length, 0);
            assert.equal(report.needsFollowUp, false);
        },
    },
    {
        name: '15. TODO on first line',
        run() {
            const report = buildReport(file, '// TODO');

            assert.equal(report.findings[0]?.line, 1);
            assert.equal(report.summary, 'Found 1 TODO line.');
        },
    },
    {
        name: '16. Multiple TODOs on same line',
        run() {
            const report = buildReport(
                file,
                '// TODO TODO TODO'
            );

            assert.equal(report.findings.length, 1);
        },
    },
    {
        name: '17. CRLF and blank lines',
        run() {
            const report = buildReport(
                file,
                '\r\n// TODO\r\n\r\n// TODO'
            );

            assert.deepEqual(
                report.findings.map(finding => finding.line),
                [2, 4]
            );
        },
    },
    {
        name: '18. Case-sensitive matching',
        run() {
            const report = buildReport(
                file,
                '// todo\n// Todo\n// TODO'
            );

            assert.equal(report.findings.length, 1);
            assert.equal(report.findings[0]?.line, 3);
        },
    },
    {
        name: '19. Finding metadata and trimmed description',
        run() {
            const report = buildReport(
                file,
                '    // TODO: validate    '
            );

            assert.deepEqual(report.findings[0], {
                file,
                line: 1,
                severity: 'info',
                description: '// TODO: validate',
            });
        },
    },
    {
        name: '20. Reject invalid line numbers',
        run() {
            for (const line of [0, -1, 1.5]) {
                assert.throws(
                    () => SubagentReportSchema.parse({
                        summary: 'Invalid',
                        findings: [{
                            file,
                            line,
                            severity: 'info',
                            description: 'TODO',
                        }],
                        needsFollowUp: true,
                    }),
                    z.ZodError
                );
            }
        },
    },
    {
        name: '21. Reject invalid severity',
        run() {
            assert.throws(
                () => SubagentReportSchema.parse({
                    summary: 'Invalid',
                    findings: [{
                        file,
                        line: 1,
                        severity: 'critical',
                        description: 'TODO',
                    }],
                    needsFollowUp: true,
                }),
                z.ZodError
            );
        },
    },
    {
        name: '22. Reject missing required fields',
        run() {
            assert.throws(
                () => SubagentReportSchema.parse({
                    summary: 'Incomplete',
                    findings: [],
                }),
                z.ZodError
            );
        },
    },
    {
        name: '23. Reject empty finding file name',
        run() {
            assert.throws(
                () => buildReport('', '// TODO'),
                z.ZodError
            );
        },
    },
    {
        name: '24. Generated report passes schema validation',
        run() {
            const report = buildReport(file, '// TODO');

            const parsed = SubagentReportSchema.safeParse(report);

            assert.equal(parsed.success, true);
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
