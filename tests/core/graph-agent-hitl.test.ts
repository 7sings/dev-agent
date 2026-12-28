import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import type { AgentRunOutcome } from '../../src/core/agent.js';
import type { ApprovalResponse } from '../../src/core/approval.js';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import { createBuiltinRegistry } from '../../src/tools/builtins.js';
import type { Message } from '../../src/types.js';

const input: Message[] = [{ role: 'user', content: 'test' }];
const done: ChatCompletionMessage = { role: 'assistant', content: 'ok', refusal: null };
const roots: string[] = [];

afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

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
    const root = await mkdtemp(join(tmpdir(), 'graph-hitl-'));
    roots.push(root);
    const llm = new LLMClient({ apiKey: 'test', baseURL: 'https://example.invalid', model: 'test' });
    const complete = vi.spyOn(llm, 'complete').mockRejectedValue(new Error('Unexpected model call'));
    for (const step of steps) {
        if (step instanceof Error) complete.mockRejectedValueOnce(step);
        else complete.mockResolvedValueOnce(step);
    }
    const { registry } = createBuiltinRegistry(root);
    const read = registry.get('read_file');
    const write = registry.get('create_file');
    if (!read || !write) throw new Error('Missing builtin tools');
    const reads = vi.spyOn(read, 'execute');
    const writes = vi.spyOn(write, 'execute');
    const agent = new GraphAgentRuntime(llm, registry, undefined, root);
    const saver = agent['checkpointer'];
    const deleted = vi.spyOn(saver, 'deleteThread');
    const start = () => agent.start(input, { llmMaxRetries: 0 });

    // run() 和异常路径不返回 taskId，从删除记录中取回它并验证实际存储。
    async function released(id = deleted.mock.calls[0]?.[0]) {
        if (!id) throw new Error('Expected a task to be released');
        expect(deleted).toHaveBeenCalledWith(id);
        expect(agent['taskConfigs'].has(id)).toBe(false);
        expect(agent['resumingTasks'].has(id)).toBe(false);
        expect(await saver.getTuple({ configurable: { thread_id: id } })).toBeUndefined();
    }
    return { agent, start, root, reads, writes, complete, deleted, released };
}

function reply(outcome: AgentRunOutcome, ...approved: string[]): ApprovalResponse {
    if (outcome.status !== 'interrupted') throw new Error('Expected approval request');
    const { taskId, approvalRequest } = outcome;
    expect(approvalRequest.taskId).toBe(taskId);
    return {
        taskId, requestId: approvalRequest.requestId,
        decisions: approvalRequest.pendingApprovalList.map(({ toolCallId, fingerprint }) => ({
            toolCallId, fingerprint, decision: approved.includes(toolCallId) ? 'approved' : 'rejected',
        })),
    };
}

describe('GraphAgentRuntime approval and resume', () => {
    it('pauses before writes, preserves tool order and does not replay the read', async () => {
        const { agent, start, root, reads, writes, released } = await setup(calls('read', 'a', 'b'), done);
        const first = await start();
        const response = reply(first, 'a');
        expect(response.decisions.map(d => d.toolCallId)).toEqual(['a', 'b']);
        expect(reads).toHaveBeenCalledTimes(1);
        expect(writes).not.toHaveBeenCalled();
        expect(await readdir(root)).toEqual([]);
        const out = await agent.resume(first.taskId, response);
        if (out.status !== 'completed') throw new Error('Unexpected second interrupt');
        expect(out.taskId).toBe(first.taskId);
        expect(reads).toHaveBeenCalledTimes(1);
        expect(writes).toHaveBeenCalledTimes(1);
        expect(reads.mock.calls[0]?.[1]?.approval).toBeUndefined();
        expect(writes.mock.calls[0]?.[1]?.approval).toStrictEqual({
            toolName: 'create_file',
            snapshot: { absolutePath: join(await realpath(root), 'a.ts') },
        });
        expect(await readdir(root)).toEqual(['a.ts']);
        expect(await readFile(join(root, 'a.ts'), 'utf8')).toBe('a');
        const tools = out.result.messages.filter(m => m.role === 'tool');
        expect(tools.map(m => m.tool_call_id)).toEqual(['read', 'a', 'b']);
        expect(tools.map(m => JSON.parse(String(m.content)).success)).toEqual([true, true, false]);
        expect(tools[2]?.content).toMatch(/rejected/i);
        await released(first.taskId);
        await expect(agent.resume(first.taskId, response)).rejects.toThrow(/not found/i);
    });

    it('keeps the checkpoint after an invalid fingerprint and allows retry', async () => {
        const { agent, start, writes, deleted } = await setup(calls('a'), done);
        const first = await start();
        const valid = reply(first, 'a');
        const bad = { ...valid, decisions: valid.decisions.map(d => ({ ...d, fingerprint: '0'.repeat(64) })) };
        await expect(agent.resume(first.taskId, bad)).rejects.toThrow(/fingerprint/i);
        expect(writes).not.toHaveBeenCalled();
        expect(deleted).not.toHaveBeenCalled();
        await expect(agent.resume(first.taskId, valid)).resolves.toMatchObject({ status: 'completed' });
        expect(writes).toHaveBeenCalledTimes(1);
    });

    it('rejects a concurrent resume without disturbing the first call', async () => {
        const { agent, start, writes, released } = await setup(calls('a'), done);
        const first = await start();
        const resume = () => agent.resume(first.taskId, reply(first, 'a'));
        const [one, two] = await Promise.allSettled([resume(), resume()]);
        expect(one).toMatchObject({ status: 'fulfilled', value: { status: 'completed' } });
        expect(two).toMatchObject({ status: 'rejected', reason: expect.objectContaining({
            message: expect.stringMatching(/already resuming/i),
        }) });
        expect(writes).toHaveBeenCalledTimes(1);
        await released(first.taskId);
    });

    it('can pause twice on one thread and rejects a stale response', async () => {
        const { agent, start, root, released } = await setup(calls('a'), calls('b'), done);
        const first = await start();
        const old = reply(first, 'a');
        const second = await agent.resume(first.taskId, old);
        const current = reply(second);
        expect(second.taskId).toBe(first.taskId);
        expect(current.requestId).not.toBe(old.requestId);
        await expect(agent.resume(first.taskId, old)).rejects.toThrow(/request id/i);
        await expect(agent.resume(second.taskId, current)).resolves.toMatchObject({ status: 'completed' });
        expect(await readdir(root)).toEqual(['a.ts']);
        await released(first.taskId);
    });

    it('isolates pending tasks even when their tool call IDs coincide', async () => {
        const { agent, start, released, writes } = await setup(calls('a'), calls('a'), done, done);
        const a = await start();
        const b = await start();
        expect(a.taskId).not.toBe(b.taskId);
        await expect(agent.resume(a.taskId, reply(b, 'a'))).rejects.toThrow(/mismatch/i);
        await agent.resume(a.taskId, reply(a));
        await released(a.taskId);
        await agent.resume(b.taskId, reply(b, 'a'));
        await released(b.taskId);
        expect(writes).toHaveBeenCalledTimes(1);
    });
});

describe('GraphAgentRuntime task lifetime', () => {
    it('releases completed tasks without approval', async () => {
        const { start, released } = await setup(done);
        const out = await start();
        expect(out.status).toBe('completed');
        await released(out.taskId);
    });

    it('releases an interrupt that run cannot return to its caller', async () => {
        const { agent, released, writes } = await setup(calls('a'));
        await expect(agent.run(input)).rejects.toThrow(/approval required/i);
        expect(writes).not.toHaveBeenCalled();
        await released();
    });

    it('releases the thread when start fails', async () => {
        const { start, released } = await setup(new Error('start failed'));
        await expect(start()).rejects.toThrow('start failed');
        await released();
    });

    it('keeps committed files but releases the thread after a resume failure', async () => {
        const { agent, start, released, root } = await setup(calls('a'), new Error('resume failed'));
        const first = await start();
        await expect(agent.resume(first.taskId, reply(first, 'a'))).rejects.toThrow('resume failed');
        expect(await readFile(join(root, 'a.ts'), 'utf8')).toBe('a');
        await released(first.taskId);
    });

    it('allows retry if the resume signal was already aborted', async () => {
        const { agent, start, deleted, writes } = await setup(calls('a'), done);
        const first = await start();
        const reason = new Error('cancelled before resume');
        const response = reply(first, 'a');
        await expect(agent.resume(first.taskId, response, { signal: AbortSignal.abort(reason) }))
            .rejects.toBe(reason);
        expect(deleted).not.toHaveBeenCalled();
        expect(writes).not.toHaveBeenCalled();
        await expect(agent.resume(first.taskId, response)).resolves.toMatchObject({ status: 'completed' });
    });

    it('reports cleanup errors without replacing a successful result', async () => {
        const { start, agent, deleted } = await setup(done);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        deleted.mockRejectedValueOnce(new Error('storage unavailable'));
        const out = await start();
        expect(out).toMatchObject({ status: 'completed', result: { content: 'ok' } });
        expect(agent['taskConfigs'].has(out.taskId)).toBe(false);
        expect(warn).toHaveBeenCalled();
    });
});
