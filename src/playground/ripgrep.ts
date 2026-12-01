
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import {
    runRipgrep,
    OutputLimitError,
} from '../utils/ripgrep';

let passed = 0;
let failed = 0;

const start = performance.now();

async function test(
    name: string,
    fn: () => void | Promise<void>
): Promise<void> {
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

const root = await mkdtemp(
    join(tmpdir(), 'dev-agent-rg-')
);

console.log('\n🧪 Ripgrep Output Budget Tests\n');

try {
    const normalFile = join(root, 'normal.ts');
    const chineseFile = join(root, 'chinese.ts');
    const largeFile = join(root, 'large.ts');

    await writeFile(normalFile, 'hello\nworld\n');
    await writeFile(chineseFile, '你好\n');
    await writeFile(largeFile, 'a'.repeat(8192) + '\n');

    // --no-config: 排除本地配置干扰
    // --color=never: 排除 ANSI 控制字符
    // --no-filename: 只输出匹配行
    // --no-line-number: 不输出行号
    // -F: 字面量搜索
    function args(query: string, file: string): string[] {
        return [
            '--no-config',
            '--color=never',
            '--no-filename',
            '--no-line-number',
            '-F',
            '--',
            query,
            file,
        ];
    }

    // ==========================
    // 一、基础行为
    // ==========================

    await test('Case 1: 正常搜索', async () => {
        const result = await runRipgrep(
            args('hello', normalFile)
        );

        assert.deepEqual(result, {
            stdout: 'hello\n',
            stderr: '',
            exitCode: 0,
        });
    });

    await test('Case 2: 无匹配正常返回', async () => {
        const result = await runRipgrep(
            args('not_found', normalFile)
        );

        assert.deepEqual(result, {
            stdout: '',
            stderr: '',
            exitCode: 1,
        });
    });

    await test('Case 3: 普通执行异常', async () => {
        await assert.rejects(
            runRipgrep(
                args('hello', join(root, 'missing.ts'))
            ),
            (error: unknown) => {
                assert.ok(error instanceof Error);
                assert.ok(!(error instanceof OutputLimitError));
                return true;
            }
        );
    });

    // ==========================
    // 二、stdout 输出预算
    // ==========================

    await test('Case 4: stdout 超限', async () => {
        await assert.rejects(
            runRipgrep(args('a', largeFile), {
                maxStdoutBytes: 100,
            }),
            (error: unknown) => {
                assert.ok(error instanceof OutputLimitError);
                assert.equal(error.stream, 'stdout');
                assert.equal(error.maxBytes, 100);
                return true;
            }
        );
    });

    await test('Case 5: stdout 刚好达到预算', async () => {
        const result = await runRipgrep(
            args('hello', normalFile),
            { maxStdoutBytes: 6 }
        );

        assert.equal(result.stdout, 'hello\n');
        assert.equal(result.exitCode, 0);
    });

    await test('Case 6: stdout 超出预算 1 字节', async () => {
        await assert.rejects(
            runRipgrep(args('hello', normalFile), {
                maxStdoutBytes: 5,
            }),
            OutputLimitError
        );
    });

    // ==========================
    // 三、UTF-8 字节预算
    // ==========================

    await test('Case 7: 中文刚好达到预算', async () => {
        const result = await runRipgrep(
            args('你好', chineseFile),
            { maxStdoutBytes: 7 }
        );

        assert.equal(result.stdout, '你好\n');
        assert.equal(
            Buffer.byteLength(result.stdout, 'utf8'),
            7
        );
    });

    await test('Case 8: 中文超出预算', async () => {
        await assert.rejects(
            runRipgrep(args('你好', chineseFile), {
                maxStdoutBytes: 6,
            }),
            (error: unknown) => {
                assert.ok(error instanceof OutputLimitError);
                assert.equal(error.stream, 'stdout');
                return true;
            }
        );
    });

    // ==========================
    // 四、stderr 输出预算
    // ==========================

    await test('Case 9: stderr 超限', async () => {
        await assert.rejects(
            runRipgrep(
                args('hello', join(root, 'missing.ts')),
                { maxStderrBytes: 1 }
            ),
            (error: unknown) => {
                assert.ok(error instanceof OutputLimitError);
                assert.equal(error.stream, 'stderr');
                assert.equal(error.maxBytes, 1);
                return true;
            }
        );
    });

    await test('Case 10: stdout 和 stderr 预算独立', async () => {
        const result = await runRipgrep(
            args('hello', normalFile),
            {
                maxStdoutBytes: 100,
                maxStderrBytes: 1,
            }
        );

        assert.equal(result.stdout, 'hello\n');
        assert.equal(result.stderr, '');
    });

    // ==========================
    // 五、非法预算配置
    // ==========================

    const invalidValues = [
        0,
        -1,
        1.5,
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1,
    ];

    await test('Case 11: 拒绝非法 stdout 预算', async () => {
        for (const value of invalidValues) {
            await assert.rejects(
                runRipgrep(args('hello', normalFile), {
                    maxStdoutBytes: value,
                }),
                /Invalid maxStdoutBytes/
            );
        }
    });

    await test('Case 12: 拒绝非法 stderr 预算', async () => {
        for (const value of invalidValues) {
            await assert.rejects(
                runRipgrep(args('hello', normalFile), {
                    maxStderrBytes: value,
                }),
                /Invalid maxStderrBytes/
            );
        }
    });

    // ==========================
    // 六、取消机制
    // ==========================

    await test('Case 13: 启动前取消', async () => {
        const controller = new AbortController();
        const reason = new Error('Pre-aborted');

        controller.abort(reason);

        await assert.rejects(
            runRipgrep(args('hello', normalFile), {
                signal: controller.signal,
            }),
            (error: unknown) => error === reason
        );
    });

    await test('Case 14: 启动后取消', async () => {
        const controller = new AbortController();
        const reason = new Error('User cancelled');

        const task = runRipgrep(
            args('a', largeFile),
            { signal: controller.signal }
        );

        controller.abort(reason);

        await assert.rejects(
            task,
            (error: unknown) => error === reason
        );
    });

    await test('Case 15: 保留非 Error 取消原因', async () => {
        const controller = new AbortController();
        const reason = { code: 'CANCELLED' };

        controller.abort(reason);

        await assert.rejects(
            runRipgrep(args('hello', normalFile), {
                signal: controller.signal,
            }),
            (error: unknown) => error === reason
        );
    });

    await test('Case 16: 超限不影响后续搜索', async () => {
        await assert.rejects(
            runRipgrep(args('a', largeFile), {
                maxStdoutBytes: 1,
            }),
            OutputLimitError
        );

        const result = await runRipgrep(
            args('hello', normalFile)
        );

        assert.equal(result.stdout, 'hello\n');
        assert.equal(result.exitCode, 0);
    });

} finally {
    await rm(root, {
        recursive: true,
        force: true,
    });
}

// ==========================
// 测试报告
// ==========================

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${passed + failed}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
