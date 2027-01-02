import type { ToolCallDelta } from './stream-accumulator.js';
import { getMessageUsage, type TokenUsage } from './usage.js';
import type { ToolExecutionApproval } from '../tools/types.js';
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
    maxToolConcurrency: number;
    maxRepeatedToolCalls?: number;
    signal?: AbortSignal;
    reserveFinalIteration?: boolean;

}

export function resolveAgentOptions(
    options: AgentOptions = {},
): ResolvedAgentOptions {

    // 解构 options 并设置默认值
    //
    // maxIterations = 10
    // llmTimeoutMs = 60000
    // llmMaxRetries = 2
    // toolTimeoutMs = 10000
    // maxToolConcurrency = 4
    // signal
    const {
        maxIterations = 10,
        llmTimeoutMs = 60000,
        llmMaxRetries = 2,
        toolTimeoutMs = 10000,
        maxToolConcurrency = 4,
        maxRepeatedToolCalls,
        signal,
        reserveFinalIteration = false,
    } = options;


    // 使用 isPositiveInteger 校验 maxIterations
    // 异常：Invalid maxIterations: xxx
    if (!isPositiveInteger(maxIterations)) {
        throw new Error(`Invalid maxIterations: ${maxIterations}`);
    }


    // 使用 isValidDelay 校验 llmTimeoutMs
    // 异常：Invalid llmTimeoutMs: xxx
    if (!isValidDelay(llmTimeoutMs)) {
        throw new Error(`Invalid llmTimeoutMs: ${llmTimeoutMs}`);
    }


    // 使用 isNonNegativeInteger 校验 llmMaxRetries
    // 异常：Invalid llmMaxRetries: xxx
    if (!isNonNegativeInteger(llmMaxRetries)) {
        throw new Error(`Invalid llmMaxRetries: ${llmMaxRetries}`);

    }


    // 使用 isValidDelay 校验 toolTimeoutMs
    // 异常：Invalid toolTimeoutMs: xxx
    if (!isValidDelay(toolTimeoutMs)) {
        throw new Error(`Invalid toolTimeoutMs: ${toolTimeoutMs}`);
    }

    if (typeof reserveFinalIteration !== 'boolean') {
        throw new TypeError('Invalid param reserveFinalIteration type!');
    }

    if (!isPositiveInteger(maxToolConcurrency)) {
        throw new Error(`Invalid maxToolConcurrency: ${maxToolConcurrency}`);
    }

    if (
        maxRepeatedToolCalls !== undefined &&
        !isPositiveInteger(maxRepeatedToolCalls)
    ) {
        throw new Error(`Invalid maxRepeatedToolCalls: ${maxRepeatedToolCalls}`);
    }


    // 返回归一化后的配置
    return {
        maxIterations,
        llmMaxRetries,
        llmTimeoutMs,
        toolTimeoutMs,
        maxToolConcurrency,
        ...(maxRepeatedToolCalls !== undefined ? { maxRepeatedToolCalls } : {}),
        signal,
        reserveFinalIteration
    }
}

function shouldRetryLLMError(error: unknown): boolean {

    // 判断是否为自研 TimeoutError
    if (error instanceof TimeoutError) {
        return true;
    }


    // 判断是否为 SDK APIConnectionError
    if (error instanceof APIConnectionError) {
        return true;
    }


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
        onRetry?: (attempt: number) => void;
        onToolCallDelta?: (delta: ToolCallDelta, attempt: number) => void;
        onTextDelta?: (delta: string) => void;
        onReasoningDelta?: (delta: string) => void;
        onUsage?: (usage: TokenUsage) => void;
    },
): Promise<ChatCompletionMessage> {
    const {
        timeoutMs,
        maxRetries,
        signal: externalSignal,
        onTextDelta,
        onToolCallDelta,
        onReasoningDelta,
        onUsage,
    } = config;

    let hasEmittedText = false;
    let attempts = 0;

    return retry(() => withTimeout(async internalSignal => {
        const requestOptions = {
            ...options,
            signal: internalSignal,
            maxRetries: 0,
        };


        if (!onTextDelta && !onToolCallDelta && !onReasoningDelta) {
            const message = await llm.complete(requestOptions);
            const usage = getMessageUsage(message);
            if (usage) onUsage?.(usage);
            return message;
        }

        // 参数可随请求重试，按轮次隔离。可见思考或正文一旦输出，仍禁止重试。
        const attempt = ++attempts;
        if (attempt > 1) config.onRetry?.(attempt);
        const message = await llm.streamComplete({
            ...requestOptions,
            ...(onUsage ? { includeUsage: true } : {}),
            onTextDelta: delta => {
                internalSignal.throwIfAborted();
                if (delta && onTextDelta) {
                    hasEmittedText = true;
                    onTextDelta(delta);
                }
            },
            ...(onReasoningDelta
                ? {
                    onReasoningDelta: delta => {
                        internalSignal.throwIfAborted();
                        if (delta) {
                            hasEmittedText = true;
                            onReasoningDelta(delta);
                        }
                    },
                }
                : {}),
            onToolCallDelta: delta => {
                internalSignal.throwIfAborted();
                onToolCallDelta?.(delta, attempt);
            },
        });
        const usage = getMessageUsage(message);
        if (usage) onUsage?.(usage);
        return message;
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

        // 尚未产生可见正文时，才允许按原策略重试
    });
}

export type ToolMessage = Extract<
    Message,
    { role: 'tool' }
> & {
    content: string;
};

export function createFailedToolMessage(
    toolCallId: string,
    reason: string,
): ToolMessage {
    const result: ToolExecutionResult = {
        success: false,
        error: reason,
    };

    return {
        role: 'tool',
        tool_call_id: toolCallId,
        content: JSON.stringify(result),
    };
}
export async function executeToolCall(
    registry: ToolRegistry,
    toolCall: ChatCompletionMessageToolCall,
    config: {
        timeoutMs: number;
        signal?: AbortSignal;
        activeNames?: ReadonlySet<string>;
        taskId?: string;
        approval?: ToolExecutionApproval;
    },
): Promise<ToolMessage> {
    const {
        timeoutMs,
        signal: externalSignal,
        activeNames
    } = config;


    // 检查 externalSignal
    externalSignal?.throwIfAborted();


    // 校验 toolCall.type === 'function'
    // 不支持的类型直接抛出异常
    if (toolCall.type !== 'function') {
        throw new Error(`Unexpected tool call type: ${toolCall.type}`);
    }



    // 获取 name 和 rawArgs
    // 输出工具调用日志
    const { name, arguments: rawArgs } = toolCall.function;
    console.log(
        `[Tool Call] ${name}`,
        name === 'create_file' || name === 'edit_file'
            ? '[省略文件内容]'
            : rawArgs,
    );

    let content: string;

    try {
        if (activeNames !== undefined && !activeNames.has(name)) {
            throw new Error(`Tool is not active: ${name}`);
        }

        // 解析 JSON 参数，声明为 unknown
        const args: unknown = JSON.parse(rawArgs);

        const rawResult = await withTimeout(
            internalSignal => registry.execute(name, args, {
                signal: internalSignal,
                ...(config.taskId ? { taskId: config.taskId } : {}),
                approval: config.approval,
            }),
            { timeoutMs, signal: externalSignal },
        );

        // 检查 externalSignal
        externalSignal?.throwIfAborted();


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

        // 检查 externalSignal 是否取消
        //
        // 注意不是检查 internalSignal
        externalSignal?.throwIfAborted();


        // 构造失败的 ToolExecutionResult
        // 序列化赋值给 content
        return createFailedToolMessage(
            toolCall.id,
            error instanceof Error
                ? error.message
                : String(error),
        );
    }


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
    // 使用 JSON.parse 解析 content

    // 使用 safeParse 校验结果结构

    // 校验失败返回空数组

    // 提取工具名称

    // 过滤未注册工具并去重

    // 返回结果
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
    // 未指定 initialNames 时，
    // 使用所有已注册工具的名称
    if (initialNames === undefined) {
        toolNames = registry.getTools().map(tool => tool.name);
    } else {
        // 指定 initialNames 时，
        // 过滤未注册的工具名称
        for (const name of initialNames) {
            if (registry.get(name)) {
                toolNames.push(name);
            }
        }
    }



    // 创建并返回 ActiveToolSet
    return new ActiveToolSet(toolNames);
}