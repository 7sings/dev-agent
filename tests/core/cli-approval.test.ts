import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import { askApproval, askApprovals, escapeTerminalField, escapeTerminalText, formatApproval } from '../../src/cli/approval.js';
import { createEditDiff } from '../../src/utils/create-edit-diff.js';
import type { ApprovalRequest, ApprovalResponse } from '../../src/core/approval.js';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import { ChatSession } from '../../src/core/session.js';
import { createBuiltinRegistry } from '../../src/tools/builtins.js';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
    vi.restoreAllMocks();
    for (const cleanup of cleanups.splice(0)) await cleanup();
});

function snapshot(content: string) {
    return {
        toolName: 'create_file' as const, toolCallId: 'a', fingerprint: 'a'.repeat(64),
        canonicalArgs: JSON.stringify({ fileName: 'a.ts', content }),
        snapshot: { absolutePath: '/tmp/a.ts' },
    };
}

function reply(request: ApprovalRequest): ApprovalResponse {
    return {
        taskId: request.taskId, requestId: request.requestId,
        decisions: request.pendingApprovalList.map(({ toolCallId, fingerprint }) => ({
            toolCallId, fingerprint, decision: 'approved',
        })),
    };
}

const done: ChatCompletionMessage = { role: 'assistant', content: 'done', refusal: null };
function calls(...ids: string[]): ChatCompletionMessage {
    return {
        ...done, content: null,
        tool_calls: ids.map(id => ({
            id, type: 'function',
            function: id === 'read'
                ? { name: 'read_file', arguments: JSON.stringify({ path: 'src/index.ts', limit: 1 }) }
                : { name: 'create_file', arguments: JSON.stringify({ fileName: id + '.ts', content: id }) },
        })),
    };
}

async function setup(...steps: (ChatCompletionMessage | Error)[]) {
    const root = await mkdtemp(join(tmpdir(), 'cli-hitl-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const llm = new LLMClient({ apiKey: 'mock', model: 'mock', baseURL: 'https://example.invalid' });
    const complete = vi.spyOn(llm, 'complete').mockRejectedValue(new Error('Unexpected model call'));
    for (const step of steps) {
        if (step instanceof Error) complete.mockRejectedValueOnce(step);
        else complete.mockResolvedValueOnce(step);
    }
    const { registry } = createBuiltinRegistry(root);
    const read = registry.get('read_file');
    if (!read) throw new Error('Missing read_file');
    const reads = vi.spyOn(read, 'execute');
    const agent = new GraphAgentRuntime(llm, registry, undefined, root);
    const session = new ChatSession(llm, 'system', agent);
    const before = session.getHistory();
    const controller = new AbortController();
    const signal = controller.signal;
    const resume = vi.spyOn(agent, 'resume');
    const realCancel = agent.cancelTask.bind(agent);
    const cancel = vi.spyOn(agent, 'cancelTask');
    const saver = agent['checkpointer'];
    const remove = saver.deleteThread.bind(saver);
    const deleted = vi.spyOn(saver, 'deleteThread');
    async function released(id = deleted.mock.calls[0]?.[0]) {
        if (!id) throw new Error('No task was released');
        expect(agent['taskConfigs'].has(id)).toBe(false);
        expect(agent['resumingTasks'].has(id)).toBe(false);
        expect(await saver.getTuple({ configurable: { thread_id: id } })).toBeUndefined();
    }
    return { root, reads, agent, session, before, controller, signal, resume, cancel, realCancel, remove, deleted, released };
}

// 每次发出问题后再注入按键，避免提前写入下一题的答案。
function terminal(controller: AbortController, ...keys: string[]) {
    const input = new PassThrough();
    const rl = createInterface({ input, output: new PassThrough(), terminal: true });
    cleanups.push(() => rl.close());
    rl.on('SIGINT', () => controller.abort(new Error('Task cancelled')));
    let output = '';
    vi.spyOn(stdout, 'write').mockImplementation(chunk => {
        output += String(chunk);
        return true;
    });
    const question = rl.question.bind(rl);
    vi.spyOn(rl, 'question').mockImplementation((prompt, options) => {
        const key = keys.shift();
        if (key === undefined) throw new Error('Unexpected question');
        const pending = question(prompt, options ?? {});
        queueMicrotask(() => input.write(key === '\x03' ? key : key + '\r'));
        return pending;
    });
    return { rl, output: () => output };
}

describe('审批展示', () => {
    it('保留正常正文，转义终端控制字符和双向控制字符', () => {
        expect(escapeTerminalText('中文😀\n\t\x1b[31m\r\x7f\x9b\u202e'))
            .toBe('中文😀\n\t\\x1b[31m\\x0d\\x7f\\x9b\\u202e');
    });

    it('路径和工具名单行显示，UTF-8 大小使用原始正文', () => {
        const text = formatApproval({ ...snapshot('中😀\r'), snapshot: { absolutePath: '/a\nSize: 0' } });
        expect(escapeTerminalField('x\ty')).toBe('x\\ty');
        expect(text).toContain('Tool: create_file\nPath: /a\\nSize: 0\nSize: 8 bytes');
        expect(text).toContain('中😀\\x0d');
    });

    it('按码点截断超长单行，不切断 Emoji', () => {
        const line = '😀'.repeat(200);
        expect(formatApproval(snapshot(line))).not.toContain('truncated');
        const approval = snapshot(line + '尾');
        expect(formatApproval(approval)).toContain(line + '...');
        expect(formatApproval(approval)).toContain('truncated');
        expect(formatApproval(approval, 'full')).toContain(line + '尾');
    });

    it('第 21 行只在查看全文时出现', () => {
        const twenty = Array(20).fill('abc').join('\n');
        expect(formatApproval(snapshot(twenty))).not.toContain('truncated');
        const approval = snapshot(twenty + '\nEND');
        expect(formatApproval(approval)).not.toContain('END');
        expect(formatApproval(approval, 'full')).toContain('END');
    });

    it('正文已流式预览的 create_file 只展示摘要，不重复输出正文', () => {
        const approval = snapshot(Array(30).fill('BODY_LINE').join('\n') + '\n');
        for (const mode of ['preview', 'full'] as const) {
            const text = formatApproval(approval, mode, { streamed: true });
            expect(text).toContain('Path: /tmp/a.ts\nSize: 300 bytes\nLines: 30');
            expect(text).not.toContain('BODY_LINE');
            expect(text).not.toContain('truncated');
        }
        expect(formatApproval(snapshot(''), 'preview', { streamed: true })).toContain('Note: 空文件');
        expect(formatApproval(snapshot('x'), 'preview', { streamed: true })).toContain('Note: 文件末尾无换行');
        expect(formatApproval(approval)).toContain('BODY_LINE');
    });
});

describe('CLI、Session 与 Graph 审批', () => {
    function report(fileName: string): ChatCompletionMessage {
        return { ...done, content: null, tool_calls: [{
            id: 'report', type: 'function',
            function: { name: 'create_file', arguments: JSON.stringify({ fileName, content: '# 测评报告' }) },
        }] };
    }

    it('中文文件名经过一次审批后写入，工具日志不重复打印全文', async () => {
        const name = '测评报告.md';
        const { root, session, resume } = await setup(report(name), done);
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        await session.sendWithTools('生成报告', { onApproval: async request => {
            expect(await readdir(root)).toEqual([]);
            return reply(request);
        } });
        expect(resume).toHaveBeenCalledTimes(1);
        expect(await readFile(join(root, name), 'utf8')).toBe('# 测评报告');
        expect(JSON.stringify(log.mock.calls)).not.toContain('# 测评报告');
    });

    it('无效路径在审批前给出可操作的原因，不泄露路径或正文', async () => {
        const { root, session, resume } = await setup(report('../测评报告.md'), done);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await session.sendWithTools('生成报告', { onApproval: async () => { throw new Error('unexpected'); } });
        expect(resume).not.toHaveBeenCalled();
        expect(await readdir(root)).toEqual([]);
        const result = session.getHistory().find(m => m.role === 'tool');
        expect(result?.content).toContain('fileName 无效');
        expect(result?.content).toContain('不要原样重试');
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('未进入审批'));
        const output = JSON.stringify([warn.mock.calls, result?.content]);
        expect(output).not.toContain(root);
        expect(output).not.toContain('测评报告');
    });


    it.each(['create_file', 'edit_file'] as const)('%s 未展示内容一次显示到末行，V 不重新打印', async toolName => {
        const content = 'const x = 1;\n'.repeat(25) + 'LAST_MARKER';
        const approval = toolName === 'create_file' ? snapshot(content) : {
            ...snapshot(content), toolName, snapshot: {
                absolutePath: '/tmp/a.ts', mode: 0o644, contentHash: 'b'.repeat(64),
                diff: createEditDiff('a.ts', 'old', content),
            },
        };
        const { rl, output } = terminal(new AbortController(), 'v', 'n');
        const result = await askApproval(approval, rl, undefined, { isStreamed: () => toolName === 'edit_file' });
        expect(result.decision).toBe('rejected');
        expect(output().match(/LAST_MARKER/g)).toHaveLength(1);
        expect(output()).not.toContain('truncated');
        expect(output()).toContain('请重新输入');
        expect(vi.mocked(rl.question).mock.calls.map(([prompt]) => prompt))
            .toEqual(['[y] 批准  [n] 拒绝 > ', '[y] 批准  [n] 拒绝 > ']);
    });

    it('一读两写，V 和非法输入不提交决定，最终只创建批准的文件', async () => {
        const { root, session, controller, signal, reads, resume, before, released } =
            await setup(calls('read', 'a', 'b'), done);
        const { rl, output } = terminal(controller, ' V ', '', '?', ' Y ', ' n ');
        const answer = await session.sendWithTools('task', {
            signal,
            onApproval: async (request, current) => {
                expect(current).toBe(signal);
                const response = await askApprovals(request, rl, current);
                expect(session.getHistory()).toEqual(before);
                expect(await readdir(root)).toEqual([]);
                return response;
            },
        });
        expect(answer).toBe('done');
        expect(output()).toContain('[1/2]');
        expect(output()).toContain('[2/2]');
        expect(output().match(/请重新输入/g)).toHaveLength(3);
        expect(output().split('a.ts')).toHaveLength(2);
        expect(rl.listenerCount('SIGINT')).toBe(1);
        expect(resume).toHaveBeenCalledTimes(1);
        expect(reads).toHaveBeenCalledTimes(1);
        expect(await readdir(root)).toEqual(['a.ts']);
        expect(await readFile(join(root, 'a.ts'), 'utf8')).toBe('a');
        const history = session.getHistory();
        expect(history.filter(m => m.role === 'user')).toHaveLength(1);
        const tools = history.filter(m => m.role === 'tool');
        expect(tools.map(m => m.tool_call_id)).toEqual(['read', 'a', 'b']);
        expect(tools.map(m => JSON.parse(String(m.content)).success)).toEqual([true, true, false]);
        await released();
    });

    it('已流式预览的 create_file 不支持 v，只展示摘要', async () => {
        const { root, session, controller, signal, released } = await setup(calls('a'), done);
        const { rl, output } = terminal(controller, 'v', 'y');
        await session.sendWithTools('task', {
            signal,
            onApproval: (request, s) => askApprovals(request, rl, s, { isStreamed: id => id === 'a' }),
        });
        const prompts = vi.mocked(rl.question).mock.calls.map(([prompt]) => prompt);
        expect(prompts).toEqual(['[y] 批准  [n] 拒绝 > ', '[y] 批准  [n] 拒绝 > ']);
        expect(output().match(/请重新输入/g)).toHaveLength(1);
        expect(output()).toContain('Lines: 1');
        expect(output()).not.toContain('Content');
        expect(await readdir(root)).toEqual(['a.ts']);
        await released();
    });

    it('第二项按 Ctrl+C，不提交第一项、不写历史，释放暂停任务', async () => {
        const { root, session, controller, signal, resume, cancel, before, released } =
            await setup(calls('a', 'b'));
        const { rl } = terminal(controller, 'y', '\x03');
        await expect(session.sendWithTools('task', {
            signal, onApproval: (request, s) => askApprovals(request, rl, s),
        })).rejects.toMatchObject({ name: 'AbortError' });
        expect(signal.aborted).toBe(true);
        expect(resume).not.toHaveBeenCalled();
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(session.getHistory()).toEqual(before);
        expect(await readdir(root)).toEqual([]);
        await released();
    });

    it('多轮暂停期间不提交历史，使用最新请求恢复', async () => {
        const { session, resume, before, released } = await setup(calls('a'), calls('b'), done);
        const requests: string[] = [];
        await session.sendWithTools('task', { onApproval: async request => {
            expect(session.getHistory()).toEqual(before);
            requests.push(request.requestId);
            return reply(request);
        } });
        expect(new Set(requests).size).toBe(2);
        expect(resume.mock.calls.map(([, response]) => response.requestId)).toEqual(requests);
        expect(session.getHistory().filter(m => m.role === 'user')).toHaveLength(1);
        await released();
    });

    it('另一任务的合法回复不能切换当前任务或清理另一任务', async () => {
        const { session, agent, before, root } = await setup(calls('a'), calls('b'));
        const other = await agent.start([{ role: 'user', content: 'other' }]);
        if (other.status !== 'interrupted') throw new Error('Expected interrupt');
        await expect(session.sendWithTools('task', {
            onApproval: async () => reply(other.approvalRequest),
        })).rejects.toThrow(/mismatch/i);
        expect(session.getHistory()).toEqual(before);
        expect(await readdir(root)).toEqual([]);
        expect([...agent['taskConfigs'].keys()]).toEqual([other.taskId]);
        await agent.cancelTask(other.taskId);
    });

    it('无审批回调时使用 run，审批中断由 run 清理', async () => {
        const { agent, session, released } = await setup(calls('a'));
        const run = vi.spyOn(agent, 'run');
        await expect(session.sendWithTools('task')).rejects.toThrow(/approval required/i);
        expect(run).toHaveBeenCalledOnce();
        await released();
    });

    it('刚暂停就取消，不再询问用户', async () => {
        const { session, agent, controller, signal, released, resume } = await setup(calls('a'));
        const start = agent.start.bind(agent);
        const reason = new Error('cancel before prompt');
        vi.spyOn(agent, 'start').mockImplementationOnce(async (...args) => {
            const pending = await start(...args);
            controller.abort(reason);
            return pending;
        });
        const onApproval = vi.fn(async (request: ApprovalRequest) => reply(request));
        await expect(session.sendWithTools('task', { signal, onApproval })).rejects.toBe(reason);
        expect(onApproval).not.toHaveBeenCalled();
        expect(resume).not.toHaveBeenCalled();
        await released();
    });

    it('回调返回前取消，不进入 resume', async () => {
        const { session, controller, signal, resume, released } = await setup(calls('a'));
        const reason = new Error('cancel');
        await expect(session.sendWithTools('task', { signal, onApproval: async request => {
            controller.abort(reason);
            return reply(request);
        } })).rejects.toBe(reason);
        expect(resume).not.toHaveBeenCalled();
        await released();
    });

    it('回调失败时释放资源，清理再抛错也保留原始异常', async () => {
        const { session, realCancel, cancel, before, released } = await setup(calls('a'));
        const original = new Error('input failed');
        const cleanup = new Error('cleanup failed');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        cancel.mockImplementationOnce(async id => { await realCancel(id); throw cleanup; });
        await expect(session.sendWithTools('task', {
            onApproval: async () => { throw original; },
        })).rejects.toBe(original);
        expect(warn).toHaveBeenCalledWith(expect.any(String), cleanup);
        expect(session.getHistory()).toEqual(before);
        await released();
    });

    it('恢复后模型失败，重复清理不覆盖执行错误或删除已创建的文件', async () => {
        const { session, before, root, deleted, released } = await setup(calls('a'), new Error('model failed'));
        await expect(session.sendWithTools('task', {
            llmMaxRetries: 0, onApproval: async request => reply(request),
        })).rejects.toThrow('model failed');
        expect(deleted).toHaveBeenCalledOnce();
        expect(session.getHistory()).toEqual(before);
        expect(await readFile(join(root, 'a.ts'), 'utf8')).toBe('a');
        await released();
    });
});

describe('cancelTask 生命周期', () => {
    it('等待异步清理完成，允许重复取消', async () => {
        const { agent, deleted, remove, released } = await setup(calls('a'));
        const { taskId } = await agent.start([{ role: 'user', content: 'task' }]);
        let unlock!: () => void;
        const gate = new Promise<void>(resolve => { unlock = resolve; });
        deleted.mockImplementationOnce(async id => { await gate; await remove(id); });
        let returned = false;
        const pending = agent.cancelTask(taskId).then(() => { returned = true; });
        try {
            await new Promise<void>(resolve => setImmediate(resolve));
            expect(returned).toBe(false);
        } finally {
            unlock();
            await pending;
        }
        await agent.cancelTask(taskId);
        expect(deleted).toHaveBeenCalledOnce();
        await released(taskId);
    });

    it('恢复期间拒绝直接清理，原任务仍能完成', async () => {
        const { agent, released } = await setup(calls('a'), done);
        const first = await agent.start([{ role: 'user', content: 'task' }]);
        if (first.status !== 'interrupted') throw new Error('Expected interrupt');
        const pending = agent.resume(first.taskId, reply(first.approvalRequest));
        await expect(agent.cancelTask(first.taskId)).rejects.toThrow(/resuming/i);
        await expect(pending).resolves.toMatchObject({ status: 'completed' });
        await released(first.taskId);
    });
});
