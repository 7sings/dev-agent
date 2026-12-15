
import {
    describe,
    it,
    expect,
    beforeEach,
    vi,
} from 'vitest';

import { OpenAIEmbeddingProvider }
    from '../../src/rag/embedding-provider.js';

const { mockCreate, mockConstructor } = vi.hoisted(() => ({
    mockCreate: vi.fn(),
    mockConstructor: vi.fn(),
}));

vi.mock('openai', () => ({
    default: class MockOpenAI {
        embeddings = {
            create: mockCreate,
        };

        constructor(config: unknown) {
            mockConstructor(config);
        }
    },
}));

function createResponse(
    data: { index: number; embedding: number[] }[],
) {
    return {
        object: 'list',
        model: 'test-embedding-model',
        data: data.map(item => ({
            object: 'embedding',
            ...item,
        })),
        usage: {
            prompt_tokens: 10,
            total_tokens: 10,
        },
    };
}

describe('OpenAIEmbeddingProvider', () => {
    let provider: OpenAIEmbeddingProvider;

    beforeEach(() => {
        vi.resetAllMocks();

        provider = new OpenAIEmbeddingProvider({
            apiKey: 'test-key',
            baseURL: 'https://example.com/v1',
            model: 'test-embedding-model',
        });

        mockCreate.mockResolvedValue(
            createResponse([
                { index: 0, embedding: [1, 2] },
            ]),
        );
    });

    describe('SDK 初始化与请求参数', () => {
        it('正确初始化 OpenAI SDK', () => {
            expect(mockConstructor).toHaveBeenCalledWith({
                apiKey: 'test-key',
                baseURL: 'https://example.com/v1',
            });
        });

        it('传递正确的模型及文本参数', async () => {
            await provider.embed(['MCP']);

            expect(mockCreate).toHaveBeenCalledTimes(1);
            expect(mockCreate).toHaveBeenCalledWith(
                {
                    model: 'test-embedding-model',
                    input: ['MCP'],
                    encoding_format: 'float',
                },
                { signal: undefined },
            );
        });

        it('多个文本通过一次批量请求发送', async () => {
            mockCreate.mockResolvedValue(
                createResponse([
                    { index: 0, embedding: [1, 0] },
                    { index: 1, embedding: [0, 1] },
                    { index: 2, embedding: [1, 1] },
                ]),
            );

            await provider.embed(['MCP', 'Skill', 'Plugin']);

            expect(mockCreate).toHaveBeenCalledTimes(1);

            expect(mockCreate).toHaveBeenCalledWith(
                expect.objectContaining({
                    input: ['MCP', 'Skill', 'Plugin'],
                }),
                expect.any(Object),
            );
        });

        it('保留合法文本的首尾空白', async () => {
            await provider.embed(['  MCP  \n']);

            expect(mockCreate).toHaveBeenCalledWith(
                expect.objectContaining({
                    input: ['  MCP  \n'],
                }),
                expect.any(Object),
            );
        });
    });

    describe('输入校验', () => {
        it('空数组返回空结果且不发起请求', async () => {
            await expect(provider.embed([]))
                .resolves.toEqual([]);

            expect(mockCreate).not.toHaveBeenCalled();
        });

        const invalidInputs = [
            { name: '空字符串', value: [''] },
            { name: '纯空格', value: ['   '] },
            { name: '换行和制表符', value: ['\n\t'] },
            {
                name: '混合合法与非法文本',
                value: ['MCP', ''],
            },
            {
                name: '数组空槽',
                value: new Array<string>(1),
            },
            {
                name: '非字符串数字',
                value: [123] as unknown as string[],
            },
            {
                name: 'null',
                value: [null] as unknown as string[],
            },
        ];

        it.each(invalidInputs)(
            '拒绝非法输入：$name',
            async ({ value }) => {
                await expect(provider.embed(value))
                    .rejects.toThrow();

                expect(mockCreate).not.toHaveBeenCalled();
            },
        );
    });

    describe('响应顺序与数量', () => {
        it('返回合法向量', async () => {
            await expect(provider.embed(['MCP']))
                .resolves.toEqual([[1, 2]]);
        });

        it('恢复乱序响应与输入的对应关系', async () => {
            mockCreate.mockResolvedValue(
                createResponse([
                    { index: 2, embedding: [0, 0, 1] },
                    { index: 0, embedding: [1, 0, 0] },
                    { index: 1, embedding: [0, 1, 0] },
                ]),
            );

            await expect(
                provider.embed(['MCP', 'Skill', 'Plugin']),
            ).resolves.toEqual([
                [1, 0, 0],
                [0, 1, 0],
                [0, 0, 1],
            ]);
        });

        it('拒绝返回数量不足', async () => {
            await expect(provider.embed(['A', 'B']))
                .rejects.toThrow();
        });

        it('拒绝返回数量过多', async () => {
            mockCreate.mockResolvedValue(
                createResponse([
                    { index: 0, embedding: [1, 0] },
                    { index: 1, embedding: [0, 1] },
                ]),
            );

            await expect(provider.embed(['A']))
                .rejects.toThrow();
        });

        it('拒绝空响应数据', async () => {
            mockCreate.mockResolvedValue(createResponse([]));

            await expect(provider.embed(['A']))
                .rejects.toThrow();
        });
    });

    describe('index 合法性', () => {
        it.each([
            -1,
            1,
            0.5,
            NaN,
            Infinity,
        ])('拒绝非法 index: %s', async index => {
            mockCreate.mockResolvedValue(
                createResponse([
                    { index, embedding: [1, 0] },
                ]),
            );

            await expect(provider.embed(['A']))
                .rejects.toThrow();
        });

        it('拒绝重复 index', async () => {
            mockCreate.mockResolvedValue(
                createResponse([
                    { index: 0, embedding: [1, 0] },
                    { index: 0, embedding: [0, 1] },
                    { index: 2, embedding: [1, 1] },
                ]),
            );

            await expect(provider.embed(['A', 'B', 'C']))
                .rejects.toThrow();
        });

        it('拒绝存在空槽的响应数组', async () => {
            const data = new Array<{
                index: number;
                embedding: number[];
            }>(2);

            data[1] = {
                index: 1,
                embedding: [0, 1],
            };

            mockCreate.mockResolvedValue(
                createResponse(data),
            );

            await expect(provider.embed(['A', 'B']))
                .rejects.toThrow();
        });
    });

    describe('向量合法性', () => {
        const invalidEmbeddings = [
            { name: '空向量', vector: [] },
            { name: '零向量', vector: [0, 0] },
            { name: 'NaN', vector: [NaN, 1] },
            { name: 'Infinity', vector: [Infinity, 1] },
            { name: '-Infinity', vector: [-Infinity, 1] },
            {
                name: '数组空槽',
                vector: new Array<number>(2),
            },
            {
                name: '非数字元素',
                vector: ['1', 2] as unknown as number[],
            },
            {
                name: '伪数组对象',
                vector: {
                    0: 1,
                    1: 2,
                    length: 2,
                    [Symbol.iterator]: function* () {
                        yield 1;
                        yield 2;
                    },
                } as unknown as number[],
            },
        ];

        it.each(invalidEmbeddings)(
            '拒绝非法向量：$name',
            async ({ vector }) => {
                mockCreate.mockResolvedValue(
                    createResponse([
                        { index: 0, embedding: vector },
                    ]),
                );

                await expect(provider.embed(['A']))
                    .rejects.toThrow();
            },
        );

        it('拒绝批次内部向量维度不一致', async () => {
            mockCreate.mockResolvedValue(
                createResponse([
                    { index: 0, embedding: [1, 0] },
                    { index: 1, embedding: [1, 0, 0] },
                ]),
            );

            await expect(provider.embed(['A', 'B']))
                .rejects.toThrow();
        });
    });

    describe('取消与异常传播', () => {
        it('将 AbortSignal 传递给 SDK', async () => {
            const controller = new AbortController();

            await provider.embed(
                ['MCP'],
                controller.signal,
            );

            expect(mockCreate).toHaveBeenCalledWith(
                expect.any(Object),
                { signal: controller.signal },
            );
        });

        it('请求前已取消时不调用 SDK', async () => {
            const controller = new AbortController();
            const reason = new Error('cancelled');

            controller.abort(reason);

            await expect(provider.embed(
                ['MCP'],
                controller.signal,
            )).rejects.toBe(reason);

            expect(mockCreate).not.toHaveBeenCalled();
        });

        it('空数组也遵循取消优先原则', async () => {
            const controller = new AbortController();
            const reason = new Error('cancelled');

            controller.abort(reason);

            await expect(provider.embed(
                [],
                controller.signal,
            )).rejects.toBe(reason);

            expect(mockCreate).not.toHaveBeenCalled();
        });

        it('SDK 忽略取消并返回成功时仍拒绝结果', async () => {
            const controller = new AbortController();
            const reason = new Error('cancelled');

            mockCreate.mockImplementation(async () => {
                controller.abort(reason);

                return createResponse([
                    { index: 0, embedding: [1, 0] },
                ]);
            });

            await expect(provider.embed(
                ['MCP'],
                controller.signal,
            )).rejects.toBe(reason);
        });

        it('SDK 请求失败时传播原始异常', async () => {
            const error = new Error('API unavailable');

            mockCreate.mockRejectedValue(error);

            await expect(provider.embed(['MCP']))
                .rejects.toBe(error);
        });
    });

    describe('数据隔离', () => {
        it('不修改输入数组并传递独立副本', async () => {
            const texts = Object.freeze(['  MCP  ']);

            await provider.embed(texts);

            expect(texts).toEqual(['  MCP  ']);

            const request = mockCreate.mock.calls[0]?.[0];

            expect(request?.input).toEqual(texts);
            expect(request?.input).not.toBe(texts);
        });

        it('Provider 不对返回向量进行归一化', async () => {
            mockCreate.mockResolvedValue(
                createResponse([
                    { index: 0, embedding: [3, 4] },
                ]),
            );

            await expect(provider.embed(['MCP']))
                .resolves.toEqual([[3, 4]]);
        });
    });
});
