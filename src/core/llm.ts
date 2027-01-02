// core/llm.ts

import OpenAI from 'openai';
import type { LLMConfig, Message } from '../types.js';
import type {
  ChatCompletionMessage,
  ChatCompletionTool,
  ChatCompletionToolChoiceOption,
} from 'openai/resources/chat/completions';
import { StreamAccumulator, type ToolCallDelta } from './stream-accumulator.js';

export interface ChatOptions {
  messages: Message[];
  tools?: ChatCompletionTool[];
  toolChoice?: ChatCompletionToolChoiceOption;

  /** 当前模型请求的取消信号 */
  signal?: AbortSignal;

  /** SDK 自身的重试次数 */
  maxRetries?: number;
}

export interface StreamingChatOptions extends ChatOptions {
  onToolCallDelta?: (delta: ToolCallDelta) => void;
  onTextDelta?: (delta: string) => void;
}

export class LLMClient {
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(config: LLMConfig) {
    const { apiKey, baseURL, model } = config;
    // 初始化 SDK
    this.client = new OpenAI({
      apiKey,
      baseURL,
    });
    // 保存模型名称
    this.model = model;
  }

  async complete(
    options: ChatOptions
  ): Promise<ChatCompletionMessage> {
    // 从 options 中获取请求参数
    const { messages, tools, toolChoice, signal, maxRetries } = options;
    // 调用 Chat Completions API
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages,
      tools,
      tool_choice: toolChoice,
      stream: false
    }, {
      signal,
      maxRetries
    });
    // 校验响应
    const assistantMessage = response.choices[0]?.message;
    if (!assistantMessage) {
      throw new Error('No assistant message in response');
    }
    // 返回完整 assistant message
    return assistantMessage;
  }

  async *streamChat(messages: Message[]): AsyncGenerator<string> {
    // 调用模型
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
    // 提取文本
    const { content, tool_calls } = msg;
    if (tool_calls?.length) {
      throw new Error('Unexpected tool calls in text chat');
    }
    // 处理异常及空响应
    if (!content) {
      throw new Error('No response from LLM');
    }
    return content;
  }

  async streamComplete(
    options: StreamingChatOptions
  ): Promise<ChatCompletionMessage> {

    const { messages, toolChoice, tools, signal, maxRetries, onTextDelta, onToolCallDelta } = options;

    // 检查取消状态
    signal?.throwIfAborted();


    // 使用 SDK 创建 stream: true 的请求
    // 传递完整的 tools 和 tool_choice
    // 保留 signal 和 maxRetries
    const stream = await this.client.chat.completions.create({
      model: this.model,
      messages,
      stream: true,
      tool_choice: toolChoice,
      tools
    }, {
      signal,
      maxRetries,
    });

    // 创建 StreamAccumulator 实例
    const accumulator = new StreamAccumulator();

    // for await 遍历 stream
    // 检查取消状态
    // 调用 accumulator.append(chunk)
    // 非空正文增量通过 onTextDelta 通知调用方
    for await (const chunk of stream) {
      signal?.throwIfAborted();
      const { contentDelta, toolCallDeltas } = accumulator.append(chunk);
      if (contentDelta) onTextDelta?.(contentDelta);
      for (const delta of toolCallDeltas) {
        signal?.throwIfAborted();
        onToolCallDelta?.(delta);
      }
    }


    // 流消费结束后再次检查取消状态
    signal?.throwIfAborted();

    // 返回 accumulator.finalize()
    return accumulator.finalize();
  }
}