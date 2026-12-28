import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';

import { GraphAgentRuntime } from '../../src/core/graph-agent.js';
import { LLMClient } from '../../src/core/llm.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { getCurrentTimeTool } from '../../src/tools/get-current-time.js';
import type { Message } from '../../src/types.js';

import { FINALIZATION_PROMPT } from '../../src/core/agent-support.js';
import { ContextManager } from '../../src/core/context-manager.js';
import { HeuristicTokenEstimator } from '../../src/core/token-estimator.js';

// 构造普通文本响应
function createTextMessage(
    content: string | null
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content,
        refusal: null,
    };
}

// 构造工具调用响应，支持单次返回多个 tool calls
function createToolCallMessage(
    ...calls: {
        id: string;
        timezone: string;
    }[]
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: calls.map(({ id, timezone }) => ({
            id,
            type: 'function',
            function: {
                name: 'get_current_time',
                arguments: JSON.stringify({ timezone }),
            },
        })),
    };
}

describe('GraphAgentRuntime', () => {
    let llm: LLMClient;
    let registry: ToolRegistry;
    let agent: GraphAgentRuntime;
    let messages: Message[];

    beforeEach(() => {
        llm = new LLMClient({
            apiKey: 'test-key',
            baseURL: 'https://example.com',
            model: 'test-model',
        });

        registry = new ToolRegistry();
        registry.register(getCurrentTimeTool);

        agent = new GraphAgentRuntime(llm, registry);

        messages = [
            {
                role: 'system',
                content: 'You are a helpful assistant.',
            },
            {
                role: 'user',
                content: '查询当前时间',
            },
        ];
    });

    describe('basic execution', () => {

        it('should return a normal text response', async () => {
            const finalMessage = createTextMessage('你好');

            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(finalMessage);

            const execute = vi.spyOn(registry, 'execute');

            const result = await agent.run(messages);

            expect(result.content).toBe('你好');
            expect(result.iterations).toBe(1);
            expect(result.toolCalls).toBe(0);

            expect(complete).toHaveBeenCalledTimes(1);
            expect(execute).not.toHaveBeenCalled();

            expect(result.messages).toEqual([
                ...messages,
                finalMessage,
            ]);
        });

        it('should execute a single tool call', async () => {
            const toolMessage = createToolCallMessage({
                id: 'call_001',
                timezone: 'Asia/Shanghai',
            });

            const finalMessage = createTextMessage(
                '深圳现在是17:00'
            );

            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(toolMessage)
                .mockResolvedValueOnce(finalMessage);

            const execute = vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce('17:00:00');

            const result = await agent.run(messages);

            expect(result.content).toBe(finalMessage.content);
            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(1);

            expect(complete).toHaveBeenCalledTimes(2);
            expect(execute).toHaveBeenCalledTimes(1);

            expect(execute).toHaveBeenCalledWith(
                'get_current_time',
                { timezone: 'Asia/Shanghai' },
                expect.objectContaining({ signal: expect.any(AbortSignal) })
            );

            expect(result.messages).toEqual([
                ...messages,
                toolMessage,
                {
                    role: 'tool',
                    content: JSON.stringify({
                        success: true,
                        data: '17:00:00',
                    }),
                    tool_call_id: 'call_001',
                },
                finalMessage,
            ]);
        });

        it('should execute multiple tools in one iteration', async () => {
            const toolMessage = createToolCallMessage(
                {
                    id: 'call_001',
                    timezone: 'Asia/Shanghai',
                },
                {
                    id: 'call_002',
                    timezone: 'Asia/Tokyo',
                }
            );

            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(toolMessage)
                .mockResolvedValueOnce(
                    createTextMessage('深圳17点，东京18点')
                );

            const execute = vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce('17:00:00')
                .mockResolvedValueOnce('18:00:00');

            const result = await agent.run(messages);

            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(2);

            expect(complete).toHaveBeenCalledTimes(2);
            expect(execute).toHaveBeenCalledTimes(2);

            expect(execute).toHaveBeenNthCalledWith(
                1,
                'get_current_time',
                { timezone: 'Asia/Shanghai' },
                expect.objectContaining({ signal: expect.any(AbortSignal) })
            );

            expect(execute).toHaveBeenNthCalledWith(
                2,
                'get_current_time',
                { timezone: 'Asia/Tokyo' },
                expect.objectContaining({ signal: expect.any(AbortSignal) })
            );

            expect(result.messages.map(msg => msg.role))
                .toEqual([
                    'system',
                    'user',
                    'assistant',
                    'tool',
                    'tool',
                    'assistant',
                ]);
        });

        it('should support multiple rounds of tool calls', async () => {
            const firstMessage = createToolCallMessage({
                id: 'call_001',
                timezone: 'Asia/Shanghai',
            });

            const secondMessage = createToolCallMessage({
                id: 'call_002',
                timezone: 'Asia/Tokyo',
            });

            const finalMessage = createTextMessage(
                '深圳17点，东京18点'
            );

            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(firstMessage)
                .mockResolvedValueOnce(secondMessage)
                .mockResolvedValueOnce(finalMessage);

            const execute = vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce('17:00:00')
                .mockResolvedValueOnce('18:00:00');

            const result = await agent.run(messages);

            expect(result.content).toBe(finalMessage.content);
            expect(result.iterations).toBe(3);
            expect(result.toolCalls).toBe(2);

            expect(complete).toHaveBeenCalledTimes(3);
            expect(execute).toHaveBeenCalledTimes(2);

            expect(result.messages).toEqual([
                ...messages,
                firstMessage,
                {
                    role: 'tool',
                    content: JSON.stringify({
                        success: true,
                        data: '17:00:00',
                    }),
                    tool_call_id: 'call_001',
                },
                secondMessage,
                {
                    role: 'tool',
                    content: JSON.stringify({
                        success: true,
                        data: '18:00:00',
                    }),
                    tool_call_id: 'call_002',
                },
                finalMessage,
            ]);
        });
    });

    describe('iteration control', () => {

        it('should stop when maxIterations is reached', async () => {
            let count = 0;

            const complete = vi.spyOn(llm, 'complete')
                .mockImplementation(async () =>
                    createToolCallMessage({
                        id: `call_${++count}`,
                        timezone: 'Asia/Shanghai',
                    })
                );

            const execute = vi.spyOn(registry, 'execute')
                .mockResolvedValue('17:00:00');

            const before = structuredClone(messages);

            await expect(
                agent.run(messages, { maxIterations: 3 })
            ).rejects.toThrow('Max iterations reached: 3');

            expect(complete).toHaveBeenCalledTimes(3);
            expect(execute).toHaveBeenCalledTimes(3);

            expect(messages).toEqual(before);
        });

        it('should allow a final response on the last iteration', async () => {
            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(
                    createToolCallMessage({
                        id: 'call_001',
                        timezone: 'Asia/Shanghai',
                    })
                )
                .mockResolvedValueOnce(
                    createTextMessage('任务完成')
                );

            vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce('17:00:00');

            const result = await agent.run(messages, {
                maxIterations: 2,
            });

            expect(result.content).toBe('任务完成');
            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(1);

            expect(complete).toHaveBeenCalledTimes(2);
        });

        it('should allow maxIterations to be 1 for a text response', async () => {
            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(
                    createTextMessage('你好')
                );

            const result = await agent.run(messages, {
                maxIterations: 1,
            });

            expect(result.iterations).toBe(1);
            expect(result.toolCalls).toBe(0);

            expect(complete).toHaveBeenCalledTimes(1);
        });

        it.each([
            0,
            -1,
            1.5,
            Infinity,
            NaN,
            Number.MAX_SAFE_INTEGER + 1,
        ])('should reject invalid maxIterations: %s', async (value) => {
            const complete = vi.spyOn(llm, 'complete');
            const execute = vi.spyOn(registry, 'execute');

            await expect(
                agent.run(messages, {
                    maxIterations: value,
                })
            ).rejects.toThrow('Invalid maxIterations');

            expect(complete).not.toHaveBeenCalled();
            expect(execute).not.toHaveBeenCalled();
        });

        it('should use 10 iterations by default', async () => {
            let count = 0;

            const complete = vi.spyOn(llm, 'complete')
                .mockImplementation(async () =>
                    createToolCallMessage({
                        id: `call_${++count}`,
                        timezone: 'Asia/Shanghai',
                    })
                );

            const execute = vi.spyOn(registry, 'execute')
                .mockResolvedValue('17:00:00');

            await expect(
                agent.run(messages)
            ).rejects.toThrow('Max iterations reached: 10');

            expect(complete).toHaveBeenCalledTimes(10);
            expect(execute).toHaveBeenCalledTimes(10);
        });
    });

    describe('context management', () => {

        it('should not mutate the input messages', async () => {
            const before = structuredClone(messages);

            vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(
                    createToolCallMessage({
                        id: 'call_001',
                        timezone: 'Asia/Shanghai',
                    })
                )
                .mockResolvedValueOnce(
                    createTextMessage('任务完成')
                );

            vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce('17:00:00');

            const result = await agent.run(messages);

            expect(messages).toEqual(before);

            expect(result.messages).not.toBe(messages);

            expect(result.messages).toHaveLength(
                messages.length + 3
            );
        });

        it('should pass accumulated context and tools on every iteration', async () => {
            const firstMessage = createToolCallMessage({
                id: 'call_001',
                timezone: 'Asia/Shanghai',
            });

            const secondMessage = createToolCallMessage({
                id: 'call_002',
                timezone: 'Asia/Tokyo',
            });

            const finalMessage = createTextMessage('任务完成');

            const responses = [
                firstMessage,
                secondMessage,
                finalMessage,
            ];

            const snapshots: Message[][] = [];

            let index = 0;

            const complete = vi.spyOn(llm, 'complete')
                .mockImplementation(async (options) => {
                    // 在调用时保存快照，避免数组引用问题
                    snapshots.push(
                        structuredClone(options.messages)
                    );

                    return responses[index++]!;
                });

            vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce('17:00:00')
                .mockResolvedValueOnce('18:00:00');

            await agent.run(messages);

            expect(complete).toHaveBeenCalledTimes(3);

            // 第一次模型请求
            expect(snapshots[0]).toEqual(messages);

            // 第二次模型请求
            expect(snapshots[1]).toEqual([
                ...messages,
                firstMessage,
                {
                    role: 'tool',
                    content: JSON.stringify({
                        success: true,
                        data: '17:00:00',
                    }),
                    tool_call_id: 'call_001',
                },
            ]);

            // 第三次模型请求
            expect(snapshots[2]).toEqual([
                ...messages,
                firstMessage,
                {
                    role: 'tool',
                    content: JSON.stringify({
                        success: true,
                        data: '17:00:00',
                    }),
                    tool_call_id: 'call_001',
                },
                secondMessage,
                {
                    role: 'tool',
                    content: JSON.stringify({
                        success: true,
                        data: '18:00:00',
                    }),
                    tool_call_id: 'call_002',
                },
            ]);

            // 每一轮都必须携带 tools
            for (const [options] of complete.mock.calls) {
                expect(options.tools).toEqual(
                    registry.getSchemas()
                );

                expect(options.toolChoice).toBe('auto');
            }
        });
    });

    describe('error handling', () => {

        it('should reject an empty assistant response', async () => {
            vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(createTextMessage(null));

            const execute = vi.spyOn(registry, 'execute');

            await expect(
                agent.run(messages)
            ).rejects.toThrow('No content in assistant message');

            expect(execute).not.toHaveBeenCalled();
        });

        it('should report invalid JSON arguments to LLM', async () => {
            const invalidMessage: ChatCompletionMessage = {
                role: 'assistant',
                content: null,
                refusal: null,
                tool_calls: [
                    {
                        id: 'call_001',
                        type: 'function',
                        function: {
                            name: 'get_current_time',
                            arguments: '{invalid json',
                        },
                    },
                ],
            };

            const complete = vi.spyOn(llm, 'complete')
                .mockRejectedValue(new Error('Unexpected LLM call'))
                .mockResolvedValueOnce(invalidMessage)
                .mockResolvedValueOnce(
                    createTextMessage('参数格式不正确')
                );

            const execute = vi.spyOn(registry, 'execute');

            const result = await agent.run(messages);

            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(1);

            expect(complete).toHaveBeenCalledTimes(2);
            expect(execute).not.toHaveBeenCalled();

            const toolMessage = result.messages.find(
                msg => msg.role === 'tool'
            );

            expect(toolMessage).toMatchObject({
                role: 'tool',
                tool_call_id: 'call_001',
            });

            expect(JSON.parse(toolMessage!.content as string))
                .toEqual({
                    success: false,
                    error: expect.any(String),
                });
        });

        it('should report an undefined tool result to LLM', async () => {
            const complete = vi.spyOn(llm, 'complete')
                .mockRejectedValue(new Error('Unexpected LLM call'))
                .mockResolvedValueOnce(
                    createToolCallMessage({
                        id: 'call_001',
                        timezone: 'Asia/Shanghai',
                    })
                )
                .mockResolvedValueOnce(
                    createTextMessage('工具没有返回结果')
                );

            const execute = vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce(undefined);

            const result = await agent.run(messages);

            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(1);

            expect(complete).toHaveBeenCalledTimes(2);
            expect(execute).toHaveBeenCalledTimes(1);

            expect(result.messages).toContainEqual({
                role: 'tool',
                tool_call_id: 'call_001',
                content: JSON.stringify({
                    success: false,
                    error: 'No result from tool: get_current_time',
                }),
            });
        });

        it('should report tool execution errors to LLM', async () => {
            const complete = vi.spyOn(llm, 'complete')
                .mockRejectedValue(new Error('Unexpected LLM call'))
                .mockResolvedValueOnce(
                    createToolCallMessage({
                        id: 'call_001',
                        timezone: 'Asia/Shanghai',
                    })
                )
                .mockResolvedValueOnce(
                    createTextMessage('暂时无法查询时间')
                );

            const execute = vi.spyOn(registry, 'execute')
                .mockRejectedValueOnce(
                    new Error('Tool execution failed')
                );

            const before = structuredClone(messages);

            const result = await agent.run(messages);

            expect(result.content).toBe('暂时无法查询时间');
            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(1);

            expect(complete).toHaveBeenCalledTimes(2);
            expect(execute).toHaveBeenCalledTimes(1);

            expect(result.messages).toContainEqual({
                role: 'tool',
                tool_call_id: 'call_001',
                content: JSON.stringify({
                    success: false,
                    error: 'Tool execution failed',
                }),
            });

            expect(messages).toEqual(before);
        });

        it('should recover from a tool execution error', async () => {
            const firstMessage = createToolCallMessage({
                id: 'call_001',
                timezone: 'Shenzhen',
            });

            const secondMessage = createToolCallMessage({
                id: 'call_002',
                timezone: 'Asia/Shanghai',
            });

            const finalMessage = createTextMessage(
                '深圳现在是17:00'
            );

            const snapshots: Message[][] = [];

            const responses = [
                firstMessage,
                secondMessage,
                finalMessage,
            ];

            let index = 0;

            const complete = vi.spyOn(llm, 'complete')
                .mockImplementation(async ({ messages }) => {
                    snapshots.push(structuredClone(messages));

                    const response = responses[index++];

                    if (!response) {
                        throw new Error('Unexpected LLM call');
                    }

                    return response;
                });

            const execute = vi.spyOn(registry, 'execute')
                .mockRejectedValueOnce(
                    new RangeError('Invalid timezone: Shenzhen')
                )
                .mockResolvedValueOnce('17:00:00');

            const result = await agent.run(messages);

            expect(result.content).toBe('深圳现在是17:00');
            expect(result.iterations).toBe(3);
            expect(result.toolCalls).toBe(2);

            expect(complete).toHaveBeenCalledTimes(3);
            expect(execute).toHaveBeenCalledTimes(2);

            expect(execute).toHaveBeenNthCalledWith(
                1,
                'get_current_time',
                { timezone: 'Shenzhen' },
                expect.objectContaining({ signal: expect.any(AbortSignal) })
            );

            expect(execute).toHaveBeenNthCalledWith(
                2,
                'get_current_time',
                { timezone: 'Asia/Shanghai' },
                expect.objectContaining({ signal: expect.any(AbortSignal) })
            );

            // 验证第二轮模型请求确实收到了错误信息
            expect(snapshots[1]).toContainEqual({
                role: 'tool',
                tool_call_id: 'call_001',
                content: JSON.stringify({
                    success: false,
                    error: 'Invalid timezone: Shenzhen',
                }),
            });

            expect(snapshots[2]).toContainEqual({
                role: 'tool',
                tool_call_id: 'call_002',
                content: JSON.stringify({
                    success: true,
                    data: '17:00:00',
                }),
            });
        });

        it('should continue processing other tools when one fails', async () => {
            const complete = vi.spyOn(llm, 'complete')
                .mockRejectedValue(new Error('Unexpected LLM call'))
                .mockResolvedValueOnce(
                    createToolCallMessage(
                        {
                            id: 'call_001',
                            timezone: 'Shenzhen',
                        },
                        {
                            id: 'call_002',
                            timezone: 'Asia/Tokyo',
                        }
                    )
                )
                .mockResolvedValueOnce(
                    createTextMessage('东京现在是18:00')
                );

            const execute = vi.spyOn(registry, 'execute')
                .mockRejectedValueOnce(new Error('Invalid timezone'))
                .mockResolvedValueOnce('18:00:00');

            const result = await agent.run(messages);

            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(2);

            expect(complete).toHaveBeenCalledTimes(2);
            expect(execute).toHaveBeenCalledTimes(2);

            expect(result.messages).toContainEqual({
                role: 'tool',
                tool_call_id: 'call_001',
                content: JSON.stringify({
                    success: false,
                    error: 'Invalid timezone',
                }),
            });

            expect(result.messages).toContainEqual({
                role: 'tool',
                tool_call_id: 'call_002',
                content: JSON.stringify({
                    success: true,
                    data: '18:00:00',
                }),
            });
        });

        it('should stop after repeated tool failures', async () => {
            let count = 0;

            const complete = vi.spyOn(llm, 'complete')
                .mockImplementation(async () =>
                    createToolCallMessage({
                        id: `call_${++count}`,
                        timezone: 'Shenzhen',
                    })
                );

            const execute = vi.spyOn(registry, 'execute')
                .mockRejectedValue(new Error('Invalid timezone'));

            await expect(
                agent.run(messages, { maxIterations: 3 })
            ).rejects.toThrow('Max iterations reached: 3');

            expect(complete).toHaveBeenCalledTimes(3);
            expect(execute).toHaveBeenCalledTimes(3);
        });

        it('should report serialization errors to LLM', async () => {
            vi.spyOn(llm, 'complete')
                .mockRejectedValue(new Error('Unexpected LLM call'))
                .mockResolvedValueOnce(
                    createToolCallMessage({
                        id: 'call_001',
                        timezone: 'Asia/Shanghai',
                    })
                )
                .mockResolvedValueOnce(
                    createTextMessage('工具结果无法处理')
                );

            const circular: Record<string, unknown> = {};
            circular.self = circular;

            vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce(circular);

            const result = await agent.run(messages);

            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(1);

            const toolMessage = result.messages.find(
                msg => msg.role === 'tool'
            );

            expect(JSON.parse(toolMessage!.content as string))
                .toEqual({
                    success: false,
                    error: expect.any(String),
                });
        });
    });

    describe('reserved final iteration', () => {
        it('最后一轮禁用工具并基于已有结果回答', async () => {
            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(
                    createToolCallMessage({
                        id: 'call_001',
                        timezone: 'Asia/Shanghai',
                    }),
                )
                .mockResolvedValueOnce(
                    createTextMessage('任务完成'),
                );

            const execute = vi.spyOn(registry, 'execute')
                .mockResolvedValueOnce('17:00:00');

            const before = structuredClone(messages);

            const result = await agent.run(messages, {
                maxIterations: 2,
                reserveFinalIteration: true,
            });

            expect(result.content).toBe('任务完成');
            expect(result.iterations).toBe(2);
            expect(result.toolCalls).toBe(1);

            expect(complete).toHaveBeenCalledTimes(2);
            expect(execute).toHaveBeenCalledTimes(1);

            const finalRequest = complete.mock.calls[1]?.[0];

            expect(finalRequest?.tools).toBeUndefined();
            expect(finalRequest?.toolChoice).toBeUndefined();

            expect(finalRequest?.messages[0]).toEqual({
                role: 'system',
                content: FINALIZATION_PROMPT,
            });

            expect(result.messages).not.toContainEqual({
                role: 'system',
                content: FINALIZATION_PROMPT,
            });

            expect(messages).toEqual(before);
        });

        it('最终轮次异常返回工具调用时不执行工具', async () => {
            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValue(
                    createToolCallMessage({
                        id: 'call_001',
                        timezone: 'Asia/Shanghai',
                    }),
                );

            const execute = vi.spyOn(registry, 'execute');

            await expect(agent.run(messages, {
                maxIterations: 1,
                reserveFinalIteration: true,
            })).rejects.toThrow(
                'Tool calls are not allowed in final iteration',
            );

            expect(complete).toHaveBeenCalledTimes(1);
            expect(execute).not.toHaveBeenCalled();
        });

        it('收尾指令参与 ContextManager 预算计算', async () => {
            const contextManager = new ContextManager(
                new HeuristicTokenEstimator(),
                {
                    contextWindow: 10000,
                    reservedOutputTokens: 1000,
                },
            );

            const prepare = vi.spyOn(contextManager, 'prepare');

            const runtime = new GraphAgentRuntime(
                llm,
                registry,
                contextManager,
            );

            vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(
                    createTextMessage('任务完成'),
                );

            const result = await runtime.run(messages, {
                maxIterations: 1,
                reserveFinalIteration: true,
            });

            expect(prepare).toHaveBeenCalledWith(
                [
                    {
                        role: 'system',
                        content: FINALIZATION_PROMPT,
                    },
                    ...messages,
                ],
                [],
            );

            expect(result.iterations).toBe(1);
            expect(result.toolCalls).toBe(0);
        });

        it('提前完成任务时不强制进入最终轮次', async () => {
            const complete = vi.spyOn(llm, 'complete')
                .mockResolvedValueOnce(
                    createTextMessage('任务完成'),
                );

            const result = await agent.run(messages, {
                maxIterations: 10,
                reserveFinalIteration: true,
            });

            expect(result.iterations).toBe(1);
            expect(complete).toHaveBeenCalledTimes(1);

            expect(complete.mock.calls[0]?.[0].toolChoice)
                .toBe('auto');
        });
    });
});