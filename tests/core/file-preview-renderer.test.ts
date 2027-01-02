import { stripVTControlCharacters as plain } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { createFilePreviewRenderer } from '../../src/cli/file-preview-renderer.js';

afterEach(() => vi.unstubAllEnvs());

async function setup(color = false) {
    const files = await createFilePreviewRenderer({ isTTY: color, columns: 80, getColorDepth: () => 24 });
    function send(argumentsDelta: string, index = 0, attempt = 1, toolName = 'create_file') {
        return files.handle({ type: 'tool_call_delta', iteration: 1, attempt,
            delta: { index, toolName, toolCallId: String(index), argumentsDelta } });
    }
    return { files, send };
}

it('按完整行高亮，保留没有换行的末行', async () => {
    vi.stubEnv('NO_COLOR', undefined);
    vi.stubEnv('TERM', 'xterm-256color');
    const { send } = await setup(true);
    expect(send('{"fileName":"a.ts","content":"const ')).toBe('');
    const first = send('x = 1;\\nlast');
    expect(first).toContain('\x1b[');
    expect(plain(first)).toBe('[生成中，尚未写入] a.ts\n  │ const x = 1;\n');
    expect(plain(send(' line"}'))).toBe('  │ last line\n');
});

it('文件名和代码转义控制字符，内容先到时使用编号', async () => {
    const { send } = await setup();
    expect(send('{"fileName":"evil\\n\\u001b.ts","content":"\\u001b[2J\\n'))
        .toBe('[生成中，尚未写入] evil\\n\\x1b.ts\n  │ \\x1b[2J\n');
    expect(send('"}')).toBe('');
    expect(send('{"content":"hello\\n', 1)).toContain('文件 #2\n  │ hello\n');
    expect(send('","fileName":"b.ts"}', 1)).toBe('');
});

it('整包、空文件和编辑不额外输出预览', async () => {
    const { send } = await setup();
    expect(send('{"content":"all\\n"}')).toBe('');
    expect(send('{"content":"', 1)).toBe('');
    expect(send('"}', 1)).toBe('');
    expect(send('{"content":"edit\\n', 2, 1, 'edit_file')).toBe('');
});

it('重试丢弃旧半行和队列，即使下一次没有工具调用', async () => {
    const { files, send } = await setup();
    expect(send('{"content":"old\\ntail')).toContain('old');
    expect(send('{"content":"queued\\n', 1)).toBe('');
    expect(files.handle({ type: 'model_retry', iteration: 1, attempt: 2 })).toContain('失效');
    expect(files.handle({ type: 'model_end', iteration: 1, hasToolCalls: false })).toBe('');
    expect(send('{"content":"new\\n', 0, 2)).toBe('[生成中，尚未写入] 文件 #1\n  │ new\n');
});

it('取消或失败只标记已输出的预览，不补打剩余内容', async () => {
    const { files, send } = await setup();
    send('{"content":"shown\\nunfinished');
    send('{"content":"hidden', 1);
    expect(files.discard()).toBe('[预览已失效，尚未写入]\n');
    expect(files.discard()).toBe('');
    expect(send('{"content":"new\\n', 1)).toContain('new');
});

it('队首解析失败时继续展示已排队文件', async () => {
    const { send } = await setup();
    send('{"content":"first\\n');
    send('{"content":"second', 1);
    expect(send('"}', 1)).toBe('');
    expect(send('"}!')).toContain('文件 #2\n  │ second\n');
});

it('只记录完整流式展示过的调用，供审批阶段省略正文', async () => {
    const { files, send } = await setup();
    send('{"fileName":"a.ts","content":"a\\n');
    expect(files.isStreamed('0')).toBe(false);
    send('"}');
    send('{"content":"all\\n"}', 1);
    expect(files.handle({ type: 'model_end', iteration: 1, hasToolCalls: true })).toBe('');
    expect([files.isStreamed('0'), files.isStreamed('1')]).toEqual([true, false]);
    files.handle({ type: 'model_start', iteration: 2 });
    expect(files.isStreamed('0')).toBe(false);
});

it('预览失效时不再视为已展示，审批回退到正文预览', async () => {
    const { files, send } = await setup();
    send('{"content":"a\\n"');
    send('}');
    send('{"content":"partial\\n', 1);
    expect(files.handle({ type: 'model_end', iteration: 1, hasToolCalls: true })).toContain('失效');
    expect([files.isStreamed('0'), files.isStreamed('1')]).toEqual([false, false]);
});
