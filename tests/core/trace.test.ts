import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatCompletionChunk } from 'openai/resources/chat/completions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFilePreviewRenderer } from '../../src/cli/file-preview-renderer.js';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import { ChatSession } from '../../src/core/session.js';
import { createRunTrace, formatTraceSummary } from '../../src/core/trace.js';
import { createBuiltinRegistry } from '../../src/tools/builtins.js';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
    vi.restoreAllMocks();
    for (const cleanup of cleanups.splice(0)) await cleanup();
});

function chunk(
    delta: ChatCompletionChunk.Choice.Delta,
    finish_reason: ChatCompletionChunk.Choice['finish_reason'] = null,
): ChatCompletionChunk {
    return {
        id: 'chunk',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'test-model',
        choices: [{ index: 0, delta, finish_reason }],
    };
}

function delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

describe('RunTrace 单元测试', () => {
    it('用同一条 Trace 关联模型、重试、工具和审批，并分开计量等待与执行耗时', () => {
        let now = 1000;
        const trace = createRunTrace({
            traceId: 'trace-001',
            now: () => now,
            startedAt: '2027-01-02T10:00:00.000Z',
        });

        // 第 1 轮模型：attempt 1 失败触发重试，attempt 2 成功产出工具参数
        trace.recordEvent({ type: 'model_start', iteration: 1 });
        now += 40;
        trace.recordEvent({
            type: 'tool_call_delta',
            iteration: 1,
            attempt: 1,
            delta: { index: 0, toolCallId: 'c1', toolName: 'create_file', argumentsDelta: '{"fileName":"a.ts"' },
        });
        now += 60;
        trace.recordEvent({ type: 'model_retry', iteration: 1, attempt: 2 });
        now += 25;
        trace.recordEvent({
            type: 'tool_call_delta',
            iteration: 1,
            attempt: 2,
            delta: {
                index: 0,
                toolCallId: 'c1',
                toolName: 'create_file',
                argumentsDelta: '{"fileName":"a.ts","content":"SECRET_TOKEN_XYZ\\n',
            },
        });
        now += 15;
        trace.recordVisibleLine();
        now += 80;
        trace.recordEvent({
            type: 'tool_call_delta',
            iteration: 1,
            attempt: 2,
            delta: { index: 0, argumentsDelta: 'line2"}' },
        });
        now += 30;
        trace.recordEvent({ type: 'model_end', iteration: 1, hasToolCalls: true });

        // 直接工具执行 20ms
        trace.recordEvent({
            type: 'tool_start',
            iteration: 1,
            toolCallId: 'read-1',
            toolName: 'read_file',
            source: 'direct',
        });
        now += 20;
        trace.recordEvent({
            type: 'tool_end',
            iteration: 1,
            toolCallId: 'read-1',
            toolName: 'read_file',
            source: 'direct',
            success: true,
            durationMs: 20,
        });

        // 人工审批等待 500ms（必须独立统计，不混入执行耗时）
        trace.recordEvent({
            type: 'approval_start',
            taskId: 'task-1',
            requestId: 'req-1',
            count: 1,
        });
        now += 500;
        trace.recordEvent({
            type: 'approval_end',
            taskId: 'task-1',
            requestId: 'req-1',
            count: 1,
            approvedCount: 1,
            rejectedCount: 0,
            status: 'completed',
            durationMs: 500,
        });

        // 获批工具执行 15ms
        trace.recordEvent({
            type: 'tool_start',
            iteration: 1,
            toolCallId: 'c1',
            toolName: 'create_file',
            source: 'approved',
        });
        now += 15;
        trace.recordEvent({
            type: 'tool_end',
            iteration: 1,
            toolCallId: 'c1',
            toolName: 'create_file',
            source: 'approved',
            success: true,
            durationMs: 15,
        });

        // 第 2 轮模型纯文本收尾 60ms
        trace.recordEvent({ type: 'model_start', iteration: 2 });
        now += 10;
        trace.recordEvent({ type: 'text_delta', iteration: 2, delta: 'SECRET_ANSWER_BODY' });
        now += 50;
        trace.recordEvent({ type: 'model_end', iteration: 2, hasToolCalls: false });

        const snapshot = trace.finish();

        expect(snapshot.traceId).toBe('trace-001');
        expect(snapshot.summary).toEqual({
            traceId: 'trace-001',
            totalDurationMs: 845,
            modelDurationMs: 310, // 250 + 60
            toolDurationMs: 35,   // 20 + 15
            approvalWaitMs: 500,
            activeDurationMs: 345, // 845 - 500
            modelCalls: 2,
            retryCount: 1,
            toolCalls: 2,
            approvalRounds: 1,
            firstToolDeltaMs: 25,   // 来自最终生效的 attempt 2
            firstVisibleLineMs: 40, // 25 + 15
        });

        // 验证重试的两条 attempt 都被保留且分开统计
        expect(snapshot.models[0]?.attempts).toHaveLength(2);
        expect(snapshot.models[0]?.attempts[0]?.durationMs).toBe(100);
        expect(snapshot.models[0]?.attempts[1]?.durationMs).toBe(150);
        expect(snapshot.models[0]?.attempts[1]?.firstToolDeltaMs).toBe(25);
        expect(snapshot.models[0]?.attempts[1]?.firstVisibleLineMs).toBe(40);
        expect(snapshot.models[0]?.attempts[1]?.toolDeltaCount).toBe(2);
        expect(snapshot.models[0]?.attempts[1]?.toolDeltaBytes).toBeGreaterThan(0);

        // 验证直接工具与审批后工具分开标记
        expect(snapshot.tools.map(t => [t.toolName, t.source, t.durationMs, t.success])).toEqual([
            ['read_file', 'direct', 20, true],
            ['create_file', 'approved', 15, true],
        ]);
        expect(snapshot.approvals[0]).toMatchObject({
            taskId: 'task-1',
            requestId: 'req-1',
            status: 'completed',
            approvedCount: 1,
            rejectedCount: 0,
            durationMs: 500,
        });

        // 绝不记录原始参数、文件内容或回复正文
        const serialized = JSON.stringify(snapshot);
        expect(serialized).not.toContain('SECRET_TOKEN_XYZ');
        expect(serialized).not.toContain('SECRET_ANSWER_BODY');
        expect(serialized).not.toContain('line2');

        const formatted = formatTraceSummary(snapshot);
        expect(formatted).toContain('[Trace trace-00]');
        expect(formatted).toContain('total=845ms');
        expect(formatted).toContain('active=345ms');
        expect(formatted).toContain('approval=500ms');
        expect(formatted).toContain('firstArg=25ms');
        expect(formatted).toContain('firstLine=40ms');
        expect(formatted).not.toContain('SECRET_TOKEN_XYZ');
    });

    it('审批被取消时记录 aborted 状态与等待时长', () => {
        let now = 0;
        const trace = createRunTrace({ traceId: 'trace-abort', now: () => now });
        trace.recordEvent({
            type: 'approval_start',
            taskId: 'task-x',
            requestId: 'req-x',
            count: 2,
        });
        now += 120;
        trace.recordEvent({
            type: 'approval_end',
            taskId: 'task-x',
            requestId: 'req-x',
            count: 2,
            approvedCount: 0,
            rejectedCount: 0,
            status: 'aborted',
            durationMs: 120,
        });

        const snapshot = trace.finish();
        expect(snapshot.approvals[0]?.status).toBe('aborted');
        expect(snapshot.summary.approvalWaitMs).toBe(120);
        expect(snapshot.summary.activeDurationMs).toBe(0);
    });
});

describe('整包与分片回放对照（端到端 Trace）', () => {
    async function replay(mode: 'single' | 'chunked') {
        const root = await mkdtemp(join(tmpdir(), `dev-agent-trace-${mode}-`));
        cleanups.push(() => rm(root, { recursive: true, force: true }));

        const llm = new LLMClient({ apiKey: 'k', baseURL: 'https://example.invalid', model: 'm' });
        const create = vi.fn();
        Object.assign(llm, { client: { chat: { completions: { create } } } });

        const { registry } = createBuiltinRegistry(root);
        const agent = new GraphAgentRuntime(llm, registry, undefined, root);
        const session = new ChatSession(llm, 'system', agent);
        const files = await createFilePreviewRenderer({
            isTTY: false,
            columns: 80,
            getColorDepth: () => 1,
        });
        const trace = createRunTrace();

        const payload = JSON.stringify({
            fileName: 'demo.ts',
            content: 'export const marker = "PRIVATE_CODE_BODY";\nexport const n = 2;\n',
        });

        async function* firstRoundStream() {
            if (mode === 'single') {
                await delay(35);
                yield chunk({
                    tool_calls: [{
                        index: 0,
                        id: 'call-1',
                        type: 'function',
                        function: { name: 'create_file', arguments: payload },
                    }],
                }, 'tool_calls');
                return;
            }

            // 分片回放：首片包含完整第一行，后续延迟发送尾片
            const splitAt = payload.indexOf('\\n') + 2;
            await delay(5);
            yield chunk({
                tool_calls: [{
                    index: 0,
                    id: 'call-1',
                    type: 'function',
                    function: { name: 'create_file', arguments: payload.slice(0, splitAt) },
                }],
            });
            await delay(35);
            yield chunk({
                tool_calls: [{
                    index: 0,
                    function: { arguments: payload.slice(splitAt) },
                }],
            }, 'tool_calls');
        }

        async function* secondRoundStream() {
            yield chunk({ content: 'created' }, 'stop');
        }

        create
            .mockResolvedValueOnce(firstRoundStream())
            .mockResolvedValueOnce(secondRoundStream());

        const answer = await session.sendWithTools('create demo.ts', {
            onEvent: event => {
                trace.recordEvent(event);
                const preview = files.handle(event);
                if (preview && preview.includes('  │ ')) {
                    trace.recordVisibleLine();
                }
            },
            onApproval: async request => {
                await delay(40);
                return {
                    taskId: request.taskId,
                    requestId: request.requestId,
                    decisions: request.pendingApprovalList.map(({ toolCallId, fingerprint }) => ({
                        toolCallId,
                        fingerprint,
                        decision: 'approved' as const,
                    })),
                };
            },
        });

        const snapshot = trace.finish();
        const fileContent = await readFile(join(root, 'demo.ts'), 'utf8');
        return { answer, snapshot, fileContent };
    }

    it('同一组输入下，分片首行提前可见，整包无提前预览，且审批等待与执行耗时分离', async () => {
        const single = await replay('single');
        const chunked = await replay('chunked');

        // 最终产物完全一致
        expect(single.answer).toBe('created');
        expect(chunked.answer).toBe('created');
        expect(chunked.fileContent).toBe(single.fileContent);

        // 两者都关联了 2 轮模型、1 轮审批、1 次获批工具执行
        for (const run of [single, chunked]) {
            const { snapshot } = run;
            expect(snapshot.summary.modelCalls).toBe(2);
            expect(snapshot.summary.approvalRounds).toBe(1);
            expect(snapshot.summary.toolCalls).toBe(1);
            expect(snapshot.tools[0]).toMatchObject({
                toolName: 'create_file',
                source: 'approved',
                success: true,
            });
            // 审批等待 >= 35ms，与实际工具执行分开计量
            expect(snapshot.summary.approvalWaitMs).toBeGreaterThanOrEqual(30);
            expect(snapshot.summary.toolDurationMs).toBeLessThan(snapshot.summary.approvalWaitMs);
            expect(snapshot.summary.activeDurationMs).toBeLessThan(snapshot.summary.totalDurationMs);
            // 不包含源码原文
            expect(JSON.stringify(snapshot)).not.toContain('PRIVATE_CODE_BODY');
        }

        // 分片模式在模型收流完成前就有首个参数分片与首个可见代码行
        const chunkedModel = chunked.snapshot.models[0];
        expect(chunkedModel?.firstToolDeltaMs).toBeDefined();
        expect(chunkedModel?.firstVisibleLineMs).toBeDefined();
        expect(chunkedModel!.firstVisibleLineMs!).toBeLessThan(chunkedModel!.durationMs!);

        // 整包模式不会触发流式预览首行，首个参数在模型末段到达
        const singleModel = single.snapshot.models[0];
        expect(singleModel?.firstToolDeltaMs).toBeDefined();
        expect(singleModel?.firstVisibleLineMs).toBeUndefined();
        expect(single.snapshot.summary.firstVisibleLineMs).toBeNull();
    });

    it('审批阶段取消时，Session 会发出 aborted 状态的 approval_end 并记入 Trace', async () => {
        const root = await mkdtemp(join(tmpdir(), 'dev-agent-trace-abort-'));
        cleanups.push(() => rm(root, { recursive: true, force: true }));

        const llm = new LLMClient({ apiKey: 'k', baseURL: 'https://example.invalid', model: 'm' });
        const create = vi.fn();
        Object.assign(llm, { client: { chat: { completions: { create } } } });

        const { registry } = createBuiltinRegistry(root);
        const agent = new GraphAgentRuntime(llm, registry, undefined, root);
        const session = new ChatSession(llm, 'system', agent);
        const trace = createRunTrace();
        const controller = new AbortController();

        async function* stream() {
            yield chunk({
                tool_calls: [{
                    index: 0,
                    id: 'call-abort',
                    type: 'function',
                    function: {
                        name: 'create_file',
                        arguments: JSON.stringify({ fileName: 'c.ts', content: 'x\n' }),
                    },
                }],
            }, 'tool_calls');
        }
        create.mockResolvedValueOnce(stream());

        await expect(session.sendWithTools('create c.ts', {
            signal: controller.signal,
            onEvent: event => trace.recordEvent(event),
            onApproval: async () => {
                await delay(25);
                controller.abort(new Error('User cancelled'));
                controller.signal.throwIfAborted();
                throw new Error('unreachable');
            },
        })).rejects.toThrow('User cancelled');

        const snapshot = trace.finish();
        expect(snapshot.approvals).toHaveLength(1);
        expect(snapshot.approvals[0]?.status).toBe('aborted');
        expect(snapshot.summary.approvalWaitMs).toBeGreaterThanOrEqual(20);
        expect(snapshot.summary.toolCalls).toBe(0);
    });
});
