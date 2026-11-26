import type { ToolRegistry } from '../tools/registry.js';
import type { Message } from '../types.js';
import type { LLMClient } from './llm.js';

export class ChatSession {
    private messages: Message[] = [];
    constructor(
        private readonly llm: LLMClient,
        systemPrompt: string,
        private readonly registry: ToolRegistry
    ) {
        // TODO: 初始化 system message
        this.messages.push({ role: 'system', content: systemPrompt });
    }
    async sendWithTools(content: string): Promise<string> {
        // TODO 1: 构建临时上下文
        const tempMessages: Message[] = [...this.messages, { role: 'user', content }];
        // TODO 2: 调用 llm.complete()

        // 携带 registry.getSchemas()
        const assistantMessage = await this.llm.complete({
            messages: tempMessages,
            tools: this.registry.getSchemas(),
            toolChoice: 'auto',
        });

        // TODO 3: 保存完整 assistant message
        tempMessages.push(assistantMessage);

        // TODO 4: 判断是否存在 tool_calls
        // 如果不存在，提交状态并返回文本
        if (!assistantMessage.tool_calls || assistantMessage.tool_calls.length === 0) {
            if (!assistantMessage.content) {
                throw new Error('No response from LLM');
            }
            this.messages = tempMessages;
            return assistantMessage.content;
        }

        // TODO 5: 遍历 tool_calls
        // 解析参数
        // 通过 registry.execute() 执行工具
        // 构造 tool message
        for (const toolCall of assistantMessage.tool_calls) {
            if (toolCall.type !== 'function') {
                throw new Error(`Unexpected tool call type: ${toolCall.type}`);
            }

            const { name, arguments: rawArgs } = toolCall.function;

            const args = JSON.parse(rawArgs);

            const result = await this.registry.execute(name, args);

            const serializedResult = JSON.stringify(result);

            if (serializedResult === undefined) {
                throw new Error(`Invalid result from tool: ${name}`);
            }

            tempMessages.push({
                role: 'tool',
                content: serializedResult,
                tool_call_id: toolCall.id,
            });
        }


        // TODO 6: 再次调用 llm.complete()
        // 不传 tools
        const finalAssistantMessage = await this.llm.complete({
            messages: tempMessages,
        });

        // TODO 7: 校验最终文本
        if (!finalAssistantMessage.content) {
            throw new Error('No final assistant message content');
        }

        if (finalAssistantMessage.tool_calls?.length) {
            throw new Error('Unexpected additional tool calls');
        }

        // TODO 8: 提交完整会话状态并返回
        tempMessages.push(finalAssistantMessage);
        this.messages = tempMessages;
        return finalAssistantMessage.content;

    }
    async send(content: string): Promise<string> {
        const userMessage: Message = {
            role: 'user',
            content,
        };

        // TODO: 构造临时请求上下文
        const tempMessages = [...this.messages, userMessage];

        // TODO: 调用 LLM
        const response = await this.llm.chat(tempMessages);
        // TODO: 成功后提交会话状态
        this.messages = [...tempMessages, { role: 'assistant', content: response }];

        // TODO: 返回结果
        return response;
    }

    async *streamSend(
        content: string
    ): AsyncGenerator<string> {
        // TODO: 构造 user message
        const message: Message = { role: 'user', content };
        // TODO: 构造临时上下文
        const tempMessages = [...this.messages, message];

        let streamContent = '';
        // TODO: 调用 llm.streamChat()
        for await (const chunk of this.llm.streamChat(tempMessages)) {
            // TODO: 累积完整 assistant 回复
            streamContent += chunk;

            // TODO: 将每个文本片段 yield 给上层
            yield chunk;
        }


        // TODO: 流式响应结束后，提交会话历史
        this.messages = [...tempMessages, { role: 'assistant', content: streamContent }];
    }

    getHistory(): Message[] {
        // TODO: 返回会话历史
        return structuredClone(this.messages);
    }

    clear(): void {
        // TODO: 清空历史，保留 system message
        this.messages = [this.messages[0]!];
    }
}