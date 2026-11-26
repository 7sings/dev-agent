// core/llm.ts

import OpenAI from 'openai';
import type { LLMConfig, Message } from '../types.js';
import type {
  ChatCompletionMessage,
  ChatCompletionTool,
  ChatCompletionToolChoiceOption,
} from 'openai/resources/chat/completions';

export interface ChatOptions {
  messages: Message[];
  tools?: ChatCompletionTool[];
  toolChoice?: ChatCompletionToolChoiceOption;
}

export class LLMClient {
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(config: LLMConfig) {
    const { apiKey, baseURL, model } = config;
    // TODO: 初始化 SDK
    this.client = new OpenAI({
      apiKey,
      baseURL,
    });
    // TODO: 保存模型名称
    this.model = model;
  }

  async complete(
    options: ChatOptions
  ): Promise<ChatCompletionMessage> {
    // TODO 1: 从 options 中获取请求参数
    const { messages, tools, toolChoice } = options;
    // TODO 2: 调用 Chat Completions API
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages,
      tools,
      tool_choice: toolChoice,
      stream: false
    });
    // TODO 3: 校验响应
    const assistantMessage = response.choices[0]?.message;
    if (!assistantMessage) {
      throw new Error('No assistant message in response');
    }
    // TODO 4: 返回完整 assistant message
    return assistantMessage;
  }

  async *streamChat(messages: Message[]): AsyncGenerator<string> {
    // TODO: 调用模型
    const stream = await this.client.chat.completions.create({
      model: this.model,
      messages,
      stream: true,
    });
    let hasResponse = false;
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content;

      if (delta) {
        hasResponse = true;
        // 消费文本片段
        yield delta;
      }
    }
    if (!hasResponse) {
      throw new Error('No response from LLM');
    }
  }

  async chat(messages: Message[]): Promise<string> {
    const msg = await this.complete({ messages });
    // TODO: 提取文本
    const { content, tool_calls } = msg;
    if (tool_calls?.length) {
      throw new Error('Unexpected tool calls in text chat');
    }
    // TODO: 处理异常及空响应
    if (!content) {
      throw new Error('No response from LLM');
    }
    return content;
  }
}