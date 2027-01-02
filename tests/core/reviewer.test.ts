import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { displayReview, ReviewBatch } from '../../src/cli/review.js';
import { LLMClient } from '../../src/core/llm.js';
import { reviewFiles } from '../../src/core/reviewer.js';

let root: string;
const path = 'Discount.ts';
const source = 'export function discount(price: number, rate: number) {\n  return price * (1 + rate);\n}\n';
const finding = { path, line: 2, evidence: '1 + rate', issue: '价格 100、折扣 0.2 得到 120，应为 80。' };
const answer = (findings: unknown[]): ChatCompletionMessage => ({
    role: 'assistant', refusal: null, content: JSON.stringify({ findings }),
});
function tools(...calls: [string, object][]): ChatCompletionMessage {
    return { role: 'assistant', content: null, refusal: null,
        tool_calls: calls.map(([name, args], i) => ({
            type: 'function', id: 'call' + i, function: { name, arguments: JSON.stringify(args) },
        })) };
}
function setup() {
    const llm = new LLMClient({ apiKey: 'mock', model: 'mock', baseURL: 'https://example.invalid' });
    const mock = vi.spyOn(llm, 'complete').mockRejectedValue(new Error('Unexpected model call'));
    return { llm, mock };
}

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'review-')));
    await writeFile(join(root, path), source);
});
afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
});

it('以独立上下文读取带缺陷的代码，核对行号、证据及实际读取结果', async () => {
    const { llm, mock } = setup();
    mock.mockResolvedValueOnce(tools(['read_file', { path }])).mockResolvedValueOnce(answer([finding]));
    const report = await reviewFiles(llm, { root }, [{ path, diff: '+  return price * (1 + rate);' }]);
    expect(report).toEqual({ findings: [finding], partial: false });
    const first = mock.mock.calls[0]?.[0];
    expect(first?.messages.map(m => m.role)).toEqual(['system', 'user']);
    expect(first?.tools?.map(t => t.type === 'function' && t.function.name)).toEqual(['read_file']);
    const evidence = mock.mock.calls[1]?.[0].messages.find(m => m.role === 'tool');
    expect(JSON.parse(String(evidence?.content)).data.lines[1]).toEqual({ line: 2, text: '  return price * (1 + rate);' });
});

it('即使模型直接构造写入、委托、发现和 MCP 请求也不能执行，目标外文件不可读', async () => {
    const { llm, mock } = setup();
    await writeFile(join(root, 'extra.ts'), 'outside-scope');
    mock.mockResolvedValueOnce(tools(
        ['create_file', { fileName: 'bad.ts', content: 'bad' }],
        ['edit_file', { fileName: path, oldString: 'price', newString: 'bad' }],
        ['review_files', { task: 'write' }], ['search_tools', { query: 'write' }],
        ['mcp_demo_write', {}], ['read_file', { path: 'extra.ts' }], ['read_file', { path }],
    )).mockResolvedValueOnce(answer([]));
    await reviewFiles(llm, { root }, [{ path }]);
    const replies = mock.mock.calls[1]?.[0].messages.filter(m => m.role === 'tool') ?? [];
    expect(replies.map(m => JSON.parse(String(m.content)).success)).toEqual([false, false, false, false, false, false, true]);
    expect(JSON.stringify(replies)).not.toContain('outside-scope');
    expect(await readFile(join(root, path), 'utf8')).toBe(source);
    expect((await readdir(root)).sort()).toEqual([path, 'extra.ts']);
});

it.each([{ line: 1 }, { evidence: 'fake' }, { path: 'other.ts' }])('拒绝不匹配的引用 %j', async mismatch => {
    const { llm, mock } = setup();
    mock.mockResolvedValueOnce(tools(['read_file', { path }]))
        .mockResolvedValueOnce(answer([{ ...finding, ...mismatch }]));
    await expect(reviewFiles(llm, { root }, [{ path }])).rejects.toThrow('引用');
});

it('未读取目标不能宣告通过，部分阅读明确标记', async () => {
    const { llm, mock } = setup();
    mock.mockResolvedValueOnce(answer([]))
        .mockResolvedValueOnce(tools(['read_file', { path, startLine: 2 }])).mockResolvedValueOnce(answer([]));
    await expect(reviewFiles(llm, { root }, [{ path }])).rejects.toThrow('未读取');
    expect((await reviewFiles(llm, { root }, [{ path }])).partial).toBe(true);
});

it('取消、越界路径和空目标不发起请求，审查中改动使结论失效', async () => {
    const { llm, mock } = setup();
    await displayReview(llm, { root }, [], new AbortController().signal);
    await expect(reviewFiles(llm, { root }, [{ path }], AbortSignal.abort())).rejects.toThrow();
    await expect(reviewFiles(llm, { root }, [{ path: '../outside.ts' }])).rejects.toThrow();
    expect(mock).not.toHaveBeenCalled();
    mock.mockResolvedValueOnce(tools(['read_file', { path }])).mockImplementationOnce(async () => {
        await writeFile(join(root, path), 'changed');
        return answer([finding]);
    });
    await expect(reviewFiles(llm, { root }, [{ path }])).rejects.toThrow('已变化');
});

it('审批不等于成功，失败、拒绝和直接工具不进入批次，同一文件只审一次', () => {
    const batch = new ReviewBatch({ root });
    batch.track({ taskId: 't', requestId: 'r', pendingApprovalList:
        ['fail', 'deny', 'ok', 'again'].map(toolCallId => ({
            toolCallId, toolName: 'create_file', canonicalArgs: '{}', fingerprint: 'a'.repeat(64),
            snapshot: { absolutePath: join(root, toolCallId === 'again' ? 'ok' : toolCallId) },
        })) });
    expect(batch.targets()).toEqual([]);
    const event = { type: 'tool_end', source: 'approved', toolName: 'create_file', iteration: 1, durationMs: 2, success: true } as const;
    batch.record({ ...event, toolCallId: 'fail', success: false });
    batch.record({ ...event, toolCallId: 'deny', source: 'direct' });
    batch.record({ ...event, toolCallId: 'ok' });
    batch.record({ ...event, toolCallId: 'again' });
    expect(batch.targets().map(t => t.path)).toEqual(['ok']);
});
