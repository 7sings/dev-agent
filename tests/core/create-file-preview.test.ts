import { expect, it } from 'vitest';
import { CreateFilePreview } from '../../src/cli/create-file-preview.js';
import type { ToolCallDelta } from '../../src/core/stream-accumulator.js';

function setup() {
    const preview = new CreateFilePreview();
    const send = (argumentsDelta: string, fields: Partial<ToolCallDelta> = {}, attempt = 1, iteration = 1) =>
        preview.append({ type: 'tool_call_delta', iteration, attempt,
            delta: { index: 0, argumentsDelta, ...fields } });
    return { send, preview };
}
const a = { toolName: 'create_file', toolCallId: 'a' };
const b = { ...a, index: 1, toolCallId: 'b' };

it('结束引号前返回首行，后续只返回增量', () => {
    const { send } = setup();
    expect(send('{"content":"first\\n', a)).toBe('first\n');
    expect(send('next')).toBe('next');
    expect(send('","fileName":"a.ts"}')).toBe('');
});

it('每个切分位置、逐字符和整包均与完整解析一致', () => {
    const raw = String.raw`{"fileName":"a.ts","con\u0074ent":"a\\b\"c\n\t\u4E2D\uD83D\uDE00🚀"}`;
    const expected = JSON.parse(raw).content;
    for (let i = 0; i <= raw.length; i++) {
        const { send } = setup();
        const first = send(raw.slice(0, i), a);
        expect(first).not.toMatch(/[\uD800-\uDBFF]$/);
        expect(first + send(raw.slice(i))).toBe(expected);
    }
    const { send } = setup();
    expect(raw.split('').map((c, i) => send(c, i === 0 ? a : {})).join('')).toBe(expected);
});

it('仅选择顶层字符串，忽略嵌套同名键和非字符串值', () => {
    for (const value of ['false', 'null', '12', '["hidden"]', '{"content":"hidden"}']) {
        expect(setup().send('{"content":' + value + '}', a)).toBe('');
    }
    expect(setup().send('{"meta":[{"content":"hidden"}],"content":"ok"}', a)).toBe('ok');
});

it('工具名称和 ID 均到达才补发，忽略其他工具', () => {
    const { send } = setup();
    expect(send('{"content":"hello')).toBe('');
    expect(send('!', { toolName: 'create_file' })).toBe('');
    expect(send('', { toolCallId: 'a' })).toBe('hello!');
    expect(send('"}')).toBe('');
    expect(send('{"content":"ignore"}', { ...b, toolName: 'edit_file' })).toBe('');
});

it('两个调用交错时不共享转义状态', () => {
    const { send } = setup();
    expect(send('{"content":"a\\', a)).toBe('a');
    expect(send('{"content":"b\\u4', b)).toBe('b');
    expect(send('n"}')).toBe('\n');
    expect(send('E2D"}', { index: 1 })).toBe('中');
});

it('重试、新一轮模型调用和显式清理均丢弃旧状态', () => {
    const { send, preview } = setup();
    expect(send('{"content":"old', a)).toBe('old');
    expect(send('{"content":"retry"}', a, 2)).toBe('retry');
    expect(send('{"content":"next"}', a, 2, 2)).toBe('next');
    preview.reset();
    expect(send('{"content":"reset"}', a, 2, 2)).toBe('reset');
});

it('解析异常和重复键只停用出错的调用', () => {
    for (const raw of ['{"content":]}', '{"content":"a","content":"b"}']) {
        const { send } = setup();
        expect(send(raw, a)).toBe('');
        expect(send('{"content":"bad"}', a)).toBe('');
        expect(send('{"content":"good"}', b)).toBe('good');
    }
});
