// index.ts

import 'dotenv/config';

import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

import { LLMClient } from './core/llm';
import { ChatSession } from './core/session.js';
import { getCurrentTimeTool } from './tools/get-current-time';
import { ToolRegistry } from './tools/registry';
import { AgentRuntime } from './core/agent';
import { listDirectoryTool } from './tools/list-directory';
import { readFileTool } from './tools/read-file';

import { ContextManager } from './core/context-manager.js';
import { HeuristicTokenEstimator } from './core/token-estimator.js';

const llm = new LLMClient({
  apiKey: process.env.LLM_API_KEY!,
  baseURL: process.env.LLM_BASE_URL!,
  model: process.env.LLM_MODEL!,
});


const registry = new ToolRegistry();

registry.register(getCurrentTimeTool);
registry.register(listDirectoryTool);
registry.register(readFileTool);

// TODO 1:
// 创建 HeuristicTokenEstimator 实例
const tokenEstimator = new HeuristicTokenEstimator();
// TODO 2:
// 创建 ContextManager 实例
// 传入 estimator 和预算配置
const contextManager = new ContextManager(tokenEstimator, {
  contextWindow: 32768,
  reservedOutputTokens: 4096,
  safetyMargin: 2048,
})

// TODO 3:
// 将同一个 ContextManager 实例
// 注入 AgentRuntime 和 ChatSession
const agent = new AgentRuntime(llm, registry, contextManager);

const session = new ChatSession(
  llm,
  '你是一个前端研发助手，擅长回答前端相关问题，并且可以调用工具获取当前时间。',
  agent,
  contextManager
);

const rl = createInterface({
  input: stdin,
  output: stdout,
});

async function main(): Promise<void> {
  // TODO: 打印欢迎信息
  stdout.write('欢迎使用前端研发助手，请输入你的问题，输入 "/exit" 退出。\n');
  // TODO: 循环读取用户输入
  try {
    while (true) {
      const input = (await rl.question('> ')).trim();
      const command = input.toLowerCase();
      // TODO: 处理特殊命令
      switch (command) {
        case '/exit':
          stdout.write('再见！\n');
          return;
        case '/clear':
          session.clear();
          stdout.write('会话已清空。\n');
          continue;
        case '/history':
          const history = session.getHistory();
          stdout.write('会话历史：\n');
          history.forEach((msg, index) => {
            stdout.write(`${index + 1}. [${msg.role}] ${msg.content}\n`);
          });
          continue;
        case '':
          continue;
        default:
          try {
            const res = await session.sendWithTools(input);
            stdout.write(`助手: ${res}`);

            // for await (const chunk of iterator) {
            //   stdout.write(chunk);
            // }
            stdout.write('\n');
          } catch (error) {
            const message = error instanceof Error
              ? error.message
              : String(error);

            console.error(`请求失败: ${message}`);
          }
      }
    }
  } finally {
    rl.close();
    rl.on('error', (err) => {
      console.error(`读取输入时发生错误: ${err.message}`);
    })
    rl.on('close', () => {
      console.log('输入流已关闭。');
    })
  }
}

await main();
