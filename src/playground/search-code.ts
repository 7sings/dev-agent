
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import {
    searchCodeParameters,
    buildRipgrepArgs,
} from '../tools/search-code';

let passed = 0;
let failed = 0;

const start = performance.now();

function test(name: string, fn: () => void): void {
    try {
        fn();
        passed++;
        console.log(`✅ ${name}`);
    } catch (error) {
        failed++;
        console.error(`❌ ${name}`);
        console.error(error);
    }
}

console.log('\n🧪 Search Code Playground Tests\n');

// ============================
// 一、Schema 参数校验
// ============================

test('Case 1: 默认参数正确填充', () => {
    const result = searchCodeParameters.parse({
        query: 'AbortSignal',
    });

    assert.deepEqual(result, {
        query: 'AbortSignal',
        path: 'src',
        ignoreCase: false,
        maxResults: 30,
    });
});

test('Case 2: 拒绝空白 query', () => {
    for (const query of ['', ' ', '\t']) {
        assert.equal(
            searchCodeParameters.safeParse({ query }).success,
            false
        );
    }
});

test('Case 3: query 长度边界', () => {
    assert.equal(
        searchCodeParameters.safeParse({
            query: 'a'.repeat(200),
        }).success,
        true
    );

    assert.equal(
        searchCodeParameters.safeParse({
            query: 'a'.repeat(201),
        }).success,
        false
    );
});

test('Case 4: 拒绝 NUL、换行和回车', () => {
    for (const query of [
        'hello\0world',
        'hello\nworld',
        'hello\rworld',
        'hello\n',
        'hello\r',
    ]) {
        assert.equal(
            searchCodeParameters.safeParse({ query }).success,
            false,
            `Should reject: ${JSON.stringify(query)}`
        );
    }
});

test('Case 5: 拒绝非法 path', () => {
    for (const path of ['', ' ', 'src\0core', 123]) {
        assert.equal(
            searchCodeParameters.safeParse({
                query: 'hello',
                path,
            }).success,
            false
        );
    }
});

test('Case 6: maxResults 合法边界', () => {
    for (const maxResults of [1, 30, 100]) {
        assert.equal(
            searchCodeParameters.safeParse({
                query: 'hello',
                maxResults,
            }).success,
            true
        );
    }
});

test('Case 7: 拒绝非法 maxResults', () => {
    for (const maxResults of [
        0, -1, 101, 1.5, NaN, Infinity, '30',
    ]) {
        assert.equal(
            searchCodeParameters.safeParse({
                query: 'hello',
                maxResults,
            }).success,
            false
        );
    }
});

test('Case 8: 拒绝非法 ignoreCase', () => {
    for (const ignoreCase of ['true', 1, null]) {
        assert.equal(
            searchCodeParameters.safeParse({
                query: 'hello',
                ignoreCase,
            }).success,
            false
        );
    }
});

test('Case 9: 拒绝未知参数', () => {
    assert.equal(
        searchCodeParameters.safeParse({
            query: 'hello',
            regex: true,
            follow: true,
        }).success,
        false
    );
});

// ============================
// 二、ripgrep 参数构造
// ============================

const safePath = '/project/src';

function build(input: unknown): string[] {
    return buildRipgrepArgs(
        searchCodeParameters.parse(input),
        safePath
    );
}

test('Case 10: 固定参数完整', () => {
    const args = build({ query: 'hello' });

    for (const flag of [
        '--json',
        '--fixed-strings',
        '--no-config',
        '--no-follow',
        '--max-filesize=64K',
    ]) {
        assert.ok(
            args.includes(flag),
            `Missing flag: ${flag}`
        );
    }
});

test('Case 11: ignoreCase 正确转换', () => {
    assert.ok(
        build({
            query: 'hello',
            ignoreCase: true,
        }).includes('--ignore-case')
    );

    assert.ok(
        !build({
            query: 'hello',
            ignoreCase: false,
        }).includes('--ignore-case')
    );
});

test('Case 12: 扩展名白名单正确', () => {
    const args = build({ query: 'hello' });

    const glob = '*.{ts,tsx,js,jsx,json,md}';
    const index = args.indexOf(glob);

    assert.ok(index > 0);
    assert.equal(args[index - 1], '--iglob');
});

test('Case 13: 敏感文件黑名单正确', () => {
    const args = build({ query: 'hello' });

    for (const name of [
        'credentials.json',
        'secrets.json',
        'service-account.json',
        '.env',
        '.env.*',
    ]) {
        const index = args.indexOf(`!${name}`);

        assert.ok(index > 0, `Missing exclusion: ${name}`);
        assert.equal(args[index - 1], '--iglob');
    }
});

test('Case 14: 黑名单位于白名单之后', () => {
    const args = build({ query: 'hello' });

    const includeIndex = args.indexOf(
        '*.{ts,tsx,js,jsx,json,md}'
    );

    const excludeIndex = args.indexOf('!secrets.json');

    assert.ok(includeIndex >= 0);
    assert.ok(excludeIndex > includeIndex);
});

test('Case 15: 参数注入防御', () => {
    for (const query of [
        '--help',
        '--version',
        '--follow',
        '-g',
        '-',
    ]) {
        assert.deepEqual(
            build({ query }).slice(-3),
            ['--', query, safePath]
        );
    }
});

test('Case 16: 保留关键词原始内容', () => {
    for (const query of [
        'hello world',
        'a.b',
        '[abc]',
        '"hello"',
        '*.ts',
        '中文搜索',
        ' hello ',
    ]) {
        assert.deepEqual(
            build({ query }).slice(-3),
            ['--', query, safePath]
        );
    }
});

test('Case 17: 不修改输入参数', () => {
    const args = searchCodeParameters.parse({
        query: 'hello',
        ignoreCase: true,
    });

    const snapshot = { ...args };

    buildRipgrepArgs(args, safePath);

    assert.deepEqual(args, snapshot);
});

// ============================
// 测试报告
// ============================

const total = passed + failed;
const elapsed = performance.now() - start;

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${total}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${elapsed.toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
