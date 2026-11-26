import type {
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';

export type Message = ChatCompletionMessageParam;

export interface LLMConfig {
  apiKey: string;
  baseURL: string;
  model: string;
}
