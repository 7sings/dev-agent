
import assert from 'node:assert/strict';
import { z } from 'zod';

import { LLMClient } from '../core/llm.js';
import { GraphAgentRuntime } from '../core/graph-agent.js';

import { ToolRegistry } from '../tools/registry.js';
import { defineTool } from '../tools/define-tool.js';
import {
    createScopedRegistry,
} from '../tools/scoped-registry.js';
import {
    createSubagentTool,
} from '../tools/subagent-tool.js';

import type { Message } from '../types.js';
import type {
    ChatCompletionMessage,
} from 'openai/resources/chat/completions';

// ========================================
// Part 1: Mock LLM infrastructure
// ========================================

function answer(content: string): ChatCompletionMessage {
    return {
        role: 'assistant',
        content,
        refusal: null,
    };
}

function toolCall(
    id: string,
    name: string,
    args: unknown,
): ChatCompletionMessage {
    return {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: [
            {
                type: 'function',
                id,
                function: {
                    name,
                    arguments: JSON.stringify(args),
                },
            },
        ],
    };
}

type ModelRequest = Omit<
    Parameters<LLMClient['complete']>[0],
    'signal'
>;

function createMockLLM(
    name: string,
    responses: ChatCompletionMessage[],
) {
    const llm = new LLMClient({
        apiKey: 'test-key',
        baseURL: 'https://example.invalid',
        model: 'mock',
    });

    const requests: ModelRequest[] = [];

    llm.complete = async ({
        signal,
        ...request
    }) => {
        signal?.throwIfAborted();

        const response = responses[requests.length];

        if (!response) {
            throw new Error(
                `Unexpected model call: ${name}`
            );
        }

        requests.push(structuredClone(request));

        console.log(
            `[${name}] Model call #${requests.length}`
        );

        console.log(
            `[${name}] Messages:`,
            request.messages.map(message => message.role)
        );

        return structuredClone(response);
    };

    return { llm, requests };
}

// ========================================
// Part 2: Mock responses
// ========================================

const parentModel = createMockLLM('Parent', [
    toolCall(
        'parent_call_1',
        'delegate_review',
        {
            task: 'Find TODO comments in src/index.ts',
        }
    ),
    answer('Review completed: found 2 TODO comments.'),
]);

const childModel = createMockLLM('Child', [
    toolCall(
        'child_call_1',
        'search_code',
        {
            query: 'TODO',
        }
    ),
    answer('Found 2 TODO comments.'),
]);

// ========================================
// Part 3: Parent Registry
// ========================================

const parentRegistry = new ToolRegistry();

let searchExecutions = 0;

const searchTool = defineTool({
    name: 'search_code',
    description: 'Search source code',
    parameters: z.strictObject({
        query: z.string().min(1),
    }),

    async execute(args, signal) {
        signal?.throwIfAborted();

        searchExecutions++;

        console.log('[Tool] search_code:', args.query);

        return {
            matches: [
                {
                    file: 'src/index.ts',
                    line: 2,
                    text: '// TODO: validate',
                },
                {
                    file: 'src/index.ts',
                    line: 4,
                    text: '// TODO: add tests',
                },
            ],

            // 用于验证原始工具结果没有进入父 Agent
            internalPayload: 'CHILD_ONLY_PAYLOAD',
        };
    },
});

parentRegistry.register(searchTool);

// ========================================
// Part 4: Build Child Runtime
// ========================================

// TODO 1:
// 使用 createScopedRegistry 创建 childRegistry
// 仅允许 search_code
const childRegistry = createScopedRegistry(parentRegistry, ['search_code']);

// TODO 2:
// 创建 childRuntime
// 使用 childModel.llm 和 childRegistry
const childRuntime = new GraphAgentRuntime(childModel.llm, childRegistry);
// ========================================
// Part 5: Register Subagent Tool
// ========================================


// TODO 3:
// 调用 createSubagentTool
//
// name: delegate_review
// description: Delegate a code review task
// systemPrompt: You are a code review agent.
// runner: childRuntime
//
// agentOptions:
//   maxIterations: 3
//   llmMaxRetries: 0
//   llmTimeoutMs: 1000
//   toolTimeoutMs: 1000
const subagentTool = createSubagentTool({
    name: 'delegate_review',
    description: 'Delegate a code review task',
    systemPrompt: 'You are a code review agent.',
    runner: childRuntime,
    agentOptions: {
        maxIterations: 3,
        llmMaxRetries: 0,
        llmTimeoutMs: 1000,
        toolTimeoutMs: 1000
    }
});

// TODO 4:
// 将 delegate_review 注册到 parentRegistry
parentRegistry.register(subagentTool);
// ========================================
// Part 6: Build and Run Parent Runtime
// ========================================

// TODO 5:
// 创建 parentRuntime
// 使用 parentModel.llm 和 parentRegistry
const parentRuntime = new GraphAgentRuntime(parentModel.llm, parentRegistry);

const input: Message[] = [
    {
        role: 'system',
        content: 'You are a supervisor agent.',
    },
    {
        role: 'user',
        content: 'Review the TODO comments in this project.',
    },
];

// TODO 6:
// 调用 parentRuntime.run(input, options)
//
// maxIterations: 3
// llmMaxRetries: 0
// llmTimeoutMs: 1000
// toolTimeoutMs: 5000
//
// 将返回值命名为 result
const result = await parentRuntime.run(input, {
    maxIterations: 3,
    llmMaxRetries: 0,
    llmTimeoutMs: 1000,
    toolTimeoutMs: 5000
})

// ========================================
// Part 7: Verification
// ========================================

// 完成 TODO 后取消下面的注释


assert.equal(
    result.content,
    'Review completed: found 2 TODO comments.'
);

assert.equal(result.iterations, 2);
assert.equal(result.toolCalls, 1);

assert.equal(parentModel.requests.length, 2);
assert.equal(childModel.requests.length, 2);
assert.equal(searchExecutions, 1);

assert.equal(
    childRegistry.get('delegate_review'),
    undefined
);

assert.deepEqual(
    parentModel.requests.map(
        request => request.messages.length
    ),
    [2, 4]
);

assert.deepEqual(
    childModel.requests.map(
        request => request.messages.length
    ),
    [2, 4]
);

const parentToolMessage = result.messages.find(
    message => message.role === 'tool'
);

assert.ok(parentToolMessage);
assert.ok(typeof parentToolMessage.content === 'string');

assert.equal(
    parentToolMessage.tool_call_id,
    'parent_call_1'
);

assert.deepEqual(
    JSON.parse(parentToolMessage.content),
    {
        success: true,
        data: {
            content: 'Found 2 TODO comments.',
            iterations: 2,
            toolCalls: 1,
        },
    }
);

const parentHistory = JSON.stringify(result.messages);

assert.ok(
    !parentHistory.includes('CHILD_ONLY_PAYLOAD')
);

assert.ok(
    !parentHistory.includes('child_call_1')
);

assert.ok(
    !parentHistory.includes('You are a code review agent.')
);

assert.ok(
    JSON.stringify(childModel.requests)
        .includes('CHILD_ONLY_PAYLOAD')
);

assert.equal(input.length, 2);

console.log('\n========== Integration Result ==========');

console.log('Parent iterations:', result.iterations);
console.log('Parent tool calls:', result.toolCalls);
console.log('Child model calls:', childModel.requests.length);
console.log('Total model calls:',
    parentModel.requests.length + childModel.requests.length
);

console.log('\nParent Tool Message:');
console.log(
    JSON.stringify(
        JSON.parse(parentToolMessage.content),
        null,
        2
    )
);

console.log('\n✅ Parent-child integration passed');

