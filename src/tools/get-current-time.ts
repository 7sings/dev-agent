import { z } from 'zod';
import { defineTool } from './define-tool.js';

export const getCurrentTimeTool = defineTool({
    name: 'get_current_time',

    description: 'Get the current time in a specific timezone', // TODO

    parameters: z.strictObject({
        timezone: z.string().regex(/\S/).describe('The timezone for which to get the current time')
    }),
    permission: 'allow',
    readOnly: true,


    async execute(args) {

        return getCurrentTime(args.timezone);
    },
});

// 原来的 getCurrentTime 函数保持不变
function getCurrentTime(timezone: string) {
    return new Intl.DateTimeFormat('zh-CN', {
        timeZone: timezone,
        dateStyle: 'full',
        timeStyle: 'long',
    }).format(new Date());
}