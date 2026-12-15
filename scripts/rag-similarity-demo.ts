import {
    OpenAIEmbeddingProvider,
} from '../src/rag/embedding-provider.js';

import {
    cosineSimilarity,
    magnitude,
} from '../src/rag/similarity.js';

const provider = new OpenAIEmbeddingProvider({
    apiKey: 'ollama',
    baseURL: 'http://127.0.0.1:11434/v1',
    model: 'bge-m3',
});

const texts = [
    '香蕉',
    'Banana',
    '香蕉是一种黄色的水果',
    'A banana is a yellow fruit',
    '苹果是一种常见的水果',
    'An apple is a common fruit',
];

const start = performance.now();

const vectors = await provider.embed(texts);

console.log(
    `Embedding 耗时: ${(performance.now() - start).toFixed(2)}ms`,
);

console.table(
    vectors.map((vector, index) => ({
        text: texts[index],
        dimension: vector.length,
        magnitude: magnitude(vector).toFixed(6),
    })),
);

console.table(
    vectors.map((a, i) => ({
        text: texts[i],
        ...Object.fromEntries(
            vectors.map((b, j) => [
                texts[j],
                cosineSimilarity(a, b).toFixed(4),
            ]),
        ),
    })),
);