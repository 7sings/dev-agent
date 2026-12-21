
import type {
    AgentOptions,
    ToolExecutionResult,
} from './agent.js';

import { APIConnectionError, APIError } from 'openai';

import { z } from 'zod';

import type { ChatOptions, LLMClient } from './llm.js';

import type {
    ChatCompletionMessage,
} from 'openai/resources';

import {
    isPositiveInteger,
    isNonNegativeInteger,
    isValidDelay,
    retry,
    withTimeout,
    TimeoutError,
} from '../utils/reliability.js';

import { ActiveToolSet } from '../tools/active-tool-set';


import type {
    ChatCompletionMessageToolCall,
} from 'openai/resources';

import type { ToolRegistry } from '../tools/registry.js';
import type { Message } from '../types.js';

export const FINALIZATION_PROMPT = [
    '当前是任务的最后一轮，所有工具均已禁用。',
    '请立即基于现有信息生成面向用户的最终答案。',
    '禁止请求工具，也不要输出任何模拟工具调用的文本或协议标记。',
    '如果现有证据不足，请明确说明已经确认的内容及信息局限。',
].join('\n');

export interface ResolvedAgentOptions {
    maxIterations: number;
    llmTimeoutMs: number;
    llmMaxRetries: number;
    toolTimeoutMs: number;
    signal?: AbortSignal;
    reserveFinalIteration?: boolean;

}

export function resolveAgentOptions(
    options: AgentOptions = {},
): ResolvedAgentOptions {
    // TODO 1：
    // 解构 options 并设置默认值
    //
    // maxIterations = 10
    // llmTimeoutMs = 60000
    // llmMaxRetries = 2
    // toolTimeoutMs = 10000
    // signal
    const { maxIterations = 10, llmTimeoutMs = 60000, llmMaxRetries = 2, toolTimeoutMs = 10000, signal, reserveFinalIteration = false } = options;

    // TODO 2：
    // 使用 isPositiveInteger 校验 maxIterations
    // 异常：Invalid maxIterations: xxx
    if (!isPositiveInteger(maxIterations)) {
        throw new Error(`Invalid maxIterations: ${maxIterations}`);
    }

    // TODO 3：
    // 使用 isValidDelay 校验 llmTimeoutMs
    // 异常：Invalid llmTimeoutMs: xxx
    if (!isValidDelay(llmTimeoutMs)) {
        throw new Error(`Invalid llmTimeoutMs: ${llmTimeoutMs}`);
    }

    // TODO 4：
    // 使用 isNonNegativeInteger 校验 llmMaxRetries
    // 异常：Invalid llmMaxRetries: xxx
    if (!isNonNegativeInteger(llmMaxRetries)) {
        throw new Error(`Invalid llmMaxRetries: ${llmMaxRetries}`);

    }

    // TODO 5：
    // 使用 isValidDelay 校验 toolTimeoutMs
    // 异常：Invalid toolTimeoutMs: xxx
    if (!isValidDelay(toolTimeoutMs)) {
        throw new Error(`Invalid toolTimeoutMs: ${toolTimeoutMs}`);
    }

    if (typeof reserveFinalIteration !== 'boolean') {
        throw new TypeError('Invalid param reserveFinalIteration type!');
    }

    // TODO 6：
    // 返回归一化后的配置
    return {
        maxIterations,
        llmMaxRetries,
        llmTimeoutMs,
        toolTimeoutMs,
        signal,
        reserveFinalIteration
    }
}

function shouldRetryLLMError(error: unknown): boolean {
    // TODO 1:
    // 判断是否为自研 TimeoutError
    if (error instanceof TimeoutError) {
        return true;
    }

    // TODO 2:
    // 判断是否为 SDK APIConnectionError
    if (error instanceof APIConnectionError) {
        return true;
    }

    // TODO 3:
    // 判断是否为 SDK APIError
    // 根据 status 决定是否重试
    if (error instanceof APIError) {
        const { status } = error;

        if (status === undefined) {
            return false;
        }

        return status === 408 ||
            status === 429 ||
            (status >= 500 && status < 600);
    }


    // TODO 4:
    // 其他未知异常默认不重试

    return false;
}


export async function completeWithReliability(
    llm: LLMClient,
    options: Omit<ChatOptions, 'signal' | 'maxRetries'>,
    config: {
        timeoutMs: number;
        maxRetries: number;
        signal?: AbortSignal;
        onTextDelta?: (delta: string) => void;
    },
): Promise<ChatCompletionMessage> {
    const {
        timeoutMs,
        maxRetries,
        signal: externalSignal,
        onTextDelta,
    } = config;

    let hasEmittedText = false;

    return retry(() => withTimeout(async internalSignal => {
        const requestOptions = {
            ...options,
            signal: internalSignal,
            maxRetries: 0,
        };

        // TODO 1:
        // 如果不存在 onTextDelta，保持原来的非流式调用
        if (!onTextDelta) {
            return await llm.complete(requestOptions)
        }
        // TODO 2:
        // 否则使用 llm.streamComplete()
        return await llm.streamComplete({
            ...requestOptions,
            onTextDelta: (delta: string) => {
                internalSignal.throwIfAborted();
                if (delta.length > 0) {
                    hasEmittedText = true;
                    onTextDelta(delta);
                }
            }
        });
        // TODO 3:
        // 包装 onTextDelta 回调：
        // 检查 internalSignal 是否已取消
        // 忽略空字符串
        // 更新 hasEmittedText
        // 调用上层回调

    }, {
        timeoutMs,
        signal: externalSignal,
    }), {
        maxRetries,
        initialDelayMs: 500,
        maxDelayMs: 5000,
        signal: externalSignal,
        shouldRetry: error =>
            !hasEmittedText && shouldRetryLLMError(error)
        // TODO 4:
        // 尚未产生可见正文时，才允许按原策略重试
    });
}

export type ToolMessage = Extract<
    Message,
    { role: 'tool' }
> & {
    content: string;
};

export async function executeToolCall(
    registry: ToolRegistry,
    toolCall: ChatCompletionMessageToolCall,
    config: {
        timeoutMs: number;
        signal?: AbortSignal;
        activeNames?: ReadonlySet<string>;

    },
): Promise<ToolMessage> {
    const {
        timeoutMs,
        signal: externalSignal,
        activeNames
    } = config;

    // TODO 1：
    // 检查 externalSignal
    externalSignal?.throwIfAborted();

    // TODO 2：
    // 校验 toolCall.type === 'function'
    // 不支持的类型直接抛出异常
    if (toolCall.type !== 'function') {
        throw new Error(`Unexpected tool call type: ${toolCall.type}`);
    }


    // TODO 3：
    // 获取 name 和 rawArgs
    // 输出工具调用日志
    const { name, arguments: rawArgs } = toolCall.function;
    console.log(
        `[Tool Call] ${name}`,
        rawArgs
    );

    let content: string;

    try {
        if (activeNames !== undefined && !activeNames.has(name)) {
            throw new Error(`Tool is not active: ${name}`);
        }
        // TODO 4：
        // 解析 JSON 参数，声明为 unknown
        const args: unknown = JSON.parse(rawArgs);
        // TODO 5（本轮重点）：
        // 使用 withTimeout 包装 registry.execute
        //
        // withTimeout 的任务函数接收 internalSignal
        //
        // 调用：
        // registry.execute(name, args, internalSignal)
        //
        // withTimeout 配置：
        // timeoutMs
        // signal: externalSignal
        const rawResult = await withTimeout(internalSignal => registry.execute(name, args, internalSignal), {
            timeoutMs,
            signal: externalSignal
        })

        // TODO 6：
        // 检查 externalSignal
        externalSignal?.throwIfAborted();

        // TODO 7：
        // 序列化工具执行结果
        // 拒绝 undefined 序列化结果
        // 构造成功的 ToolExecutionResult
        // 序列化赋值给 content
        const serializedData = JSON.stringify(rawResult);
        if (serializedData === undefined) {
            throw new Error(`No result from tool: ${name}`);
        }
        const result: ToolExecutionResult = {
            success: true,
            data: JSON.parse(serializedData),
        }
        content = JSON.stringify(result);

    } catch (error) {
        // TODO 8（本轮重点）：
        // 检查 externalSignal 是否取消
        //
        // 注意不是检查 internalSignal
        externalSignal?.throwIfAborted();

        // TODO 9：
        // 构造失败的 ToolExecutionResult
        // 序列化赋值给 content
        const result: ToolExecutionResult = {
            success: false,
            error: (error instanceof Error ? error.message : String(error)),
        };
        content = JSON.stringify(result);
    }

    // TODO 10：
    // 返回 Tool Message
    // 保留 tool_call_id
    return {
        role: 'tool',
        content,
        tool_call_id: toolCall.id
    }
}

const searchToolsResultSchema = z.object({
    success: z.literal(true),
    data: z.object({
        tools: z.array(
            z.object({
                name: z.string().min(1),
            })
        ).max(20),
    }),
});

export function extractDiscoveredToolNames(
    registry: ToolRegistry,
    content: string
): string[] {
    // TODO 1：使用 JSON.parse 解析 content

    // TODO 2：使用 safeParse 校验结果结构

    // TODO 3：校验失败返回空数组

    // TODO 4：提取工具名称

    // TODO 5：过滤未注册工具并去重

    // TODO 6：返回结果
    try {
        const data: unknown = JSON.parse(content);

        const res = searchToolsResultSchema.safeParse(data);

        if (!res.success) {
            return [];
        }

        const tools = res.data.data.tools;
        const names: string[] = [];
        const added = new Set<string>();
        for (const tool of tools) {
            if (added.has(tool.name)) {
                continue;
            }
            added.add(tool.name);
            if (registry.get(tool.name)) {
                names.push(tool.name);
            }
        }
        return names;
    } catch (error) {
        return [];
    }
}


export function createActiveToolSet(
    registry: ToolRegistry,
    initialNames?: readonly string[]
): ActiveToolSet {
    let toolNames: string[] = [];
    // TODO 1：未指定 initialNames 时，
    // 使用所有已注册工具的名称
    if (initialNames === undefined) {
        toolNames = registry.getTools().map(tool => tool.name);
    } else {
        // TODO 2：指定 initialNames 时，
        // 过滤未注册的工具名称
        for (const name of initialNames) {
            if (registry.get(name)) {
                toolNames.push(name);
            }
        }
    }



    // TODO 3：创建并返回 ActiveToolSet
    return new ActiveToolSet(toolNames);
}