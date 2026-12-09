
import { z } from 'zod';

import { defineTool } from './define-tool.js';

import type { Tool } from './types.js';

import type {
    AgentRunner,
    AgentOptions,
} from '../core/agent.js';

import type { Message } from '../types.js';

export type SubagentToolOptions = {
    name: string;
    description: string;
    systemPrompt: string;
    runner: AgentRunner;

    agentOptions?: Omit<AgentOptions, 'signal'>;
};

export type SubagentToolResult = {
    content: string;
    iterations?: number;
    toolCalls?: number;
};

const SubagentTaskSchema = z.strictObject({
    task: z.string().trim().min(1).max(8000),
});

export function createSubagentTool(
    options: SubagentToolOptions
): Tool {
    const {
        name,
        description,
        systemPrompt,
        runner,
        agentOptions,
    } = options;

    return defineTool({
        name,
        description,
        parameters: SubagentTaskSchema,

        async execute(
            args,
            signal
        ): Promise<SubagentToolResult> {
            // TODO 1:
            // 检查 signal 是否已经取消
            signal?.throwIfAborted();
            // TODO 2:
            // 构建独立的 Message[]
            //
            // system: systemPrompt
            // user: args.task
            //
            // 不继承父 Agent 的 messages
            const subagentMessages: Message[] = [
                {
                    role: 'system',
                    content: systemPrompt
                },
                {
                    role: 'user',
                    content: args.task
                }
            ];

            // TODO 3:
            // 调用 runner.run(messages, options)
            //
            // 将 agentOptions 展开
            // 并透传当前 signal
            //
            // 注意展开顺序，当前 signal 优先
            signal?.addEventListener('abort', () => {
                console.log('[DEBUG] Subagent Tool aborted:', signal.reason);
            }, { once: true });
            const result = await runner.run(subagentMessages, {
                ...agentOptions,
                signal
            })

            // TODO 4:
            // 子 Agent 执行结束后
            // 再次检查 signal 是否取消
            signal?.throwIfAborted();
            // TODO 5:
            // 校验 result.content
            // 不允许空字符串或纯空白字符串
            //
            // 抛出：
            // 'Subagent returned empty content'
            if (result.content.trim() === '') {
                throw new Error('Subagent returned empty content');
            }

            // TODO 6:
            // 显式返回：
            // content
            // iterations
            // toolCalls
            //
            // 不要返回完整 AgentResult
            // 不要包含 messages
            return {
                content: result.content,
                iterations: result.iterations,
                toolCalls: result.toolCalls
            }
        },
    });
}
