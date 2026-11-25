// core/llm.ts

import OpenAI from 'openai';
import type { LLMConfig, Message } from '../types.js';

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
    // TODO: 调用模型
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages,
    });
    // TODO: 提取文本
    const content = response.choices[0]?.message.content;
    // TODO: 处理异常及空响应
    if (!content) {
      throw new Error('No response from LLM');
    }
    return content;
  }
}