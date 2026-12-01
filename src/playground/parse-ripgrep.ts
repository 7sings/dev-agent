
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { resolve, join } from 'node:path';

import { parseRipgrepOutput } from '../tools/search-code';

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

// ============================
// 测试数据构造工具
// ============================

function match(
    text: string,
    line = 1,
    path = 'src/core/agent.ts'
): string {
    return JSON.stringify({
        type: 'match',
        data: {
            path: { text: path },
            lines: { text },
            line_number: line,
            absolute_offset: 0,
            submatches: [],
        },
    });
}

function event(type: string): string {
    return JSON.stringify({
        type,
        data: {},
    });
}

function jsonLines(...lines: string[]): string {
    return lines.join('\n') + '\n';
}

console.log('\n🧪 Ripgrep Parser Tests\n');

// ============================
// 一、基础解析
// ============================

test('Case 1: 解析单条 match', () => {
    const result = parseRipgrepOutput(
        match('const a = 1;\n', 10),
        30
    );

    assert.deepEqual(result, {
        matches: [
            {
                path: join('src', 'core', 'agent.ts'),
                line: 10,
                text: 'const a = 1;',
            },
        ],
        truncated: false,
    });
});

test('Case 2: 解析多个文件的匹配结果', () => {
    const result = parseRipgrepOutput(
        jsonLines(
            match('hello\n', 1, 'src/a.ts'),
            match('world\n', 2, 'src/b.ts')
        ),
        30
    );

    assert.equal(result.matches.length, 2);
    assert.equal(result.matches[0]?.path, join('src', 'a.ts'));
    assert.equal(result.matches[1]?.path, join('src', 'b.ts'));
    assert.equal(result.truncated, false);
});

test('Case 3: 忽略非 match 事件', () => {
    const result = parseRipgrepOutput(
        jsonLines(
            event('begin'),
            match('hello\n'),
            event('context'),
            event('end'),
            event('summary')
        ),
        30
    );

    assert.equal(result.matches.length, 1);
    assert.equal(result.matches[0]?.text, 'hello');
});

test('Case 4: 空输出返回空结果', () => {
    assert.deepEqual(
        parseRipgrepOutput('', 30),
        {
            matches: [],
            truncated: false,
        }
    );
});

test('Case 5: 跳过空白行', () => {
    const result = parseRipgrepOutput(
        jsonLines(
            '',
            '   ',
            '\t',
            match('hello world\n'),
            ''
        ),
        30
    );

    assert.equal(result.matches.length, 1);
    assert.equal(result.matches[0]?.text, 'hello world');
});

test('Case 6: 只有 summary 时返回空结果', () => {
    assert.deepEqual(
        parseRipgrepOutput(event('summary'), 30),
        {
            matches: [],
            truncated: false,
        }
    );
});

// ============================
// 二、文本格式和路径
// ============================

test('Case 7: 保留代码缩进与尾部空格', () => {
    const text = '    const a = 1;  ';

    const result = parseRipgrepOutput(
        match(text + '\n'),
        30
    );

    assert.equal(result.matches[0]?.text, text);
});

test('Case 8: 正确处理中文和 Emoji', () => {
    const text = '    // 你好，Agent 🚀';

    const result = parseRipgrepOutput(
        match(text + '\n'),
        30
    );

    assert.equal(result.matches[0]?.text, text);
});

test('Case 9: 移除 CRLF 行结束符', () => {
    const result = parseRipgrepOutput(
        match('hello\r\n'),
        30
    );

    assert.equal(result.matches[0]?.text, 'hello');
});

test('Case 10: 支持没有换行符的代码行', () => {
    const result = parseRipgrepOutput(
        match('hello'),
        30
    );

    assert.equal(result.matches[0]?.text, 'hello');
});

test('Case 11: 支持空文本', () => {
    const result = parseRipgrepOutput(
        match(''),
        30
    );

    assert.equal(result.matches[0]?.text, '');
});

test('Case 12: 绝对路径转换为相对路径', () => {
    const absolutePath = resolve(
        process.cwd(),
        'src/core/agent.ts'
    );

    const result = parseRipgrepOutput(
        match('hello', 1, absolutePath),
        30
    );

    assert.equal(
        result.matches[0]?.path,
        join('src', 'core', 'agent.ts')
    );
});

// ============================
// 三、全局结果数量限制
// ============================

function createMatches(count: number): string {
    return jsonLines(
        ...Array.from(
            { length: count },
            (_, i) => match(`line ${i + 1}\n`, i + 1)
        )
    );
}

test('Case 13: 未达到 maxResults', () => {
    const result = parseRipgrepOutput(
        createMatches(2),
        3
    );

    assert.equal(result.matches.length, 2);
    assert.equal(result.truncated, false);
});

test('Case 14: 恰好达到 maxResults', () => {
    const result = parseRipgrepOutput(
        createMatches(3),
        3
    );

    assert.equal(result.matches.length, 3);
    assert.equal(result.truncated, false);
});

test('Case 15: 超出 maxResults', () => {
    const result = parseRipgrepOutput(
        createMatches(4),
        3
    );

    assert.equal(result.matches.length, 3);
    assert.equal(result.truncated, true);

    assert.deepEqual(
        result.matches.map(item => item.line),
        [1, 2, 3]
    );
});

test('Case 16: 非 match 事件不占用结果预算', () => {
    const result = parseRipgrepOutput(
        jsonLines(
            event('begin'),
            match('hello'),
            event('end'),
            event('summary')
        ),
        1
    );

    assert.equal(result.matches.length, 1);
    assert.equal(result.truncated, false);
});

test('Case 17: maxResults 最大合法值', () => {
    const result = parseRipgrepOutput(
        createMatches(101),
        100
    );

    assert.equal(result.matches.length, 100);
    assert.equal(result.truncated, true);
});

// ============================
// 四、非法 JSON 与异常数据
// ============================

test('Case 18: 拒绝非法 JSON', () => {
    assert.throws(
        () => parseRipgrepOutput('{invalid json}', 30),
        SyntaxError
    );
});

test('Case 19: 拒绝缺少 data 的 match', () => {
    assert.throws(() =>
        parseRipgrepOutput(
            JSON.stringify({ type: 'match' }),
            30
        )
    );
});

test('Case 20: 拒绝非法行号', () => {
    for (const line of [
        0,
        -1,
        1.5,
        Number.MAX_SAFE_INTEGER + 1,
    ]) {
        assert.throws(
            () => parseRipgrepOutput(match('hello', line), 30),
            `Should reject line: ${line}`
        );
    }
});

test('Case 21: 拒绝空路径', () => {
    assert.throws(() =>
        parseRipgrepOutput(
            match('hello', 1, ''),
            30
        )
    );
});

test('Case 22: 拒绝非字符串 text', () => {
    const input = JSON.stringify({
        type: 'match',
        data: {
            path: { text: 'src/a.ts' },
            lines: { text: 123 },
            line_number: 1,
        },
    });

    assert.throws(() =>
        parseRipgrepOutput(input, 30)
    );
});

test('Case 23: 拒绝不支持的 Base64 内容', () => {
    const input = JSON.stringify({
        type: 'match',
        data: {
            path: { text: 'src/a.ts' },
            lines: { bytes: 'aGVsbG8=' },
            line_number: 1,
        },
    });

    assert.throws(() =>
        parseRipgrepOutput(input, 30)
    );
});

test('Case 24: 拒绝不支持的 Base64 路径', () => {
    const input = JSON.stringify({
        type: 'match',
        data: {
            path: { bytes: 'YWJj' },
            lines: { text: 'hello' },
            line_number: 1,
        },
    });

    assert.throws(() =>
        parseRipgrepOutput(input, 30)
    );
});

test('Case 25: 达到上限后仍校验下一条 match', () => {
    const input = jsonLines(
        match('hello'),
        JSON.stringify({
            type: 'match',
            data: {},
        })
    );

    assert.throws(() =>
        parseRipgrepOutput(input, 1)
    );
});

test('Case 26: 拒绝非法 maxResults', () => {
    for (const value of [
        0,
        -1,
        101,
        1.5,
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1,
    ]) {
        assert.throws(
            () => parseRipgrepOutput('', value),
            /Invalid maxResults/
        );
    }
});

// ============================
// 测试报告
// ============================

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${passed + failed}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
