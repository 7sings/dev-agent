
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';

import { GraphAgentRuntime } from '../core/graph-agent.js';
import { LLMClient } from '../core/llm.js';
import type { ChatOptions } from '../core/llm.js';
import { ToolRegistry } from '../tools/registry.js';
import { ContextManager } from '../core/context-manager.js';
import type { TokenEstimator } from '../core/token-estimator.js';
import { defineTool } from '../tools/define-tool.js';
import type { Message } from '../types.js';

import type {
    ChatCompletionMessage,
    ChatCompletionMessageToolCall,
    ChatCompletionTool,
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

// ===== Helpers =====

function assistant(
    content: string | null,
    toolCalls?: ChatCompletionMessageToolCall[],
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content,
        refusal: null,
        ...(toolCalls ? { tool_calls: toolCalls } : {}),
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

function createMessages(
    content = 'Hello',
): Message[] {
    return [
        {
            role: 'system',
            content: 'You are a coding assistant',
        },
        {
            role: 'user',
            content,
        },
    ];
}

function createRegistry() {
    const registry = new ToolRegistry();

    const executions: string[] = [];

    registry.register(
        defineTool({
            name: 'echo',
            description: 'Echo text',
            parameters: z.strictObject({
                text: z.string(),
            }),
            async execute(args) {
                executions.push(args.text);
                return args.text;
            },
        })
    );

    return {
        registry,
        executions,
    };
}

class MockLLM extends LLMClient {
    readonly requests: ChatOptions[] = [];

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

        this.requests.push({
            ...options,
            messages: structuredClone(options.messages),
            tools: structuredClone(options.tools),
        });

        return this.handler(options, index);
    }
}

function sequence(
    ...responses: ChatCompletionMessage[]
): MockLLM {
    return new MockLLM((_, index) => {
        const response = responses[index];

        assert.ok(
            response,
            `Unexpected model call: ${index + 1}`
        );

        return response;
    });
}

function getToolMessages(messages: Message[]) {
    return messages.filter(
        message => message.role === 'tool'
    );
}

function getToolResult(
    message: Message | undefined,
) {
    assert.ok(message);
    assert.equal(message.role, 'tool');

    if (typeof message.content !== 'string') {
        throw new Error('Expected string tool content');
    }

    return JSON.parse(message.content);
}

const estimator: TokenEstimator = {
    estimateText: () => 10,
    estimateMessage: () => 10,

    estimateMessages(messages) {
        return messages.length * 10;
    },

    estimateTools(
        _tools: readonly ChatCompletionTool[],
    ) {
        return 0;
    },
};

console.log('\n🧪 GraphAgentRuntime Loop Tests\n');

// ========================================
// 1. 基础模型调用
// ========================================

await test('Case 1: 模型直接回答', async () => {
    const { registry } = createRegistry();
    const llm = sequence(assistant('Done'));

    const runtime = new GraphAgentRuntime(llm, registry);

    const result = await runtime.run(createMessages());

    assert.equal(result.content, 'Done');
    assert.equal(result.iterations, 1);
    assert.equal(result.toolCalls, 0);
    assert.equal(result.messages.length, 3);
    assert.equal(llm.requests.length, 1);
});

await test('Case 2: 不修改输入消息', async () => {
    const { registry } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(assistant('Done')),
        registry,
    );

    const messages = createMessages();
    const before = structuredClone(messages);

    const result = await runtime.run(messages);

    assert.deepEqual(messages, before);
    assert.deepEqual(result.messages, [
        ...before,
        assistant('Done'),
    ]);
});

await test('Case 3: 模型请求参数正确', async () => {
    const { registry } = createRegistry();
    const llm = sequence(assistant('Done'));

    const runtime = new GraphAgentRuntime(llm, registry);
    const messages = createMessages();

    await runtime.run(messages);

    const request = llm.requests[0];

    assert.ok(request);
    assert.deepEqual(request.messages, messages);
    assert.deepEqual(request.tools, registry.getSchemas());
    assert.equal(request.toolChoice, 'auto');
    assert.equal(request.maxRetries, 0);
});

await test('Case 4: 空字符串答案抛出异常', async () => {
    const { registry } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(assistant('')),
        registry,
    );

    await assert.rejects(
        () => runtime.run(createMessages()),
        /No content in assistant message/,
    );
});

await test('Case 5: null 答案抛出异常', async () => {
    const { registry } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(assistant(null)),
        registry,
    );

    await assert.rejects(
        () => runtime.run(createMessages()),
        /No content in assistant message/,
    );
});

// ========================================
// 2. 工具执行与协议
// ========================================

await test('Case 6: 一轮工具调用后正常回答', async () => {
    const { registry, executions } = createRegistry();

    const llm = sequence(
        assistant(null, [toolCall()]),
        assistant('Tool completed'),
    );

    const runtime = new GraphAgentRuntime(llm, registry);

    const result = await runtime.run(createMessages());

    assert.equal(result.content, 'Tool completed');
    assert.equal(result.iterations, 2);
    assert.equal(result.toolCalls, 1);
    assert.deepEqual(executions, ['hello']);

    assert.deepEqual(
        result.messages.map(m => m.role),
        ['system', 'user', 'assistant', 'tool', 'assistant'],
    );
});

await test('Case 7: Tool Message 保留调用 ID', async () => {
    const { registry } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [
                toolCall('echo', '{"text":"A"}', 'unique_id'),
            ]),
            assistant('Done'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());

    const message = getToolMessages(result.messages)[0];

    assert.ok(message);
    assert.equal(message.tool_call_id, 'unique_id');
});

await test('Case 8: 工具成功结果符合统一协议', async () => {
    const { registry } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [toolCall()]),
            assistant('Done'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());

    assert.deepEqual(
        getToolResult(getToolMessages(result.messages)[0]),
        {
            success: true,
            data: 'hello',
        },
    );
});

await test('Case 9: 单轮多个工具保持执行顺序', async () => {
    const { registry, executions } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [
                toolCall('echo', '{"text":"A"}', 'a'),
                toolCall('echo', '{"text":"B"}', 'b'),
                toolCall('echo', '{"text":"C"}', 'c'),
            ]),
            assistant('Done'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());

    assert.equal(result.iterations, 2);
    assert.equal(result.toolCalls, 3);
    assert.deepEqual(executions, ['A', 'B', 'C']);

    assert.deepEqual(
        getToolMessages(result.messages).map(
            message => message.tool_call_id,
        ),
        ['a', 'b', 'c'],
    );
});

await test('Case 10: 下一轮模型收到完整工具结果', async () => {
    const { registry } = createRegistry();

    const firstResponse = assistant(null, [toolCall()]);

    const llm = new MockLLM((options, index) => {
        if (index === 0) {
            return firstResponse;
        }

        assert.deepEqual(
            options.messages.at(-2),
            firstResponse,
        );

        const observation = getToolResult(
            options.messages.at(-1),
        );

        assert.deepEqual(observation, {
            success: true,
            data: 'hello',
        });

        return assistant(`Observed: ${observation.data}`);
    });

    const runtime = new GraphAgentRuntime(llm, registry);

    const result = await runtime.run(createMessages());

    assert.equal(result.content, 'Observed: hello');
});

await test('Case 11: 多轮工具调用正确累加', async () => {
    const { registry, executions } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [
                toolCall('echo', '{"text":"A"}', 'a'),
                toolCall('echo', '{"text":"B"}', 'b'),
            ]),
            assistant(null, [
                toolCall('echo', '{"text":"C"}', 'c'),
            ]),
            assistant('Done'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());

    assert.equal(result.iterations, 3);
    assert.equal(result.toolCalls, 3);
    assert.equal(result.messages.length, 8);
    assert.deepEqual(executions, ['A', 'B', 'C']);
});

await test('Case 12: 空 tool_calls 数组进入成功分支', async () => {
    const { registry } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(assistant('Done', [])),
        registry,
    );

    const result = await runtime.run(createMessages());

    assert.equal(result.content, 'Done');
    assert.equal(result.iterations, 1);
    assert.equal(result.toolCalls, 0);
});

// ========================================
// 3. 工具异常恢复
// ========================================

await test('Case 13: 未知工具错误可恢复', async () => {
    const { registry } = createRegistry();

    const llm = new MockLLM((options, index) => {
        if (index === 0) {
            return assistant(null, [
                toolCall('unknown_tool', '{}'),
            ]);
        }

        const result = getToolResult(
            options.messages.at(-1),
        );

        assert.equal(result.success, false);
        assert.equal(result.error, 'Tool is not active: unknown_tool');

        return assistant('Recovered');
    });

    const runtime = new GraphAgentRuntime(llm, registry);
    const result = await runtime.run(createMessages());

    assert.equal(result.content, 'Recovered');
    assert.equal(result.toolCalls, 1);
    assert.equal(result.iterations, 2);
});

await test('Case 14: 非法 JSON 参数转换为失败消息', async () => {
    const { registry, executions } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [toolCall('echo', '{invalid')]),
            assistant('Recovered'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());

    assert.equal(
        getToolResult(getToolMessages(result.messages)[0])
            .success,
        false,
    );

    assert.equal(executions.length, 0);
});

await test('Case 15: Zod 参数错误转换为失败消息', async () => {
    const { registry, executions } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [
                toolCall('echo', '{"text":123}'),
            ]),
            assistant('Recovered'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());

    assert.equal(
        getToolResult(getToolMessages(result.messages)[0])
            .success,
        false,
    );

    assert.equal(executions.length, 0);
});

await test('Case 16: 工具业务异常转换为失败消息', async () => {
    const { registry } = createRegistry();

    registry.register(
        defineTool({
            name: 'broken',
            description: 'Broken tool',
            parameters: z.strictObject({}),
            async execute() {
                throw new Error('Tool failed');
            },
        }),
    );

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [toolCall('broken', '{}')]),
            assistant('Recovered'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());

    assert.deepEqual(
        getToolResult(getToolMessages(result.messages)[0]),
        {
            success: false,
            error: 'Tool failed',
        },
    );
});

await test('Case 17: undefined 工具结果被拒绝', async () => {
    const { registry } = createRegistry();

    registry.register(
        defineTool({
            name: 'empty_result',
            description: 'Empty result',
            parameters: z.strictObject({}),
            async execute() {
                return undefined;
            },
        }),
    );

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [
                toolCall('empty_result', '{}'),
            ]),
            assistant('Recovered'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());

    assert.deepEqual(
        getToolResult(getToolMessages(result.messages)[0]),
        {
            success: false,
            error: 'No result from tool: empty_result',
        },
    );
});

await test('Case 18: 一个工具失败不影响后续工具', async () => {
    const { registry, executions } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [
                toolCall('unknown', '{}', 'a'),
                toolCall('echo', '{"text":"B"}', 'b'),
            ]),
            assistant('Done'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages());
    const observations = getToolMessages(result.messages);

    assert.equal(result.toolCalls, 2);
    assert.equal(getToolResult(observations[0]).success, false);
    assert.equal(getToolResult(observations[1]).success, true);
    assert.deepEqual(executions, ['B']);
});

// ========================================
// 4. 预算边界
// ========================================

await test('Case 19: 非法 maxIterations 被拒绝', async () => {
    const { registry } = createRegistry();
    const llm = sequence(assistant('Done'));

    const runtime = new GraphAgentRuntime(llm, registry);

    for (const maxIterations of [0, -1, 1.5, NaN, Infinity]) {
        await assert.rejects(
            () => runtime.run(createMessages(), {
                maxIterations,
            }),
            /Invalid maxIterations/,
        );
    }

    assert.equal(llm.requests.length, 0);
});

await test('Case 20: 最后一轮返回答案正常成功', async () => {
    const { registry } = createRegistry();

    const runtime = new GraphAgentRuntime(
        sequence(
            assistant(null, [toolCall()]),
            assistant('Done'),
        ),
        registry,
    );

    const result = await runtime.run(createMessages(), {
        maxIterations: 2,
    });

    assert.equal(result.content, 'Done');
    assert.equal(result.iterations, 2);
    assert.equal(result.toolCalls, 1);
});

await test('Case 21: 最后一轮工具仍然执行', async () => {
    const { registry, executions } = createRegistry();

    const llm = sequence(
        assistant(null, [
            toolCall('echo', '{"text":"A"}', 'a'),
        ]),
        assistant(null, [
            toolCall('echo', '{"text":"B"}', 'b'),
        ]),
    );

    const runtime = new GraphAgentRuntime(llm, registry);

    await assert.rejects(
        () => runtime.run(createMessages(), {
            maxIterations: 2,
        }),
        /Max iterations reached: 2/,
    );

    assert.equal(llm.requests.length, 2);
    assert.deepEqual(executions, ['A', 'B']);
});

await test('Case 22: 单轮预算依然执行本轮工具', async () => {
    const { registry, executions } = createRegistry();

    const llm = sequence(
        assistant(null, [toolCall()]),
    );

    const runtime = new GraphAgentRuntime(llm, registry);

    await assert.rejects(
        () => runtime.run(createMessages(), {
            maxIterations: 1,
        }),
        /Max iterations reached: 1/,
    );

    assert.equal(llm.requests.length, 1);
    assert.deepEqual(executions, ['hello']);
});

await test('Case 23: 大预算不会提前触发 Graph recursionLimit', async () => {
    const { registry, executions } = createRegistry();

    const maxIterations = 20;

    const llm = new MockLLM((_, index) => {
        return assistant(null, [
            toolCall(
                'echo',
                JSON.stringify({ text: String(index) }),
                `call_${index}`,
            ),
        ]);
    });

    const runtime = new GraphAgentRuntime(llm, registry);

    await assert.rejects(
        () => runtime.run(createMessages(), {
            maxIterations,
        }),
        /Max iterations reached: 20/,
    );

    assert.equal(llm.requests.length, 20);
    assert.equal(executions.length, 20);
});

// ========================================
// 5. 上下文管理
// ========================================

await test('Case 24: 裁剪模型输入但保留完整历史', async () => {
    const { registry } = createRegistry();

    const messages: Message[] = [
        { role: 'system', content: 'System' },
        { role: 'user', content: 'Old question' },
        { role: 'assistant', content: 'Old answer' },
        { role: 'user', content: 'Current question' },
    ];

    const manager = new ContextManager(estimator, {
        contextWindow: 30,
        reservedOutputTokens: 10,
    });

    const llm = sequence(assistant('Current answer'));

    const runtime = new GraphAgentRuntime(
        llm,
        registry,
        manager,
    );

    const result = await runtime.run(messages);

    assert.deepEqual(llm.requests[0]?.messages, [
        messages[0],
        messages[3],
    ]);

    assert.deepEqual(result.messages, [
        ...messages,
        assistant('Current answer'),
    ]);
});

await test('Case 25: 上下文预算不足不调用模型', async () => {
    const { registry } = createRegistry();

    const manager = new ContextManager(estimator, {
        contextWindow: 20,
        reservedOutputTokens: 10,
    });

    const llm = sequence(assistant('Unexpected'));

    const runtime = new GraphAgentRuntime(
        llm,
        registry,
        manager,
    );

    await assert.rejects(
        () => runtime.run(createMessages()),
        /Model context is not enough/,
    );

    assert.equal(llm.requests.length, 0);
});

// ========================================
// 6. 取消与异常传播
// ========================================

await test('Case 26: 已取消任务不会调用模型', async () => {
    const { registry } = createRegistry();

    const controller = new AbortController();
    const reason = new Error('Cancelled before run');

    controller.abort(reason);

    const llm = sequence(assistant('Unexpected'));
    const runtime = new GraphAgentRuntime(llm, registry);

    await assert.rejects(
        () => runtime.run(createMessages(), {
            signal: controller.signal,
        }),
        error => error === reason,
    );

    assert.equal(llm.requests.length, 0);
});

await test('Case 27: 模型能够收到取消信号', async () => {
    const { registry } = createRegistry();

    const controller = new AbortController();

    const llm = new MockLLM(options => {
        assert.ok(options.signal);
        assert.equal(options.signal.aborted, false);

        return assistant('Done');
    });

    const runtime = new GraphAgentRuntime(llm, registry);

    await runtime.run(createMessages(), {
        signal: controller.signal,
    });

    assert.equal(llm.requests.length, 1);
});

await test('Case 28: 模型调用期间取消', async () => {
    const { registry } = createRegistry();

    const controller = new AbortController();

    let observedAbort = false;

    const llm = new MockLLM(async options => {
        const signal = options.signal;

        assert.ok(signal);

        return new Promise<ChatCompletionMessage>(
            (resolve, reject) => {
                function onAbort() {
                    observedAbort = true;
                    clearTimeout(timer);
                    reject(signal?.reason);
                }

                const timer = setTimeout(() => {
                    signal.removeEventListener('abort', onAbort);
                    resolve(assistant('Unexpected'));
                }, 500);

                signal.addEventListener('abort', onAbort, {
                    once: true,
                });

                controller.abort(new Error('Cancelled'));
            },
        );
    });

    const runtime = new GraphAgentRuntime(llm, registry);

    await assert.rejects(
        () => runtime.run(createMessages(), {
            signal: controller.signal,
        }),
    );

    assert.equal(observedAbort, true);
    assert.equal(llm.requests.length, 1);
});

await test('Case 29: 工具取消后不执行本批次剩余工具', async () => {
    const { registry, executions } = createRegistry();

    const controller = new AbortController();

    let cancelToolExecuted = false;

    registry.register(
        defineTool({
            name: 'cancel_tool',
            description: 'Cancel current task',
            parameters: z.strictObject({}),
            async execute() {
                cancelToolExecuted = true;

                controller.abort(
                    new Error('Cancelled during tool execution'),
                );

                // 模拟工具没有主动响应取消，仍然返回结果
                return 'Unexpected result';
            },
        }),
    );

    const llm = sequence(
        assistant(null, [
            toolCall('echo', '{"text":"A"}', 'a'),
            toolCall('cancel_tool', '{}', 'b'),
            toolCall('echo', '{"text":"C"}', 'c'),
        ]),
        assistant('Unexpected'),
    );

    const runtime = new GraphAgentRuntime(llm, registry);

    await assert.rejects(
        () => runtime.run(createMessages(), {
            signal: controller.signal,
        }),
    );

    assert.equal(cancelToolExecuted, true);
    assert.deepEqual(executions, ['A']);
    assert.equal(llm.requests.length, 1);
});

await test('Case 30: 模型异常直接传播', async () => {
    const { registry } = createRegistry();

    const llm = new MockLLM(() => {
        throw new Error('Mock LLM failed');
    });

    const runtime = new GraphAgentRuntime(llm, registry);

    await assert.rejects(
        () => runtime.run(createMessages()),
        /Mock LLM failed/,
    );
});

// ========================================
// 7. 状态与并发隔离
// ========================================

await test('Case 31: 重复运行不会残留历史状态', async () => {
    const { registry } = createRegistry();

    const llm = new MockLLM(options => {
        return assistant(
            `Reply to ${options.messages.at(-1)?.content}`,
        );
    });

    const runtime = new GraphAgentRuntime(llm, registry);

    const a = await runtime.run(createMessages('A'));
    const b = await runtime.run(createMessages('B'));

    assert.equal(a.content, 'Reply to A');
    assert.equal(b.content, 'Reply to B');

    assert.equal(a.iterations, 1);
    assert.equal(b.iterations, 1);

    assert.equal(a.messages.length, 3);
    assert.equal(b.messages.length, 3);

    assert.equal(a.toolCalls, 0);
    assert.equal(b.toolCalls, 0);
});

await test('Case 32: 失败后再次运行不残留状态', async () => {
    const { registry } = createRegistry();

    const llm = new MockLLM((_, index) => {
        if (index === 0) {
            throw new Error('First run failed');
        }

        return assistant('Second run succeeded');
    });

    const runtime = new GraphAgentRuntime(llm, registry);

    await assert.rejects(
        () => runtime.run(createMessages('First')),
        /First run failed/,
    );

    const result = await runtime.run(
        createMessages('Second'),
    );

    assert.equal(result.content, 'Second run succeeded');
    assert.equal(result.iterations, 1);
    assert.equal(result.messages.length, 3);
});

await test('Case 33: 并发任务预算与工具配置隔离', async () => {
    const { registry } = createRegistry();

    let release!: () => void;
    let notifyEntered!: () => void;

    const gate = new Promise<void>(resolve => {
        release = resolve;
    });

    const entered = new Promise<void>(resolve => {
        notifyEntered = resolve;
    });

    const llm = new MockLLM(async options => {
        const lastMessage = options.messages.at(-1);

        if (lastMessage?.role === 'tool') {
            return assistant('B completed');
        }

        if (lastMessage?.content === 'Task A') {
            notifyEntered();
            await gate;
        }

        return assistant(null, [toolCall()]);
    });

    const runtime = new GraphAgentRuntime(llm, registry);

    const taskA = runtime.run(createMessages('Task A'), {
        maxIterations: 1,
    });

    const rejectionA = assert.rejects(
        taskA,
        /Max iterations reached: 1/,
    );

    try {
        await Promise.race([
            entered,
            rejectionA.then(() => {
                throw new Error('Task A ended prematurely');
            }),
        ]);

        registry.register(
            defineTool({
                name: 'second_tool',
                description: 'Second tool',
                parameters: z.strictObject({}),
                async execute() {
                    return 'second';
                },
            }),
        );

        const resultB = await runtime.run(
            createMessages('Task B'),
            { maxIterations: 2 },
        );

        release();
        await rejectionA;

        assert.equal(resultB.content, 'B completed');
        assert.equal(resultB.iterations, 2);
        assert.equal(resultB.toolCalls, 1);

        const requestsA = llm.requests.filter(
            request => request.messages.some(
                m => m.role === 'user' &&
                    m.content === 'Task A',
            ),
        );

        const requestsB = llm.requests.filter(
            request => request.messages.some(
                m => m.role === 'user' &&
                    m.content === 'Task B',
            ),
        );

        assert.equal(requestsA.length, 1);
        assert.equal(requestsB.length, 2);

        for (const request of requestsA) {
            assert.equal(request.tools?.length, 1);
        }

        for (const request of requestsB) {
            assert.equal(request.tools?.length, 2);
        }
    } finally {
        release();
        await rejectionA.catch(() => { });
    }
});

// ===== Report =====

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${passed + failed}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
