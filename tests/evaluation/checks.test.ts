import { describe, expect, it } from 'vitest';

import {
    requireContent,
    requireToolCall,
    requireSuccessfulToolCall,
} from '../../src/evaluation/checks.js';

import { requireToolSequence } from '../../src/evaluation/checks.js';

import type { AgentResult } from '../../src/core/agent.js';
import type { Message } from '../../src/types.js';

function createOutput(
    messages: Message[] = [],
    content = 'demo-plugin: day17-ok',
): AgentResult {
    return {
        content,
        messages,
    };
}

function assistantCall(
    ...calls: Array<{ id: string; name: string }>
): Message {
    return {
        role: 'assistant',
        content: null,
        tool_calls: calls.map(({ id, name }) => ({
            id,
            type: 'function' as const,
            function: {
                name,
                arguments: '{}',
            },
        })),
    };
}

function toolResult(
    id: string,
    content: string,
): Message {
    return {
        role: 'tool',
        tool_call_id: id,
        content,
    };
}

describe('requireContent', () => {
    it('正文包含预期文本时通过', () => {
        expect(
            requireContent('day17-ok')
                .evaluate(createOutput()),
        ).toEqual({ passed: true });
    });

    it('正文不包含预期文本时失败', () => {
        expect(
            requireContent('DAY17-OK')
                .evaluate(createOutput()),
        ).toMatchObject({
            passed: false,
            reason: expect.any(String),
        });
    });
});

describe('requireToolCall', () => {
    it('存在目标工具调用意图时通过', () => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'read_file',
            }),
        ]);

        expect(
            requireToolCall('read_file').evaluate(output),
        ).toEqual({ passed: true });
    });

    it('不存在目标工具调用时失败', () => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'search_code',
            }),
        ]);

        expect(
            requireToolCall('read_file').evaluate(output),
        ).toMatchObject({ passed: false });
    });
});

describe('requireSuccessfulToolCall', () => {
    const check = requireSuccessfulToolCall('read_file');

    it('目标工具成功执行时通过', () => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'read_file',
            }),
            toolResult(
                'call_001',
                '{"success":true,"data":"hello"}',
            ),
        ]);

        expect(check.evaluate(output))
            .toEqual({ passed: true });
    });

    it('仅有调用意图而没有执行结果时失败', () => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'read_file',
            }),
        ]);

        expect(check.evaluate(output))
            .toMatchObject({ passed: false });
    });

    it('同批次多个目标调用至少一个成功即可通过', () => {
        const output = createOutput([
            assistantCall(
                { id: 'call_001', name: 'read_file' },
                { id: 'call_002', name: 'read_file' },
            ),
            toolResult(
                'call_001',
                '{"success":false,"error":"not found"}',
            ),
            toolResult(
                'call_002',
                '{"success":true,"data":"hello"}',
            ),
        ]);

        expect(check.evaluate(output))
            .toEqual({ passed: true });
    });

    it('跨轮复用 ID 时不错误关联其他工具的结果', () => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'search_code',
            }),
            toolResult(
                'call_001',
                '{"success":true,"data":[]}',
            ),
            assistantCall({
                id: 'call_001',
                name: 'read_file',
            }),
            toolResult(
                'call_001',
                '{"success":false,"error":"failed"}',
            ),
        ]);

        expect(check.evaluate(output))
            .toMatchObject({ passed: false });
    });

    it('忽略无法关联的工具结果', () => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'read_file',
            }),
            toolResult(
                'call_002',
                '{"success":true,"data":"hello"}',
            ),
        ]);

        expect(check.evaluate(output))
            .toMatchObject({ passed: false });
    });

    it('忽略非法 JSON 并继续检查后续轮次', () => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'read_file',
            }),
            toolResult('call_001', 'invalid json'),

            assistantCall({
                id: 'call_002',
                name: 'read_file',
            }),
            toolResult(
                'call_002',
                '{"success":true,"data":"hello"}',
            ),
        ]);

        expect(check.evaluate(output))
            .toEqual({ passed: true });
    });

    it.each([
        '{"success":false,"error":"failed"}',
        '{"success":"false","data":"hello"}',
        '{"success":true}',
        'null',
    ])('拒绝非法或失败结果：%s', content => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'read_file',
            }),
            toolResult('call_001', content),
        ]);

        expect(check.evaluate(output))
            .toMatchObject({ passed: false });
    });

    it.each([0, false, null, ''])(
        '接受合法的假值 data：%s',
        data => {
            const output = createOutput([
                assistantCall({
                    id: 'call_001',
                    name: 'read_file',
                }),
                toolResult(
                    'call_001',
                    JSON.stringify({
                        success: true,
                        data,
                    }),
                ),
            ]);

            expect(check.evaluate(output))
                .toEqual({ passed: true });
        },
    );

    it('遇到非工具消息时清空当前批次', () => {
        const output = createOutput([
            assistantCall({
                id: 'call_001',
                name: 'read_file',
            }),
            {
                role: 'user',
                content: '新的任务',
            },
            toolResult(
                'call_001',
                '{"success":true,"data":"hello"}',
            ),
        ]);

        expect(check.evaluate(output))
            .toMatchObject({ passed: false });
    });
});

describe('requireToolSequence', () => {
    function createResult(
        ...batches: string[][]
    ): AgentResult {
        return {
            content: 'done',
            messages: batches.map((names, round) => ({
                role: 'assistant' as const,
                content: null,
                tool_calls: names.map((name, index) => ({
                    type: 'function' as const,
                    id: `call-${round}-${index}`,
                    function: {
                        name,
                        arguments: '{}',
                    },
                })),
            })),
        };
    }

    it('工具调用顺序完全一致时通过', () => {
        const check = requireToolSequence(['a', 'b', 'c']);

        expect(
            check.evaluate(createResult(['a', 'b', 'c'])),
        ).toEqual({ passed: true });
    });

    it('允许在目标工具之间插入无关工具', () => {
        const check = requireToolSequence(['a', 'b', 'c']);

        expect(
            check.evaluate(
                createResult(['a', 'x', 'b', 'y', 'c']),
            ),
        ).toEqual({ passed: true });
    });

    it('支持跨轮次匹配工具调用', () => {
        const check = requireToolSequence(['a', 'b', 'c']);

        expect(
            check.evaluate(
                createResult(['a'], ['x', 'b'], ['c']),
            ),
        ).toEqual({ passed: true });
    });

    it('工具调用顺序错误时失败', () => {
        const check = requireToolSequence(['a', 'b', 'c']);

        expect(
            check.evaluate(createResult(['b', 'a', 'c'])),
        ).toMatchObject({ passed: false });
    });

    it('缺少目标工具时提供失败原因', () => {
        const check = requireToolSequence(['a', 'b', 'c']);

        expect(
            check.evaluate(createResult(['a', 'b'])),
        ).toEqual({
            passed: false,
            reason: 'Expected tool "c" at sequence position 3',
        });
    });

    it('重复的目标工具必须分别匹配', () => {
        const check = requireToolSequence(['a', 'a', 'b']);

        expect(
            check.evaluate(createResult(['a', 'b'])),
        ).toMatchObject({ passed: false });

        expect(
            check.evaluate(createResult(['a', 'a', 'b'])),
        ).toEqual({ passed: true });
    });

    it('没有工具调用时失败', () => {
        const check = requireToolSequence(['a']);

        expect(
            check.evaluate(createResult()),
        ).toMatchObject({ passed: false });
    });

    it('拒绝空的预期序列', () => {
        expect(() => requireToolSequence([])).toThrow();
    });

    it('外部修改数组不影响已创建的评测规则', () => {
        const names = ['a', 'b'];
        const check = requireToolSequence(names);

        names.push('c');

        expect(
            check.evaluate(createResult(['a', 'b'])),
        ).toEqual({ passed: true });
    });

    it('同一个 Check 可以独立执行多次', () => {
        const check = requireToolSequence(['a', 'b']);

        expect(
            check.evaluate(createResult(['a'])),
        ).toMatchObject({ passed: false });

        expect(
            check.evaluate(createResult(['a', 'b'])),
        ).toEqual({ passed: true });

        expect(
            check.evaluate(createResult(['b'])),
        ).toMatchObject({ passed: false });
    });
});