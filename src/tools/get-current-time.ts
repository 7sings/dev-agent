import type { Tool } from './types.js';

export const getCurrentTimeTool: Tool = {
    name: 'get_current_time',

    schema: {
        type: 'function',
        function: {
            name: 'get_current_time',
            description: 'Get the current time in a specific timezone',
            parameters: {
                type: 'object',
                properties: {
                    timezone: {
                        type: 'string',
                        description: 'The timezone for which to get the current time'
                    }
                },
                required: ['timezone'],
                additionalProperties: false
            }
        }
    },

    async execute(args: unknown): Promise<unknown> {
        // TODO: 校验 args 是否为合法对象
        if (typeof args !== 'object' || args === null || !('timezone' in args)) {
            throw new Error('Invalid arguments: expected an object with a "timezone" property');
        }
        // TODO: 校验 timezone
        if (typeof args.timezone !== 'string') {
            throw new Error('Invalid timezone argument');
        }

        // TODO: 获取指定时区的时间
        const result = getCurrentTime(args.timezone);
        // TODO: 返回结果
        return result;
    },
};

function getCurrentTime(timezone: string) {
    return new Intl.DateTimeFormat('zh-CN', {
        timeZone: timezone,
        dateStyle: 'full',
        timeStyle: 'long',
    }).format(new Date());
}