export interface LLMConfig {
  apiKey: string;
  baseURL: string;
  model: string;
}

export interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}