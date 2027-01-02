import type {
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';

export type Message = ChatCompletionMessageParam;

export type ThinkingMode = 'enabled' | 'disabled';

export interface ThinkingConfig {
  type: ThinkingMode;
}

export interface LLMConfig {
  apiKey: string;
  baseURL: string;
  model: string;
  /** 可选思考模式配置（如 DeepSeek thinking: { type: 'enabled' }） */
  thinking?: ThinkingConfig;
}
