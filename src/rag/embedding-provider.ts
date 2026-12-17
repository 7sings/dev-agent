import OpenAI from 'openai';

import type {
    EmbeddingProvider,
} from './types.js';
import { magnitude } from './similarity.js';

export interface OpenAIEmbeddingConfig {
    apiKey: string;
    baseURL?: string;
    model: string;
}

export class OpenAIEmbeddingProvider
    implements EmbeddingProvider {

    private readonly client: OpenAI;
    private readonly model: string;

    constructor(config: OpenAIEmbeddingConfig) {
        // TODO
        const { apiKey, baseURL, model } = config;
        // TODO: 初始化 SDK
        this.client = new OpenAI({
            apiKey,
            baseURL,
        });
        // TODO: 保存模型名称
        this.model = model;
    }
    /**
     * 返回与输入文本数量、顺序一一对应的合法向量。
     * 所有向量维度必须一致。
     * 无法满足契约时抛出异常。
     */
    async embed(
        texts: readonly string[],
        signal?: AbortSignal,
    ): Promise<number[][]> {
        signal?.throwIfAborted();

        // TODO
        const len = texts.length;
        if (!len) {
            return [];
        }
        for (let i = 0; i < len; i++) {
            if (!(i in texts)) {
                throw new Error(`Input texts has empty slot: ${i}`);
            }

            const text = texts[i];

            if (typeof text !== 'string' || !/\S/.test(text)) {
                throw new Error(`Invalid text at index: ${i}`);
            }
        }


        const response = await this.client.embeddings.create(
            {
                model: this.model,
                input: [...texts],
                encoding_format: 'float',
            },
            { signal },
        );
        signal?.throwIfAborted();

        const res: number[][] = [];
        const added = new Set<number>();
        const resData = response.data;
        if (resData.length !== len) {
            throw new Error(`The response length does not match the input texts!`);
        }
        let expectedDimension: number;
        resData.forEach(item => {
            const { index, embedding } = item;
            if (index < 0 || index >= len || !Number.isSafeInteger(index)) {
                throw new Error(`The response data index ${index} is invalid`);
            }
            if (added.has(index)) {
                throw new Error(`Found same embedding index: ${index}`);
            }
            if (!Array.isArray(embedding)) {
                throw new Error(`Invalid embedding at index: ${index}`);
            }
            const actualDimension = embedding.length;
            if (expectedDimension === undefined) {
                expectedDimension = actualDimension;
            }
            if (expectedDimension !== undefined && expectedDimension !== actualDimension) {
                throw new Error(`Expected dimension is ${expectedDimension}, but the actual dimension is ${actualDimension}`);
            }
            if (magnitude(embedding) === 0) {
                throw new Error(`Zero embedding at index: ${index}`);
            }
            res[index] = embedding;
            added.add(index);
        });

        if (added.size !== len) {
            throw new Error('Missing embedding results');
        }

        return res;
    }
}