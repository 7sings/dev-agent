import type { Message } from '../types.js';
import type { AgentOptions, AgentRunner } from './agent.js';
import type { ContextManager } from './context-manager.js';
import type { LLMClient } from './llm.js';

export class ChatSession {
    private messages: Message[] = [];

    constructor(
        private readonly llm: LLMClient,
        systemPrompt: string,
        private readonly agent: AgentRunner,
        private readonly contextManager?: ContextManager,

    ) {
        // TODO: 初始化 system message
        this.messages.push({ role: 'system', content: systemPrompt });
    }

    setSystemPrompt(prompt: string): void {
        if (this.messages[0]?.role !== 'system') {
            throw new Error('Missing system message');
        }

        this.messages[0] = {
            role: 'system',
            content: prompt,
        };
    }
    async sendWithTools(content: string, options: AgentOptions = {}): Promise<string> {
        options.signal?.throwIfAborted();
        const tempMessages: Message[] = [
            ...this.messages,
            { role: 'user', content },
        ];

        const result = await this.agent.run(tempMessages, options);
        options.signal?.throwIfAborted();
        this.messages = result.messages;

        return result.content;
    }
    async send(content: string): Promise<string> {
        const userMessage: Message = {
            role: 'user',
            content,
        };

        // TODO: 构造临时请求上下文
        const tempMessages = [...this.messages, userMessage];

        const requestMessages = this.prepareMessages(tempMessages);
        const response = await this.llm.chat(requestMessages);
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
        const requestMessages = this.prepareMessages(tempMessages);

        let streamContent = '';
        // TODO: 调用 llm.streamChat()
        for await (const chunk of this.llm.streamChat(requestMessages)) {
            // TODO: 累积完整 assistant 回复
            streamContent += chunk;

            // TODO: 将每个文本片段 yield 给上层
            yield chunk;
        }


        // TODO: 流式响应结束后，提交会话历史
        this.messages = [...tempMessages, { role: 'assistant', content: streamContent }];
    }

    private prepareMessages(
        messages: Message[]
    ): Message[] {
        // TODO 1:
        // 如果存在 contextManager，调用 prepare()
        const contextResult = this.contextManager?.prepare(messages);
        // TODO 2:
        // 输出上下文预算统计
        if (contextResult) {
            console.log(`[Context] Estimated input: ${contextResult.estimatedInputTokens}, removed turns: ${contextResult.removedTurns}`)

        }
        // 3. 返回本次请求使用的 messages
        return contextResult?.messages ?? messages;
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