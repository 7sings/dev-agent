export function dotProduct(
    a: readonly number[],
    b: readonly number[],
): number {
    validateSameDimension(a, b);

    validateVector(a);
    validateVector(b);
    // TODO
    let res = 0;
    const len = a.length;
    for (let i = 0; i < len; i++) {
        res += a[i]! * b[i]!;
    }
    return res;
}

/** 求模 */
export function magnitude(
    vector: readonly number[],
): number {
    // TODO
    validateVector(vector);
    let res = 0;
    for (const num of vector) {
        res += num * num;
    }
    return Math.sqrt(res);
}

/** 归一化 */
export function normalize(
    vector: readonly number[],
): number[] {
    // TODO


    const norm = magnitude(vector);
    if (norm === 0) {
        throw new Error('Can not normalize zero vector!');
    }


    return vector.map(n => n / norm);
}

export function cosineSimilarity(
    a: readonly number[],
    b: readonly number[],
): number {
    // TODO
    validateSameDimension(a, b);


    const score = dotProduct(normalize(a), normalize(b));

    return Math.max(-1, Math.min(1, score));
}

export function validateVector(
    vector: readonly number[],
): void {
    // TODO
    if (!vector.length) {
        throw new Error(`The vector can not be empty!`);
    }
    const n = vector.length;
    for (let i = 0; i < n; i++) {
        if (!(i in vector)) {
            throw new Error(`The vector cannot contain empty slot!`);
        }
        const num = vector[i];
        if (typeof num !== 'number') {
            throw new Error(`The vector element has to be number!`);
        }
        if (!Number.isFinite(num)) {
            throw new Error(`The vector element cannot be Infinity or NaN!`);
        }
    }

}

function validateSameDimension(a: readonly number[], b: readonly number[]): void {
    if (a.length !== b.length) {
        throw new Error('The two vector has different dimension!');
    }
}
