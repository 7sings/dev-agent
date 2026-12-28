
import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { z } from 'zod';

import { connectMcp } from '../mcp/client';
import { registerMcpTools } from '../mcp/adapter';
import { ToolRegistry } from '../tools/registry';

const statusSchema = z.object({
    started: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
});

type Status = z.infer<typeof statusSchema>;

const contentSchema = z.array(
    z.object({
        type: z.literal('text'),
        text: z.string(),
    })
).min(1);

let passed = 0;
let failed = 0;

async function test(
    name: string,
    fn: () => Promise<void>,
) {
    try {
        await fn();
        passed++;
        console.log(`✅ ${name}`);
    } catch (error) {
        failed++;
        console.error(`❌ ${name}`, error);
    }
}

async function waitUntil(
    check: () => Promise<boolean>,
    timeout = 3000,
) {
    const deadline = performance.now() + timeout;

    while (performance.now() < deadline) {
        if (await check()) {
            return;
        }

        await setTimeout(20);
    }

    throw new Error('waitUntil timed out');
}

async function main() {
    const allowedTools = ['slow_task', 'get_status'];

    const client = await connectMcp({
        command: process.execPath,
        args: [
            '--import',
            'tsx',
            resolve('src/playground/mcp-cancel-server.ts'),
        ],
        allowedTools,
    });

    const registry = new ToolRegistry();

    try {
        await registerMcpTools(
            client,
            registry,
            'cancel',
            allowedTools,
        );

        async function getStatus(): Promise<Status> {
            const result = await registry.execute(
                'mcp_cancel_get_status',
                {},
                { signal: AbortSignal.timeout(1000) },
            );

            const content = contentSchema.parse(result);
            const first = content[0];

            if (!first) {
                throw new Error('Missing status content');
            }

            return statusSchema.parse(
                JSON.parse(first.text)
            );
        }

        // Case 01: 初始状态
        await test('01 - Initial server status', async () => {
            assert.deepEqual(await getStatus(), {
                started: 0,
                completed: 0,
                cancelled: 0,
            });
        });

        // Case 02: 执行前取消
        await test('02 - Abort before RPC', async () => {
            const controller = new AbortController();
            const reason = new Error('Already aborted');

            controller.abort(reason);

            await assert.rejects(
                registry.execute(
                    'mcp_cancel_slow_task',
                    {},
                    { signal: controller.signal },
                ),
                error => error === reason,
            );

            assert.equal(
                (await getStatus()).started,
                0,
            );
        });

        // Case 03: 真实跨进程取消
        await test('03 - Cancel in-flight MCP request', async () => {
            const before = await getStatus();
            const controller = new AbortController();
            const reason = new Error('Cancel slow task');

            const startedAt = performance.now();

            // 立即绑定成功与失败处理，避免未处理的 rejection
            const outcome = registry.execute(
                'mcp_cancel_slow_task',
                {},
                { signal: controller.signal },
            ).then(
                value => ({ ok: true as const, value }),
                error => ({ ok: false as const, error }),
            );

            try {
                // 确认 Server 已经进入 Handler
                await waitUntil(async () => {
                    const status = await getStatus();
                    return status.started === before.started + 1;
                });

                const abortedAt = performance.now();

                controller.abort(reason);

                const result = await outcome;

                assert.equal(result.ok, false);

                if (!result.ok) {
                    assert.equal(result.error, reason);
                }

                const elapsed = performance.now() - startedAt;
                const cancelLatency = performance.now() - abortedAt;

                assert.ok(
                    elapsed < 5000,
                    `Client waited too long: ${elapsed}ms`,
                );

                console.log(
                    `   Client cancel latency: ${cancelLatency.toFixed(2)}ms`
                );

                // 验证 Server 也确实感知了取消
                await waitUntil(async () => {
                    const status = await getStatus();

                    return status.cancelled === before.cancelled + 1;
                });

                const after = await getStatus();

                assert.equal(after.started, before.started + 1);
                assert.equal(after.completed, before.completed);
                assert.equal(after.cancelled, before.cancelled + 1);

                console.log('   Server status:', after);
            } finally {
                controller.abort(reason);
                await outcome;
            }
        });

        // Case 04: 取消后连接仍然可用
        await test('04 - Connection survives cancellation', async () => {
            const status = await getStatus();

            assert.deepEqual(status, {
                started: 1,
                completed: 0,
                cancelled: 1,
            });
        });

        // Case 05: 自动超时也能传播取消
        await test('05 - Timeout signal propagates to server', async () => {
            const before = await getStatus();
            const signal = AbortSignal.timeout(1000);

            await assert.rejects(
                registry.execute(
                    'mcp_cancel_slow_task',
                    {},
                    { signal },
                ),
                error => error === signal.reason,
            );

            await waitUntil(async () => {
                const status = await getStatus();
                return status.cancelled === before.cancelled + 1;
            });

            const after = await getStatus();

            assert.equal(after.started, before.started + 1);
            assert.equal(after.completed, before.completed);
            assert.equal(after.cancelled, before.cancelled + 1);
        });
    } finally {
        await client.close();
    }
}

main()
    .catch(error => {
        failed++;
        console.error('Fatal error:', error);
    })
    .finally(() => {
        console.log('\n==============================');
        console.log(`Passed: ${passed}`);
        console.log(`Failed: ${failed}`);
        console.log('==============================');

        process.exitCode = failed > 0 ? 1 : 0;
    });
