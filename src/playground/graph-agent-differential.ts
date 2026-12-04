
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';

import { AgentRuntime } from '../core/agent.js';
import type {
    AgentOptions,
    AgentResult,
    AgentRunner,
} from '../core/agent.js';

import { GraphAgentRuntime } from '../core/graph-agent.js';
import { LLMClient } from '../core/llm.js';
import type { ChatOptions } from '../core/llm.js';

import { ToolRegistry } from '../tools/registry.js';
import { defineTool } from '../tools/define-tool.js';
import type { Message } from '../types.js';

import type {
    ChatCompletionMessage,
    ChatCompletionMessageToolCall,
} from 'openai/resources';

let passed = 0;
let failed = 0;

const start = performance.now();
const originalLog = console.log;

async function test(
    name: string,
    fn: () => void | Promise<void>,
) {
    try {
        console.log = () => { };

        await fn();

        passed++;
        originalLog(`✅ ${name}`);
    } catch (error) {
        failed++;
        console.error(`❌ ${name}`);
        console.error(error);
    } finally {
        console.log = originalLog;
    }
}

// ========================================
// Helpers
// ========================================

function messages(): Message[] {
    return [
        { role: 'system', content: 'You are an assistant' },
        { role: 'user', content: 'Hello' },
    ];
}

function assistant(
    content: string | null,
    calls?: ChatCompletionMessageToolCall[],
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content,
        refusal: null,
        ...(calls ? { tool_calls: calls } : {}),
    };
}

function toolCall(
    name = 'echo',
    args = '{"text":"hello"}',
    id = 'call_1',
): ChatCompletionMessageToolCall {
    return {
        id,
        type: 'function',
        function: {
            name,
            arguments: args,
        },
    };
}

type RequestSnapshot = Pick<
    ChatOptions,
    'messages' | 'tools' | 'toolChoice' | 'maxRetries'
>;

class MockLLM extends LLMClient {
    readonly requests: RequestSnapshot[] = [];

    constructor(
        private readonly handler: (
            options: ChatOptions,
            index: number,
        ) =>
            | ChatCompletionMessage
            | Promise<ChatCompletionMessage>,
    ) {
        super({
            apiKey: 'mock-key',
            baseURL: 'http://127.0.0.1:1',
            model: 'mock-model',
        });
    }

    override async complete(
        options: ChatOptions,
    ): Promise<ChatCompletionMessage> {
        const index = this.requests.length;

        // 不比较 AbortSignal 实例本身，
        // 只保存具有业务意义的请求参数。
        this.requests.push(structuredClone({
            messages: options.messages,
            tools: options.tools,
            toolChoice: options.toolChoice,
            maxRetries: options.maxRetries,
        }));

        return this.handler(options, index);
    }
}

type RuntimeFactory = (
    llm: LLMClient,
    registry: ToolRegistry,
) => AgentRunner;

const factories: {
    name: string;
    create: RuntimeFactory;
}[] = [
        {
            name: 'AgentRuntime',
            create: (llm, registry) =>
                new AgentRuntime(llm, registry),
        },
        {
            name: 'GraphAgentRuntime',
            create: (llm, registry) =>
                new GraphAgentRuntime(llm, registry),
        },
    ];

// ========================================
// ToolRegistry Fixture
// ========================================

function createFixture() {
    const registry = new ToolRegistry();
    const executions: string[] = [];

    let timeoutAborts = 0;

    registry.register(
        defineTool({
            name: 'echo',
            description: 'Echo text',
            parameters: z.strictObject({
                text: z.string(),
            }),
            async execute(args) {
                executions.push(`echo:${args.text}`);
                return args.text;
            },
        }),
    );

    registry.register(
        defineTool({
            name: 'broken',
            description: 'Throw an error',
            parameters: z.strictObject({}),
            async execute() {
                executions.push('broken');
                throw new Error('Tool failed');
            },
        }),
    );

    registry.register(
        defineTool({
            name: 'empty_result',
            description: 'Return undefined',
            parameters: z.strictObject({}),
            async execute() {
                executions.push('empty_result');
                return undefined;
            },
        }),
    );

    registry.register(
        defineTool({
            name: 'bigint_result',
            description: 'Return BigInt',
            parameters: z.strictObject({}),
            async execute() {
                executions.push('bigint_result');
                return BigInt(100);
            },
        }),
    );

    registry.register(
        defineTool({
            name: 'slow',
            description: 'Wait until cancelled',
            parameters: z.strictObject({}),
            async execute(_args, signal) {
                executions.push('slow');

                assert.ok(signal);
                signal.throwIfAborted();

                return new Promise<string>((_, reject) => {
                    signal.addEventListener(
                        'abort',
                        () => {
                            timeoutAborts++;
                            reject(signal.reason);
                        },
                        { once: true },
                    );
                });
            },
        }),
    );

    return {
        registry,
        executions,
        getTimeoutAborts: () => timeoutAborts,
    };
}

// ========================================
// Differential Test Harness
// ========================================

type Outcome =
    | {
        success: true;
        result: AgentResult;
    }
    | {
        success: false;
        error: {
            name: string;
            message: string;
        };
    };

async function capture(
    fn: () => Promise<AgentResult>,
): Promise<Outcome> {
    try {
        return {
            success: true,
            result: await fn(),
        };
    } catch (error) {
        return {
            success: false,
            error: {
                name: error instanceof Error
                    ? error.name
                    : 'UnknownError',
                message: error instanceof Error
                    ? error.message
                    : String(error),
            },
        };
    }
}

async function executeScenario(
    factory: RuntimeFactory,
    responses: ChatCompletionMessage[],
    options: AgentOptions = {},
) {
    // 每次执行使用全新的依赖实例。
    const fixture = createFixture();

    const llm = new MockLLM((_, index) => {
        const response = responses[index];

        assert.ok(
            response,
            `Unexpected LLM request: ${index + 1}`,
        );

        return structuredClone(response);
    });

    const runtime = factory(llm, fixture.registry);

    const input = messages();
    const before = structuredClone(input);

    const outcome = await capture(
        () => runtime.run(input, options),
    );

    assert.deepEqual(input, before);

    return {
        outcome,
        requests: llm.requests,
        executions: fixture.executions,
        timeoutAborts: fixture.getTimeoutAborts(),
    };
}

async function compare(
    responses: ChatCompletionMessage[],
    options: AgentOptions = {},
) {
    const oldResult = await executeScenario(
        (llm, registry) => new AgentRuntime(llm, registry),
        responses,
        options,
    );

    const newResult = await executeScenario(
        (llm, registry) => new GraphAgentRuntime(llm, registry),
        responses,
        options,
    );

    assert.deepEqual(
        newResult.outcome,
        oldResult.outcome,
        'Outcome mismatch',
    );

    assert.deepEqual(
        newResult.requests,
        oldResult.requests,
        'LLM request trace mismatch',
    );

    assert.deepEqual(
        newResult.executions,
        oldResult.executions,
        'Tool execution trace mismatch',
    );

    assert.equal(
        newResult.timeoutAborts,
        oldResult.timeoutAborts,
        'Tool timeout abort count mismatch',
    );

    return newResult;
}

function requireSuccess(outcome: Outcome): AgentResult {
    if (!outcome.success) {
        throw new Error(
            `Expected success, got ${outcome.error.message}`,
        );
    }

    return outcome.result;
}

function requireFailure(
    outcome: Outcome,
    expectedMessage: RegExp,
) {
    if (outcome.success) {
        throw new Error('Expected failure, got success');
    }

    assert.match(outcome.error.message, expectedMessage);
}

function observations(result: AgentResult) {
    return result.messages.flatMap(message => {
        if (message.role !== 'tool') {
            return [];
        }

        assert.equal(typeof message.content, 'string');

        if (typeof message.content !== 'string') {
            throw new Error('Expected string content');
        }

        return [{
            id: message.tool_call_id,
            result: JSON.parse(message.content),
        }];
    });
}

console.log('\n🧪 Agent Differential Tests\n');

// ========================================
// 1. Core Behavior
// ========================================

await test('Case 1: 直接回答行为一致', async () => {
    const result = await compare([
        assistant('Done'),
    ]);

    const answer = requireSuccess(result.outcome);

    assert.equal(answer.content, 'Done');
    assert.equal(answer.iterations, 1);
    assert.equal(answer.toolCalls, 0);
});

await test('Case 2: 单轮工具调用行为一致', async () => {
    const result = await compare([
        assistant(null, [toolCall()]),
        assistant('Done'),
    ]);

    const answer = requireSuccess(result.outcome);

    assert.equal(answer.iterations, 2);
    assert.equal(answer.toolCalls, 1);
    assert.deepEqual(result.executions, ['echo:hello']);
});

await test('Case 3: 多轮多工具调用行为一致', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('echo', '{"text":"A"}', 'a'),
            toolCall('echo', '{"text":"B"}', 'b'),
        ]),
        assistant(null, [
            toolCall('echo', '{"text":"C"}', 'c'),
        ]),
        assistant('Done'),
    ]);

    const answer = requireSuccess(result.outcome);

    assert.equal(answer.iterations, 3);
    assert.equal(answer.toolCalls, 3);

    assert.deepEqual(
        result.executions,
        ['echo:A', 'echo:B', 'echo:C'],
    );
});

await test('Case 4: 普通工具异常恢复行为一致', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('unknown', '{}', 'a'),
            toolCall('broken', '{}', 'b'),
            toolCall('echo', '{"text":"C"}', 'c'),
        ]),
        assistant('Recovered'),
    ]);

    const answer = requireSuccess(result.outcome);

    assert.equal(answer.toolCalls, 3);

    assert.deepEqual(
        observations(answer).map(o => o.result.success),
        [false, false, true],
    );

    assert.deepEqual(
        result.executions,
        ['broken', 'echo:C'],
    );
});

await test('Case 5: 非法参数处理行为一致', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('echo', '{invalid', 'a'),
            toolCall('echo', '{"text":123}', 'b'),
        ]),
        assistant('Recovered'),
    ]);

    const answer = requireSuccess(result.outcome);

    assert.deepEqual(
        observations(answer).map(o => o.result.success),
        [false, false],
    );

    assert.equal(result.executions.length, 0);
});

await test('Case 6: 不可序列化结果处理一致', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('empty_result', '{}', 'a'),
            toolCall('bigint_result', '{}', 'b'),
        ]),
        assistant('Recovered'),
    ]);

    const answer = requireSuccess(result.outcome);

    assert.deepEqual(
        observations(answer).map(o => o.result.success),
        [false, false],
    );

    assert.deepEqual(
        result.executions,
        ['empty_result', 'bigint_result'],
    );
});

await test('Case 7: 最后一轮返回答案行为一致', async () => {
    const result = await compare([
        assistant(null, [toolCall()]),
        assistant('Done'),
    ], {
        maxIterations: 2,
    });

    const answer = requireSuccess(result.outcome);

    assert.equal(answer.iterations, 2);
});

await test('Case 8: 预算耗尽及工具副作用一致', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('echo', '{"text":"A"}', 'a'),
        ]),
        assistant(null, [
            toolCall('echo', '{"text":"B"}', 'b'),
        ]),
    ], {
        maxIterations: 2,
    });

    requireFailure(
        result.outcome,
        /Max iterations reached: 2/,
    );

    assert.equal(result.requests.length, 2);

    assert.deepEqual(
        result.executions,
        ['echo:A', 'echo:B'],
    );
});

await test('Case 9: 空答案异常一致', async () => {
    const result = await compare([
        assistant(null),
    ]);

    requireFailure(
        result.outcome,
        /No content in assistant message/,
    );
});

await test('Case 10: 非法配置异常一致', async () => {
    const result = await compare([
        assistant('Unexpected'),
    ], {
        toolTimeoutMs: -1,
    });

    requireFailure(
        result.outcome,
        /Invalid toolTimeoutMs: -1/,
    );

    assert.equal(result.requests.length, 0);
});

// ========================================
// 2. Tool Reliability
// ========================================

await test('Case 11: 工具超时转换为失败消息', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('slow', '{}'),
        ]),
        assistant('Recovered'),
    ], {
        toolTimeoutMs: 30,
    });

    const answer = requireSuccess(result.outcome);
    const records = observations(answer);

    assert.equal(records.length, 1);
    assert.equal(records[0]?.result.success, false);
    assert.match(
        records[0]?.result.error,
        /timeout|timed out/i,
    );

    assert.equal(result.timeoutAborts, 1);
    assert.deepEqual(result.executions, ['slow']);
    assert.equal(answer.toolCalls, 1);
    assert.equal(answer.iterations, 2);
});

await test('Case 12: 超时不阻止后续工具执行', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('echo', '{"text":"A"}', 'a'),
            toolCall('slow', '{}', 'b'),
            toolCall('echo', '{"text":"C"}', 'c'),
        ]),
        assistant('Done'),
    ], {
        toolTimeoutMs: 30,
        llmMaxRetries: 2,
    });

    const answer = requireSuccess(result.outcome);
    const records = observations(answer);

    assert.deepEqual(
        records.map(o => o.id),
        ['a', 'b', 'c'],
    );

    assert.deepEqual(
        records.map(o => o.result.success),
        [true, false, true],
    );

    assert.deepEqual(
        result.executions,
        ['echo:A', 'slow', 'echo:C'],
    );

    assert.equal(result.timeoutAborts, 1);
    assert.equal(answer.toolCalls, 3);
    assert.equal(answer.iterations, 2);
});

await test('Case 13: 工具超时不会自动重试', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('slow', '{}'),
        ]),
        assistant('Done'),
    ], {
        toolTimeoutMs: 30,
        llmMaxRetries: 3,
    });

    requireSuccess(result.outcome);

    assert.deepEqual(result.executions, ['slow']);
    assert.equal(result.timeoutAborts, 1);
    assert.equal(result.requests.length, 2);
});

await test('Case 14: 多个工具分别拥有超时预算', async () => {
    const result = await compare([
        assistant(null, [
            toolCall('slow', '{}', 'a'),
            toolCall('slow', '{}', 'b'),
        ]),
        assistant('Recovered'),
    ], {
        toolTimeoutMs: 30,
    });

    const answer = requireSuccess(result.outcome);

    assert.equal(result.timeoutAborts, 2);
    assert.deepEqual(result.executions, ['slow', 'slow']);
    assert.equal(answer.toolCalls, 2);
});

// ========================================
// 3. Cancellation Contract
// ========================================

for (const { name, create } of factories) {
    await test(`${name}: 保留模型取消的原始原因`, async () => {
        const controller = new AbortController();
        const reason = new Error('Original LLM abort reason');

        let observedAbort = false;

        const llm = new MockLLM(options => {
            const signal = options.signal;
            assert.ok(signal);

            return new Promise<ChatCompletionMessage>(
                (_, reject) => {
                    signal.addEventListener(
                        'abort',
                        () => {
                            observedAbort = true;
                            reject(signal.reason);
                        },
                        { once: true },
                    );

                    controller.abort(reason);
                },
            );
        });

        const runtime = create(llm, new ToolRegistry());

        await assert.rejects(
            () => runtime.run(messages(), {
                signal: controller.signal,
            }),
            error => error === reason,
        );

        assert.equal(observedAbort, true);
        assert.equal(llm.requests.length, 1);
    });

    await test(`${name}: 保留工具取消的原始原因`, async () => {
        const controller = new AbortController();
        const reason = new Error('Original tool abort reason');

        const { registry, executions } = createFixture();

        let observedAbort = false;

        registry.register(
            defineTool({
                name: 'cancel_tool',
                description: 'Cancel the current task',
                parameters: z.strictObject({}),
                async execute(_args, signal) {
                    executions.push('cancel_tool');

                    assert.ok(signal);

                    return new Promise<string>((_, reject) => {
                        signal.addEventListener(
                            'abort',
                            () => {
                                observedAbort = true;
                                reject(signal.reason);
                            },
                            { once: true },
                        );

                        controller.abort(reason);
                    });
                },
            }),
        );

        const llm = new MockLLM(() => assistant(null, [
            toolCall('echo', '{"text":"A"}', 'a'),
            toolCall('cancel_tool', '{}', 'b'),
            toolCall('echo', '{"text":"C"}', 'c'),
        ]));

        const runtime = create(llm, registry);

        await assert.rejects(
            () => runtime.run(messages(), {
                signal: controller.signal,
            }),
            error => error === reason,
        );

        assert.equal(observedAbort, true);
        assert.equal(llm.requests.length, 1);

        assert.deepEqual(
            executions,
            ['echo:A', 'cancel_tool'],
        );
    });
}

// ========================================
// Report
// ========================================

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${passed + failed}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
