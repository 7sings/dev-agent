import type { ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';
import OpenAI from 'openai';
import 'dotenv/config';
import { ToolRegistry } from '../tools/registry';
import { getCurrentTimeTool } from '../tools/get-current-time';
import { LLMClient } from '../core/llm';


const client = new OpenAI({
    apiKey: process.env.LLM_API_KEY!,
    baseURL: process.env.LLM_BASE_URL!,
});

const messages: ChatCompletionMessageParam[] = [
    {
        role: 'user',
        content: '帮我获取一下深圳现在的时间',
    },
];

const registry = new ToolRegistry();
registry.register(getCurrentTimeTool);

const llm = new LLMClient({
    apiKey: process.env.LLM_API_KEY!,
    baseURL: process.env.LLM_BASE_URL!,
    model: process.env.LLM_MODEL!,
})


const assistantMessage = await llm.complete({
    messages,
    tools: registry.getSchemas(),
    toolChoice: 'auto'
});

if (!assistantMessage) {
    throw new Error('No assistant message in response');
}
messages.push(assistantMessage);

if (!assistantMessage.tool_calls || assistantMessage.tool_calls.length === 0) {
    console.log(assistantMessage.content);
} else {
    for (const toolCall of assistantMessage.tool_calls ?? []) {
        if (toolCall.type !== 'function') {
            throw new Error(`Unexpected tool call type: ${toolCall.type}`);
        }

        const { name, arguments: rawArgs } = toolCall.function;

        const args = JSON.parse(rawArgs as string);

        const result = await registry.execute(name, args);

        // TODO: 将 result 封装为 tool message
        const toolMessage: ChatCompletionMessageParam = {
            role: 'tool',
            content: JSON.stringify(result),
            tool_call_id: toolCall.id
        };
        messages.push(toolMessage);
    }

    // TODO 3: 第二次请求模型，传入 tool message
    const finalResponse = await client.chat.completions.create({
        model: process.env.LLM_MODEL!,
        messages,
        stream: false
    });

    console.dir(finalResponse.choices[0], { depth: null });
}
