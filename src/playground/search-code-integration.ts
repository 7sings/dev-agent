
import assert from 'node:assert/strict';
import {
    mkdtemp,
    mkdir,
    writeFile,
    symlink,
    rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { searchCodeTool } from '../tools/search-code';
import { ToolRegistry } from '../tools/registry';

interface SearchResult {
    matches: Array<{
        path: string;
        line: number;
        text: string;
    }>;
    truncated: boolean;
}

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

const originalCwd = process.cwd();

const root = await mkdtemp(
    join(tmpdir(), 'search-code-integration-')
);

async function createFile(
    path: string,
    content: string
): Promise<void> {
    await writeFile(join(root, path), content, 'utf8');
}

async function search(
    args: Record<string, unknown>,
    signal?: AbortSignal
): Promise<SearchResult> {
    return await searchCodeTool.execute(
        args,
        { signal }
    ) as SearchResult;
}

console.log('\n🧪 Search Code Integration Tests\n');

try {
    // ==========================
    // 创建独立测试工作区
    // ==========================

    await mkdir(join(root, 'src/core'), {
        recursive: true,
    });

    await mkdir(join(root, 'src/utils'), {
        recursive: true,
    });

    await mkdir(join(root, 'private'), {
        recursive: true,
    });

    await createFile(
        'src/core/agent.ts',
        'const agent = true;\n' +
        '    signal?: AbortSignal;\n' +
        '// SEARCH_MARKER\n'
    );

    await createFile(
        'src/core/session.ts',
        '// SEARCH_MARKER\n' +
        '// SEARCH_MARKER\n' +
        '// SearchMarker\n'
    );

    await createFile(
        'src/utils/helper.TS',
        '// SEARCH_MARKER\n'
    );

    await createFile(
        'src/normal.json',
        '{"key":"SEARCH_MARKER"}\n'
    );

    await createFile(
        'src/literal.ts',
        '// a.b\n' +
        '// axb\n' +
        '// --help\n' +
        '// --follow\n'
    );

    // 禁止搜索的文件

    await createFile(
        'src/image.txt',
        'SEARCH_MARKER BLOCKED_TEXT\n'
    );

    await createFile(
        'src/secrets.json',
        'SEARCH_MARKER BLOCKED_SECRET\n'
    );

    await createFile(
        'src/CREDENTIALS.JSON',
        'SEARCH_MARKER BLOCKED_CREDENTIALS\n'
    );

    await createFile(
        'src/.env',
        'SEARCH_MARKER BLOCKED_ENV\n'
    );

    await createFile(
        'src/.env.local',
        'SEARCH_MARKER BLOCKED_ENV_LOCAL\n'
    );

    await createFile(
        'src/large.ts',
        '// SEARCH_MARKER BLOCKED_LARGE\n' +
        'a'.repeat(64 * 1024)
    );

    await createFile(
        'private/secret.ts',
        'SEARCH_MARKER BLOCKED_OUTSIDE\n'
    );

    await symlink(
        join(root, 'private/secret.ts'),
        join(root, 'src/outside-link.ts')
    );

    await symlink(
        join(root, 'src/core/agent.ts'),
        join(root, 'src/inside-link.ts')
    );

    await symlink(
        join(root, 'private'),
        join(root, 'src/outside-dir')
    );

    // resolveSafePath 依赖 process.cwd()
    process.chdir(root);

    // ==========================
    // 一、基础搜索
    // ==========================

    await test('Case 1: 正常搜索与结构化结果', async () => {
        const result = await search({
            query: 'AbortSignal',
        });

        assert.deepEqual(result, {
            matches: [{
                path: join('src', 'core', 'agent.ts'),
                line: 2,
                text: '    signal?: AbortSignal;',
            }],
            truncated: false,
        });
    });

    await test('Case 2: 默认搜索路径', async () => {
        const result = await search({
            query: 'SEARCH_MARKER',
        });

        assert.equal(result.matches.length, 5);
        assert.equal(result.truncated, false);

        assert.ok(
            result.matches.every(item =>
                item.path.startsWith('src/')
            )
        );
    });

    await test('Case 3: 指定子目录搜索', async () => {
        const result = await search({
            query: 'SEARCH_MARKER',
            path: 'src/core',
        });

        assert.equal(result.matches.length, 3);

        assert.ok(
            result.matches.every(item =>
                item.path.startsWith('src/core/')
            )
        );
    });

    await test('Case 4: 忽略大小写', async () => {
        const result = await search({
            query: 'search_marker',
            ignoreCase: true,
        });

        assert.equal(result.matches.length, 5);
    });

    await test('Case 5: 默认区分大小写', async () => {
        const result = await search({
            query: 'search_marker',
        });

        assert.deepEqual(result, {
            matches: [],
            truncated: false,
        });
    });

    await test('Case 6: 无匹配返回空结果', async () => {
        const result = await search({
            query: 'NOT_FOUND_TEST_KEY',
        });

        assert.deepEqual(result, {
            matches: [],
            truncated: false,
        });
    });

    // ==========================
    // 二、全局结果预算
    // ==========================

    await test('Case 7: 全局结果截断', async () => {
        const result = await search({
            query: 'SEARCH_MARKER',
            maxResults: 2,
        });

        assert.equal(result.matches.length, 2);
        assert.equal(result.truncated, true);
    });

    await test('Case 8: 恰好达到上限不截断', async () => {
        const result = await search({
            query: 'SEARCH_MARKER',
            maxResults: 5,
        });

        assert.equal(result.matches.length, 5);
        assert.equal(result.truncated, false);
    });

    // ==========================
    // 三、参数注入防御
    // ==========================

    await test('Case 9: 字面量匹配而非正则', async () => {
        const result = await search({
            query: 'a.b',
        });

        assert.equal(result.matches.length, 1);
        assert.equal(result.matches[0]?.text, '// a.b');
    });

    await test('Case 10: --help 作为普通关键词', async () => {
        const result = await search({
            query: '--help',
        });

        assert.equal(result.matches.length, 1);
        assert.equal(result.matches[0]?.text, '// --help');
    });

    await test('Case 11: --follow 作为普通关键词', async () => {
        const result = await search({
            query: '--follow',
        });

        assert.equal(result.matches.length, 1);
        assert.equal(result.matches[0]?.text, '// --follow');
    });

    // ==========================
    // 四、文件访问限制
    // ==========================

    await test('Case 12: 排除不支持的扩展名', async () => {
        const result = await search({
            query: 'BLOCKED_TEXT',
        });

        assert.equal(result.matches.length, 0);
    });

    await test('Case 13: 支持大写文件扩展名', async () => {
        const result = await search({
            query: 'SEARCH_MARKER',
            path: 'src/utils',
        });

        assert.equal(result.matches.length, 1);

        assert.equal(
            result.matches[0]?.path,
            join('src', 'utils', 'helper.TS')
        );
    });

    await test('Case 14: 排除敏感文件', async () => {
        const result = await search({
            query: 'BLOCKED_SECRET',
        });

        assert.equal(result.matches.length, 0);
    });

    await test('Case 15: 排除大写敏感文件名', async () => {
        const result = await search({
            query: 'BLOCKED_CREDENTIALS',
        });

        assert.equal(result.matches.length, 0);
    });

    await test('Case 16: 排除 .env 和 .env.local', async () => {
        const result = await search({
            query: 'BLOCKED_ENV',
        });

        assert.equal(result.matches.length, 0);
    });

    await test('Case 17: 排除超过 64 KiB 的文件', async () => {
        const result = await search({
            query: 'BLOCKED_LARGE',
        });

        assert.equal(result.matches.length, 0);
    });

    await test('Case 18: 允许恰好 64 KiB 的文件', async () => {
        const prefix = '// EXACT_SIZE_MARKER\n';

        const content = prefix +
            'a'.repeat(64 * 1024 - prefix.length);

        await createFile('src/exact.ts', content);

        try {
            const result = await search({
                query: 'EXACT_SIZE_MARKER',
            });

            assert.equal(result.matches.length, 1);
            assert.equal(
                result.matches[0]?.text,
                '// EXACT_SIZE_MARKER'
            );
        } finally {
            await rm(join(root, 'src/exact.ts'));
        }
    });

    await test('Case 19: 不跟随越界符号链接', async () => {
        const result = await search({
            query: 'BLOCKED_OUTSIDE',
        });

        assert.equal(result.matches.length, 0);
    });

    await test('Case 20: 不递归搜索内部文件链接', async () => {
        const result = await search({
            query: 'AbortSignal',
        });

        assert.equal(result.matches.length, 1);

        assert.equal(
            result.matches[0]?.path,
            join('src', 'core', 'agent.ts')
        );
    });

    // ==========================
    // 五、路径安全
    // ==========================

    await test('Case 21: 拒绝 src 之外的路径', async () => {
        await assert.rejects(
            search({
                query: 'SEARCH_MARKER',
                path: 'private',
            }),
            /outside the allowed root/
        );
    });

    await test('Case 22: 拒绝路径穿越', async () => {
        await assert.rejects(
            search({
                query: 'SEARCH_MARKER',
                path: 'src/../private',
            }),
            /outside the allowed root/
        );
    });

    await test('Case 23: 拒绝绝对路径', async () => {
        await assert.rejects(
            search({
                query: 'SEARCH_MARKER',
                path: join(root, 'src'),
            }),
            /Absolute paths/
        );
    });

    await test('Case 24: 拒绝越界目录符号链接', async () => {
        await assert.rejects(
            search({
                query: 'SEARCH_MARKER',
                path: 'src/outside-dir',
            }),
            /outside the allowed root/
        );
    });

    await test('Case 25: 拒绝非目录路径', async () => {
        await assert.rejects(
            search({
                query: 'SEARCH_MARKER',
                path: 'src/core/agent.ts',
            }),
            /directory/i
        );
    });

    await test('Case 26: 拒绝不存在的目录', async () => {
        await assert.rejects(
            search({
                query: 'SEARCH_MARKER',
                path: 'src/not-found',
            })
        );
    });

    // ==========================
    // 六、Schema 与取消机制
    // ==========================

    await test('Case 27: 拒绝非法工具参数', async () => {
        await assert.rejects(
            search({
                query: '',
            })
        );

        await assert.rejects(
            search({
                query: 'hello',
                maxResults: 101,
            })
        );

        await assert.rejects(
            search({
                query: 'hello',
                follow: true,
            })
        );
    });

    await test('Case 28: 保留预取消原因', async () => {
        const controller = new AbortController();
        const reason = new Error('Task cancelled');

        controller.abort(reason);

        await assert.rejects(
            search({
                query: 'SEARCH_MARKER',
            }, controller.signal),
            (error: unknown) => error === reason
        );
    });

    await test('Case 29: 执行中取消', async () => {
        const controller = new AbortController();
        const reason = new Error('User cancelled');

        const task = search({
            query: 'SEARCH_MARKER',
        }, controller.signal);

        controller.abort(reason);

        await assert.rejects(
            task,
            (error: unknown) => error === reason
        );
    });

    // ==========================
    // 七、ToolRegistry 集成
    // ==========================

    await test('Case 30: 正确注册工具', () => {
        const registry = new ToolRegistry();

        registry.register(searchCodeTool);

        assert.equal(
            registry.get('search_code'),
            searchCodeTool
        );

        assert.ok(
            registry.getSchemas().some(
                schema =>
                    schema.type === 'function' &&
                    schema.function.name === 'search_code'
            )
        );
    });

    await test('Case 31: 通过 Registry 执行搜索', async () => {
        const registry = new ToolRegistry();

        registry.register(searchCodeTool);

        const result = await registry.execute(
            'search_code',
            { query: 'AbortSignal' }
        );

        assert.deepEqual(result, {
            matches: [{
                path: join('src', 'core', 'agent.ts'),
                line: 2,
                text: '    signal?: AbortSignal;',
            }],
            truncated: false,
        });
    });

} finally {
    // 必须先恢复 cwd，再删除临时目录
    process.chdir(originalCwd);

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
