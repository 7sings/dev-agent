import { z } from 'zod';
import { defineTool } from '../tools/define-tool.js';

let executeCount = 0;

const echoTool = defineTool({
    name: 'echo',
    description: 'Return the provided message',

    parameters: z.strictObject({
        message: z.string().min(1),
        repeat: z.number().int().min(1).max(5),
    }),

    async execute(args) {
        executeCount++;
        return args.message.repeat(args.repeat);
    },
});

const testCases: {
    name: string;
    args: unknown;
    expected: unknown;
}[] = [
        {
            name: '合法参数',
            args: { message: 'hi', repeat: 3 },
            expected: 'hihihi',
        },
        {
            name: 'repeat 最小边界',
            args: { message: 'hi', repeat: 1 },
            expected: 'hi',
        },
        {
            name: 'repeat 最大边界',
            args: { message: 'hi', repeat: 5 },
            expected: 'hihihihihi',
        },
        {
            name: 'repeat 小于最小值',
            args: { message: 'hi', repeat: 0 },
            expected: 'error',
        },
        {
            name: 'repeat 超过最大值',
            args: { message: 'hi', repeat: 6 },
            expected: 'error',
        },
        {
            name: 'repeat 不是整数',
            args: { message: 'hi', repeat: 2.5 },
            expected: 'error',
        },
        {
            name: 'repeat 类型错误',
            args: { message: 'hi', repeat: '3' },
            expected: 'error',
        },
        {
            name: '缺少 repeat',
            args: { message: 'hi' },
            expected: 'error',
        },
        {
            name: 'message 为空',
            args: { message: '', repeat: 3 },
            expected: 'error',
        },
        {
            name: '存在额外属性',
            args: { message: 'hi', repeat: 3, extra: true },
            expected: 'error',
        },
        {
            name: '参数为 null',
            args: null,
            expected: 'error',
        },
    ];

for (const { name, args, expected } of testCases) {
    const beforeCount = executeCount;

    try {
        const result = await echoTool.execute(args);

        const passed =
            result === expected &&
            executeCount === beforeCount + 1;

        console.log(`${passed ? '✅' : '❌'} ${name}`, result);
    } catch (error) {
        const passed =
            expected === 'error' &&
            error instanceof z.ZodError &&
            executeCount === beforeCount;

        console.log(`${passed ? '✅' : '❌'} ${name}`);
    }
}

console.log('业务函数执行次数:', executeCount);
console.log('Tool Schema:', JSON.stringify(echoTool.schema, null, 2));