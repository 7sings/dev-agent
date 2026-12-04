
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import {
    APIConnectionError,
    APIError,
} from 'openai';

import type {
    ChatCompletionMessage,
} from 'openai/resources';

import {
    AgentRuntime,
} from '../core/agent.js';

import type {
    AgentRunner,
    AgentOptions,
} from '../core/agent.js';

import {
    GraphAgentRuntime,
} from '../core/graph-agent.js';

import { LLMClient } from '../core/llm.js';
import type { ChatOptions } from '../core/llm.js';

import { ToolRegistry } from '../tools/registry.js';
import { TimeoutError } from '../utils/reliability.js';
import type { Message } from '../types.js';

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

function assistant(
    content = 'Done',
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content,
        refusal: null,
    };
}

function messages(): Message[] {
    return [
        { role: 'system', content: 'You are an assistant' },
        { role: 'user', content: 'Hello' },
    ];
}

function httpError(status: number) {
    return new APIError(
        status,
        undefined,
        `HTTP ${status}`,
        undefined,
    );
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

        this.requests.push(options);

        return this.handler(options, index);
    }
}

// 同一套测试，分别运行两个 Runtime
const factories: {
    name: string;
    create: (llm: LLMClient) => AgentRunner;
}[] = [
        {
            name: 'AgentRuntime',
            create: llm =>
                new AgentRuntime(llm, new ToolRegistry()),
        },
        {
            name: 'GraphAgentRuntime',
            create: llm =>
                new GraphAgentRuntime(llm, new ToolRegistry()),
        },
    ];

console.log('\n🧪 Agent Reliability Tests\n');

for (const factory of factories) {
    const { name, create } = factory;

    console.log(`\n--- ${name} ---\n`);

    await test(`${name}: 正常请求不重试`, async () => {
        const llm = new MockLLM(() => assistant());

        const result = await create(llm).run(messages());

        assert.equal(result.content, 'Done');
        assert.equal(result.iterations, 1);
        assert.equal(llm.requests.length, 1);
        assert.equal(llm.requests[0]?.maxRetries, 0);
    });

    await test(`${name}: HTTP 429 后恢复`, async () => {
        const llm = new MockLLM((_, index) => {
            if (index === 0) {
                throw httpError(429);
            }

            return assistant('Recovered');
        });

        const result = await create(llm).run(messages(), {
            maxIterations: 1,
            llmMaxRetries: 1,
        });

        assert.equal(result.content, 'Recovered');
        assert.equal(result.iterations, 1);
        assert.equal(result.messages.length, 3);
        assert.equal(llm.requests.length, 2);
    });

    await test(`${name}: HTTP 500 后恢复`, async () => {
        const llm = new MockLLM((_, index) => {
            if (index === 0) {
                throw httpError(500);
            }

            return assistant();
        });

        const result = await create(llm).run(messages(), {
            llmMaxRetries: 1,
        });

        assert.equal(result.iterations, 1);
        assert.equal(llm.requests.length, 2);
    });

    await test(`${name}: 网络连接错误后恢复`, async () => {
        const llm = new MockLLM((_, index) => {
            if (index === 0) {
                throw new APIConnectionError({
                    message: 'Network failed',
                });
            }

            return assistant();
        });

        await create(llm).run(messages(), {
            llmMaxRetries: 1,
        });

        assert.equal(llm.requests.length, 2);
    });

    await test(`${name}: HTTP 408 后恢复`, async () => {
        const llm = new MockLLM((_, index) => {
            if (index === 0) {
                throw httpError(408);
            }

            return assistant();
        });

        await create(llm).run(messages(), {
            llmMaxRetries: 1,
        });

        assert.equal(llm.requests.length, 2);
    });

    await test(`${name}: HTTP 400 不重试`, async () => {
        const llm = new MockLLM(() => {
            throw httpError(400);
        });

        await assert.rejects(
            () => create(llm).run(messages(), {
                llmMaxRetries: 2,
            }),
            /HTTP 400/,
        );

        assert.equal(llm.requests.length, 1);
    });

    await test(`${name}: HTTP 401 不重试`, async () => {
        const llm = new MockLLM(() => {
            throw httpError(401);
        });

        await assert.rejects(
            () => create(llm).run(messages(), {
                llmMaxRetries: 2,
            }),
            /HTTP 401/,
        );

        assert.equal(llm.requests.length, 1);
    });

    await test(`${name}: 未知异常不重试`, async () => {
        const llm = new MockLLM(() => {
            throw new Error('Unknown failure');
        });

        await assert.rejects(
            () => create(llm).run(messages()),
            /Unknown failure/,
        );

        assert.equal(llm.requests.length, 1);
    });

    await test(`${name}: 重试预算耗尽`, async () => {
        const llm = new MockLLM(() => {
            throw httpError(429);
        });

        await assert.rejects(
            () => create(llm).run(messages(), {
                llmMaxRetries: 2,
            }),
            /HTTP 429/,
        );

        assert.equal(llm.requests.length, 3);
    });

    await test(`${name}: maxRetries 为 0 时不重试`, async () => {
        const llm = new MockLLM(() => {
            throw httpError(429);
        });

        await assert.rejects(
            () => create(llm).run(messages(), {
                llmMaxRetries: 0,
            }),
            /HTTP 429/,
        );

        assert.equal(llm.requests.length, 1);
    });

    await test(`${name}: 模型超时且内部 Signal 被取消`, async () => {
        let observedAbort = false;

        const llm = new MockLLM(options => {
            const signal = options.signal;
            assert.ok(signal);

            return new Promise<ChatCompletionMessage>(
                (_, reject) => {
                    signal.addEventListener('abort', () => {
                        observedAbort = true;
                        reject(signal.reason);
                    }, { once: true });
                },
            );
        });

        await assert.rejects(
            () => create(llm).run(messages(), {
                llmTimeoutMs: 30,
                llmMaxRetries: 0,
            }),
            error => error instanceof TimeoutError,
        );

        assert.equal(observedAbort, true);
        assert.equal(llm.requests.length, 1);
        assert.equal(llm.requests[0]?.signal?.aborted, true);
    });

    await test(`${name}: 超时后重试使用新的 Signal`, async () => {
        const llm = new MockLLM((options, index) => {
            const signal = options.signal;
            assert.ok(signal);

            if (index === 0) {
                return new Promise<ChatCompletionMessage>(
                    (_, reject) => {
                        signal.addEventListener(
                            'abort',
                            () => reject(signal.reason),
                            { once: true },
                        );
                    },
                );
            }

            assert.equal(signal.aborted, false);

            return assistant('Recovered from timeout');
        });

        const result = await create(llm).run(messages(), {
            maxIterations: 1,
            llmTimeoutMs: 30,
            llmMaxRetries: 1,
        });

        assert.equal(result.content, 'Recovered from timeout');
        assert.equal(result.iterations, 1);
        assert.equal(result.messages.length, 3);
        assert.equal(llm.requests.length, 2);

        const firstSignal = llm.requests[0]?.signal;
        const secondSignal = llm.requests[1]?.signal;

        assert.ok(firstSignal);
        assert.ok(secondSignal);
        assert.notEqual(firstSignal, secondSignal);
        assert.equal(firstSignal.aborted, true);
        assert.equal(secondSignal.aborted, false);
    });

    await test(`${name}: 重试期间取消不会继续请求`, async () => {
        const controller = new AbortController();

        let timer: ReturnType<typeof setTimeout> | undefined;

        const llm = new MockLLM(() => {
            timer = setTimeout(() => {
                controller.abort(new Error('Cancelled during retry'));
            }, 20);

            throw httpError(429);
        });

        try {
            await assert.rejects(
                () => create(llm).run(messages(), {
                    llmMaxRetries: 2,
                    signal: controller.signal,
                }),
            );

            assert.equal(controller.signal.aborted, true);
            assert.equal(llm.requests.length, 1);
        } finally {
            clearTimeout(timer);
        }
    });

    await test(`${name}: 外部取消传播到内部模型请求`, async () => {
        const controller = new AbortController();

        let observedAbort = false;

        const llm = new MockLLM(options => {
            const signal = options.signal;
            assert.ok(signal);

            return new Promise<ChatCompletionMessage>(
                (_, reject) => {
                    signal.addEventListener('abort', () => {
                        observedAbort = true;
                        reject(signal.reason);
                    }, { once: true });

                    controller.abort(new Error('Cancelled'));
                },
            );
        });

        await assert.rejects(
            () => create(llm).run(messages(), {
                signal: controller.signal,
                llmMaxRetries: 2,
            }),
        );

        assert.equal(observedAbort, true);
        assert.equal(llm.requests.length, 1);
    });

    await test(`${name}: 非法可靠性配置不会调用模型`, async () => {
        const llm = new MockLLM(() => assistant());
        const runtime = create(llm);

        const cases: {
            options: AgentOptions;
            expected: RegExp;
        }[] = [
                {
                    options: { llmTimeoutMs: 0 },
                    expected: /Invalid llmTimeoutMs: 0/,
                },
                {
                    options: { llmTimeoutMs: Infinity },
                    expected: /Invalid llmTimeoutMs: Infinity/,
                },
                {
                    options: { llmMaxRetries: -1 },
                    expected: /Invalid llmMaxRetries: -1/,
                },
                {
                    options: { llmMaxRetries: 1.5 },
                    expected: /Invalid llmMaxRetries: 1.5/,
                },
                {
                    options: { toolTimeoutMs: 0 },
                    expected: /Invalid toolTimeoutMs: 0/,
                },
            ];

        for (const { options, expected } of cases) {
            await assert.rejects(
                () => runtime.run(messages(), options),
                expected,
            );
        }

        assert.equal(llm.requests.length, 0);
    });
}

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${passed + failed}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
