import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import {
    buildToolCallSignature,
    checkDuplicateToolCall,
    runWithConcurrency,
} from '../../src/core/loop-detector.js';
import { defineTool } from '../../src/tools/define-tool.js';
import { ToolRegistry } from '../../src/tools/registry.js';

afterEach(() => vi.restoreAllMocks());

function delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function toolCallsMessage(
    calls: ReadonlyArray<{ id: string; name: string; args: Record<string, unknown> }>,
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: calls.map(({ id, name, args }) => ({
            id,
            type: 'function' as const,
            function: { name, arguments: JSON.stringify(args) },
        })),
    };
}

function finalMessage(content = 'done'): ChatCompletionMessage {
    return {
        role: 'assistant',
        content,
        refusal: null,
    };
}

describe('loop-detector 与并发池单元测试', () => {
    it('规范化工具签名忽略 JSON 键顺序与空白差异', () => {
        const sigA = buildToolCallSignature('read_file', '{"path":"a.ts", "limit": 10}');
        const sigB = buildToolCallSignature('read_file', '{"limit":10,"path":"a.ts"}');
        expect(sigA).toBe(sigB);

        const c1 = checkDuplicateToolCall({}, 'read_file', sigA, 2);
        expect(c1).toEqual({ blocked: false, count: 1 });

        const c2 = checkDuplicateToolCall({ [sigA]: 1 }, 'read_file', sigA, 2);
        expect(c2).toEqual({ blocked: false, count: 2 });

        const c3 = checkDuplicateToolCall({ [sigA]: 2 }, 'read_file', sigA, 2);
        expect(c3.blocked).toBe(true);
        expect(c3.count).toBe(3);
        expect(c3.reason).toContain('Duplicate tool call detected');
    });

    it('runWithConcurrency 严格限制最大并发并保持原始顺序', async () => {
        let active = 0;
        let maxActive = 0;

        const out = await runWithConcurrency([30, 10, 20, 5], 2, async (ms, index) => {
            active++;
            maxActive = Math.max(maxActive, active);
            await delay(ms);
            active--;
            return `item-${index}`;
        });

        expect(maxActive).toBe(2);
        expect(out).toEqual(['item-0', 'item-1', 'item-2', 'item-3']);
    });
});

describe('GraphAgentRuntime 独立只读并发与重复调用检测', () => {
    it('单轮多个 readOnly 工具并发执行、受 maxToolConcurrency 限制且保持结果顺序', async () => {
        let active = 0;
        let maxActive = 0;

        const slowRead = defineTool({
            name: 'slow_read',
            description: 'Read-only test tool',
            parameters: z.strictObject({ id: z.string(), ms: z.number() }),
            permission: 'allow',
            readOnly: true,
            async execute({ id, ms }) {
                active++;
                maxActive = Math.max(maxActive, active);
                await delay(ms);
                active--;
                return `data-${id}`;
            },
        });

        const registry = new ToolRegistry();
        registry.register(slowRead);

        const llm = new LLMClient({ apiKey: 'k', baseURL: 'https://example.invalid', model: 'm' });
        vi.spyOn(llm, 'complete')
            .mockResolvedValueOnce(toolCallsMessage([
                { id: 'c1', name: 'slow_read', args: { id: 'first', ms: 40 } },
                { id: 'c2', name: 'slow_read', args: { id: 'second', ms: 15 } },
                { id: 'c3', name: 'slow_read', args: { id: 'third', ms: 30 } },
            ]))
            .mockResolvedValueOnce(finalMessage('all read'));

        const agent = new GraphAgentRuntime(llm, registry);
        const result = await agent.run(
            [{ role: 'user', content: 'read three files' }],
            { maxToolConcurrency: 2 },
        );

        expect(result.content).toBe('all read');
        expect(maxActive).toBe(2);

        const toolMsgs = result.messages.filter(m => m.role === 'tool');
        expect(toolMsgs.map(m => m.tool_call_id)).toEqual(['c1', 'c2', 'c3']);
        expect(toolMsgs.map(m => JSON.parse(String(m.content)).data)).toEqual([
            'data-first',
            'data-second',
            'data-third',
        ]);
    });

    it('未标记 readOnly 的工具保持严格串行执行', async () => {
        let active = 0;
        let maxActive = 0;

        const statefulTool = defineTool({
            name: 'stateful_op',
            description: 'Non read-only tool',
            parameters: z.strictObject({ id: z.string() }),
            permission: 'allow',
            async execute({ id }) {
                active++;
                maxActive = Math.max(maxActive, active);
                await delay(20);
                active--;
                return `done-${id}`;
            },
        });

        const registry = new ToolRegistry();
        registry.register(statefulTool);

        const llm = new LLMClient({ apiKey: 'k', baseURL: 'https://example.invalid', model: 'm' });
        vi.spyOn(llm, 'complete')
            .mockResolvedValueOnce(toolCallsMessage([
                { id: 's1', name: 'stateful_op', args: { id: '1' } },
                { id: 's2', name: 'stateful_op', args: { id: '2' } },
            ]))
            .mockResolvedValueOnce(finalMessage('seq ok'));

        const agent = new GraphAgentRuntime(llm, registry);
        const result = await agent.run([{ role: 'user', content: 'run ops' }]);

        expect(result.content).toBe('seq ok');
        expect(maxActive).toBe(1);
    });

    it('开启 maxRepeatedToolCalls 后拦截超过阈值的重复调用，并在发生写入操作后重置计数', async () => {
        const readExec = vi.fn().mockResolvedValue('same-content');
        const readTool = defineTool({
            name: 'inspect_file',
            description: 'Read-only inspect',
            parameters: z.strictObject({ path: z.string(), limit: z.number() }),
            permission: 'allow',
            readOnly: true,
            execute: readExec,
        });

        const mutateExec = vi.fn().mockResolvedValue('updated');
        const mutateTool = defineTool({
            name: 'touch_state',
            description: 'Mutating tool',
            parameters: z.strictObject({ target: z.string() }),
            permission: 'allow',
            execute: mutateExec,
        });

        const registry = new ToolRegistry();
        registry.register(readTool);
        registry.register(mutateTool);

        const llm = new LLMClient({ apiKey: 'k', baseURL: 'https://example.invalid', model: 'm' });
        vi.spyOn(console, 'warn').mockImplementation(() => { });
        vi.spyOn(llm, 'complete')
            // 第 1 次读取：放行
            .mockResolvedValueOnce(toolCallsMessage([
                { id: 'r1', name: 'inspect_file', args: { path: 'a.ts', limit: 20 } },
            ]))
            // 第 2 次读取（键顺序不同但语义相同）：放行
            .mockResolvedValueOnce(toolCallsMessage([
                { id: 'r2', name: 'inspect_file', args: { limit: 20, path: 'a.ts' } },
            ]))
            // 第 3 次相同读取：超过 maxRepeatedToolCalls=2，被拦截，不调用 execute
            .mockResolvedValueOnce(toolCallsMessage([
                { id: 'r3', name: 'inspect_file', args: { path: 'a.ts', limit: 20 } },
            ]))
            // 执行一次非只读写入工具：重置重复计数
            .mockResolvedValueOnce(toolCallsMessage([
                { id: 'm1', name: 'touch_state', args: { target: 'a.ts' } },
            ]))
            // 写入后再次读取：计数已重置，放行
            .mockResolvedValueOnce(toolCallsMessage([
                { id: 'r4', name: 'inspect_file', args: { path: 'a.ts', limit: 20 } },
            ]))
            .mockResolvedValueOnce(finalMessage('finished'));

        const agent = new GraphAgentRuntime(llm, registry);
        const result = await agent.run(
            [{ role: 'user', content: 'inspect and mutate' }],
            { maxIterations: 8, maxRepeatedToolCalls: 2 },
        );

        expect(result.content).toBe('finished');
        expect(readExec).toHaveBeenCalledTimes(3); // r1, r2, r4（r3 被拦截）
        expect(mutateExec).toHaveBeenCalledTimes(1);

        const r3Msg = result.messages.find(m => m.role === 'tool' && m.tool_call_id === 'r3');
        expect(r3Msg).toBeDefined();
        const r3Payload = JSON.parse(String(r3Msg?.content));
        expect(r3Payload.success).toBe(false);
        expect(r3Payload.error).toContain('Duplicate tool call detected');

        const r4Msg = result.messages.find(m => m.role === 'tool' && m.tool_call_id === 'r4');
        expect(JSON.parse(String(r4Msg?.content)).success).toBe(true);
    });

    it('拒绝非法的 maxToolConcurrency 和 maxRepeatedToolCalls 配置', async () => {
        const llm = new LLMClient({ apiKey: 'k', baseURL: 'https://example.invalid', model: 'm' });
        const agent = new GraphAgentRuntime(llm, new ToolRegistry());

        await expect(
            agent.run([{ role: 'user', content: 'hi' }], { maxToolConcurrency: 0 }),
        ).rejects.toThrow(/Invalid maxToolConcurrency/);

        await expect(
            agent.run([{ role: 'user', content: 'hi' }], { maxRepeatedToolCalls: 0 }),
        ).rejects.toThrow(/Invalid maxRepeatedToolCalls/);
    });
});
