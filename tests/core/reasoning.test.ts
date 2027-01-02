import type { ChatCompletionChunk } from 'openai/resources/chat/completions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import {
    getReasoningContent,
    parseThinkingEnv,
    prepareMessagesForModel,
} from '../../src/core/reasoning.js';
import { ChatSession } from '../../src/core/session.js';
import { StreamAccumulator } from '../../src/core/stream-accumulator.js';
import { createRunTrace } from '../../src/core/trace.js';
import { getCurrentTimeTool } from '../../src/tools/get-current-time.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import type { Message } from '../../src/types.js';

afterEach(() => vi.restoreAllMocks());

function reasoningChunk(
    delta: ChatCompletionChunk.Choice.Delta & { reasoning_content?: string },
    finish_reason: ChatCompletionChunk.Choice['finish_reason'] = null,
): ChatCompletionChunk {
    return {
        id: 'chunk',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'deepseek-reasoner',
        choices: [{ index: 0, delta, finish_reason }],
    };
}

describe('reasoning 工具函数与 StreamAccumulator', () => {
    it('正确解析 LLM_THINKING 环境变量', () => {
        expect(parseThinkingEnv(undefined)).toBeUndefined();
        expect(parseThinkingEnv('  ')).toBeUndefined();
        expect(parseThinkingEnv('enabled')).toEqual({ type: 'enabled' });
        expect(parseThinkingEnv('1')).toEqual({ type: 'enabled' });
        expect(parseThinkingEnv('true')).toEqual({ type: 'enabled' });
        expect(parseThinkingEnv('disabled')).toEqual({ type: 'disabled' });
        expect(parseThinkingEnv('0')).toEqual({ type: 'disabled' });
        expect(parseThinkingEnv('false')).toEqual({ type: 'disabled' });
        expect(() => parseThinkingEnv('auto')).toThrow(/Invalid LLM_THINKING/);
    });

    it('当前轮工具调用内保留 reasoning_content，历史轮次剥离 reasoning_content', () => {
        const oldAssistant = {
            role: 'assistant' as const,
            content: 'old answer',
            reasoning_content: 'old thought',
        } as Message;
        const currentToolAssistant = {
            role: 'assistant' as const,
            content: null,
            reasoning_content: 'current thought',
            tool_calls: [{
                id: 'tc-1',
                type: 'function' as const,
                function: { name: 'get_current_time', arguments: '{}' },
            }],
        } as Message;

        const messages: Message[] = [
            { role: 'system', content: 'sys' },
            { role: 'user', content: 'turn 1' },
            oldAssistant,
            { role: 'user', content: 'turn 2' },
            currentToolAssistant,
            { role: 'tool', tool_call_id: 'tc-1', content: '{"success":true,"data":"now"}' },
        ];

        const prepared = prepareMessagesForModel(messages);
        // 历史轮次的 reasoning_content 被剥离
        expect(getReasoningContent(prepared[2])).toBeUndefined();
        expect('reasoning_content' in (prepared[2] ?? {})).toBe(false);
        // 当前轮次（最后一个 user 之后）的 reasoning_content 被完整保留
        expect(getReasoningContent(prepared[4])).toBe('current thought');
        // 原消息对象不被修改
        expect(getReasoningContent(oldAssistant)).toBe('old thought');

        // 无需剥离时直接返回原数组引用
        const clean: Message[] = [
            { role: 'system', content: 'sys' },
            { role: 'user', content: 'turn 1' },
            currentToolAssistant,
        ];
        expect(prepareMessagesForModel(clean)).toBe(clean);
    });

    it('StreamAccumulator 增量提取并汇总 reasoning_content', () => {
        const acc = new StreamAccumulator();
        expect(acc.append(reasoningChunk({ reasoning_content: '先查' }))).toEqual({
            contentDelta: '',
            toolCallDeltas: [],
            reasoningDelta: '先查',
        });
        expect(acc.append(reasoningChunk({ reasoning_content: '时间' }))).toEqual({
            contentDelta: '',
            toolCallDeltas: [],
            reasoningDelta: '时间',
        });
        expect(acc.append(reasoningChunk({ content: '结果是 42' }, 'stop'))).toEqual({
            contentDelta: '结果是 42',
            toolCallDeltas: [],
        });

        const msg = acc.finalize();
        expect(msg.content).toBe('结果是 42');
        expect(getReasoningContent(msg)).toBe('先查时间');
    });
});

describe('DeepSeek 思考模式与多轮工具调用端到端', () => {
    it('透传 thinking 参数、流式输出 reasoning_delta、同轮保留且跨轮剥离 reasoning_content', async () => {
        const llm = new LLMClient({
            apiKey: 'k',
            baseURL: 'https://example.invalid',
            model: 'deepseek-reasoner',
            thinking: { type: 'enabled' },
        });
        const capturedRequests: Array<{ messages: Message[]; thinking?: unknown }> = [];
        const create = vi.fn().mockImplementation(async (params: { messages: Message[]; thinking?: unknown }) => {
            capturedRequests.push(structuredClone({ messages: params.messages, thinking: params.thinking }));
            const callIndex = capturedRequests.length;

            if (callIndex === 1) {
                async function* round1() {
                    yield reasoningChunk({ reasoning_content: 'SECRET_THOUGHT_1' });
                    yield reasoningChunk({
                        tool_calls: [{
                            index: 0,
                            id: 'time-1',
                            type: 'function',
                            function: { name: 'get_current_time', arguments: '{}' },
                        }],
                    }, 'tool_calls');
                }
                return round1();
            }

            if (callIndex === 2) {
                async function* round2() {
                    yield reasoningChunk({ reasoning_content: 'SECRET_THOUGHT_2' });
                    yield reasoningChunk({ content: '第一轮完成' }, 'stop');
                }
                return round2();
            }

            async function* turn2() {
                yield reasoningChunk({ content: '第二轮完成' }, 'stop');
            }
            return turn2();
        });
        Object.assign(llm, { client: { chat: { completions: { create } } } });

        const registry = new ToolRegistry();
        registry.register(getCurrentTimeTool);
        const agent = new GraphAgentRuntime(llm, registry);
        const session = new ChatSession(llm, 'system', agent);

        const trace = createRunTrace();
        const reasoningChunks: string[] = [];

        const firstAnswer = await session.sendWithTools('现在几点？', {
            onEvent: event => {
                trace.recordEvent(event);
                if (event.type === 'reasoning_delta') {
                    reasoningChunks.push(event.delta);
                }
            },
        });
        expect(firstAnswer).toBe('第一轮完成');
        expect(reasoningChunks).toEqual(['SECRET_THOUGHT_1', 'SECRET_THOUGHT_2']);

        // 验证 thinking 参数已透传
        expect(capturedRequests[0]?.thinking).toEqual({ type: 'enabled' });

        // 同轮第 2 次模型请求：必须保留第 1 次 assistant 消息上的 reasoning_content
        const round2Messages = capturedRequests[1]?.messages ?? [];
        const round1AssistantInRound2 = round2Messages.find(m => m.role === 'assistant');
        expect(getReasoningContent(round1AssistantInRound2)).toBe('SECRET_THOUGHT_1');

        // Trace 记录了思考分片字节数与首片时间，且绝不泄露思考原文
        const snapshot = trace.finish();
        expect(snapshot.models[0]?.attempts[0]?.reasoningDeltaCount).toBe(1);
        expect(snapshot.models[0]?.attempts[0]?.reasoningDeltaBytes).toBeGreaterThan(0);
        expect(snapshot.models[0]?.attempts[0]?.firstReasoningDeltaMs).toBeDefined();
        expect(JSON.stringify(snapshot)).not.toContain('SECRET_THOUGHT_1');
        expect(JSON.stringify(snapshot)).not.toContain('SECRET_THOUGHT_2');

        // 开启第二轮新对话：历史轮次所有 assistant 消息上的 reasoning_content 必须被剥离
        const secondAnswer = await session.sendWithTools('继续下一个问题', {
            onEvent: () => { },
        });
        expect(secondAnswer).toBe('第二轮完成');

        const turn2Messages = capturedRequests[2]?.messages ?? [];
        const historicalAssistants = turn2Messages.filter(m => m.role === 'assistant');
        expect(historicalAssistants.length).toBeGreaterThanOrEqual(2);
        for (const msg of historicalAssistants) {
            expect(getReasoningContent(msg)).toBeUndefined();
            expect('reasoning_content' in msg).toBe(false);
        }
    });
});
