import type { EvaluationCase } from './types.js';

import {
    requireContent,
    requireSuccessfulToolCall,
    requireToolSequence,

} from './checks.js';

export function createEvaluationCases(
    systemPrompt: string,
): EvaluationCase[] {
    // TODO
    return [
        {
            id: 'direct-answer',
            name: '直接回答',
            messages: [
                {
                    role: 'system',
                    content: systemPrompt,
                },
                {
                    role: 'user',
                    content: '不要使用工具。计算 17 + 25，只返回数字。',
                },
            ],
            checks: [
                {
                    name: '答案正确',
                    evaluate: output =>
                        output.content.trim() === '42'
                            ? { passed: true }
                            : {
                                passed: false,
                                reason: '预期答案为 42',
                            },
                },
                // TODO：检查没有发起工具调用
                {
                    name: '未发起工具调用',
                    evaluate: output => {
                        const hasToolCalls = output.messages.some(
                            msg =>
                                msg.role === 'assistant' &&
                                (msg.tool_calls?.length ?? 0) > 0,
                        );

                        return hasToolCalls
                            ? {
                                passed: false,
                                reason: '该任务不应调用工具',
                            }
                            : { passed: true };
                    },
                }
            ],
        },
        {
            id: 'source-query',
            name: '源码查询',
            messages: [
                {
                    role: 'system',
                    content: systemPrompt,
                },
                {
                    role: 'user',
                    content:
                        '请使用 read_file 阅读 src/index.ts，' +
                        '告诉我开启 Graph Runtime 和流式输出的完整启动命令。' +
                        '要求使用项目声明的 npm scripts 启动，' +
                        '不要直接使用 tsx 执行源码。',
                },
            ],
            checks: [
                requireSuccessfulToolCall('read_file'),
                requireContent('AGENT_RUNTIME=graph'),
                requireContent('AGENT_STREAM=1'),
                requireContent('npm run dev')
            ],
        }, {
            id: 'dynamic-mcp-discovery',
            name: '动态mcp发现',
            messages: [{
                role: 'system',
                content: systemPrompt,
            },
            {
                role: 'user',
                content: '请发现并使用项目技术信息 MCP，查询实际的 npm dev 和 typecheck 脚本命令。',
            }],
            checks: [
                requireSuccessfulToolCall('search_tools'),
                requireSuccessfulToolCall(
                    'mcp_project-info_get_project_info',
                ),
                requireToolSequence([
                    'search_tools',
                    'mcp_project-info_get_project_info',
                ]),
                requireContent('tsx src/index.ts'),
                requireContent('tsc --noEmit'),
            ]

        },
        {
            id: 'skill-plugin',
            name: 'skill和插件',
            messages: [{
                role: 'system',
                content: systemPrompt,
            },
            {
                role: 'user',
                content: '请使用 demo-plugin-check Skill 执行插件自检，并报告真实返回结果。',
            }],
            checks: [
                requireSuccessfulToolCall('load_skill'),
                requireSuccessfulToolCall('search_tools'),
                requireSuccessfulToolCall('mcp_demo-plugin_echo'),
                requireToolSequence([
                    'load_skill',
                    'search_tools',
                    'mcp_demo-plugin_echo',
                ]),
                requireContent('demo-plugin: day17-ok'),
            ]
        }
    ]
}