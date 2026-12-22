import type { EvaluationCheck } from './types.js';

export function requireContent(
    expected: string,
): EvaluationCheck {
    // TODO

    return {
        name: 'requireContent',
        evaluate: result => {
            const passed = result.content.includes(expected);
            if (passed) {
                return {
                    passed
                }
            } else {
                return {
                    passed,
                    reason: `The result does not contain expected string: ${expected}`
                }
            }
        }
    }

}

export function requireToolCall(
    toolName: string,
): EvaluationCheck {
    // TODO
    return {
        name: `requireToolCall(${toolName})`,
        evaluate: result => {
            const passed = result.messages.some(msg => msg.role === 'assistant' && msg.tool_calls?.some(toolCall => toolCall.type === 'function' && toolCall.function.name === toolName));
            if (passed) {
                return {
                    passed
                }
            } else {
                return {
                    passed,
                    reason: `The result does not contain ${toolName} call!`
                }
            }
        }
    }
}

export function requireSuccessfulToolCall(
    toolName: string,
): EvaluationCheck {
    // TODO
    return {
        name: 'requireSuccessfulToolCall',
        evaluate: result => {
            const { messages } = result;
            const toolSet = new Set<string>();
            for (const msg of messages) {
                if (msg.role === 'assistant') {
                    toolSet.clear();
                    for (const toolCall of msg.tool_calls || []) {
                        if (toolCall.type === 'function' && toolCall.function.name === toolName) {
                            toolSet.add(toolCall.id);
                        }
                    }
                } else if (msg.role === 'tool') {
                    if (toolSet.has(msg.tool_call_id)) {
                        if (typeof msg.content === 'string') {
                            try {
                                const parsed: unknown = JSON.parse(msg.content);

                                if (
                                    typeof parsed === 'object' &&
                                    parsed !== null &&
                                    'success' in parsed &&
                                    parsed.success === true &&
                                    'data' in parsed
                                ) {
                                    return { passed: true };
                                }
                            } catch {
                                // 非法 JSON，继续寻找后续成功调用
                            }

                        }
                    }
                } else {
                    toolSet.clear();
                }
            }
            return {
                passed: false,
                reason: `Required tool: ${toolName} does not call successfully!`
            }
        }
    }
}

export function requireToolSequence(
    toolNames: readonly string[],
): EvaluationCheck {
    // TODO
    if (!toolNames.length) {
        throw new Error(`Invalid tool call sequence!`);
    }
    const expectedNames = [...toolNames];

    return {
        name: 'require-tool-sequence',
        evaluate: (result) => {
            const { messages } = result;
            let finalIndex = 0;

            for (const msg of messages) {
                if (msg.role === 'assistant') {
                    const { tool_calls = [] } = msg
                    for (const tool of tool_calls) {
                        if (tool.type === 'function' && tool.function.name === expectedNames[finalIndex]) {
                            finalIndex++;
                        }
                        if (finalIndex === expectedNames.length) {
                            return { passed: true };
                        }
                    }
                }
            }
            return {
                passed: false,
                reason: `Expected tool "${expectedNames[finalIndex]}" at sequence position ${finalIndex + 1}`,
            };

        },
    }
}