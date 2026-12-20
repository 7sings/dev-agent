import { describe, it, expect } from 'vitest';
import { truncateText } from '../../src/utils/truncate-text.js';

const MARKER = '\n[... content omitted ...]\n';

describe('truncateText', () => {
    const text = '0123456789'.repeat(10);

    it('未超过预算时保留原文', () => {
        expect(truncateText(text, 100)).toBe(text);
        expect(truncateText(text, 200)).toBe(text);
    });

    it('偶数预算平均分配头尾', () => {
        expect(truncateText(text, MARKER.length + 6))
            .toBe(`012${MARKER}789`);
    });

    it('奇数预算优先分配给头部', () => {
        expect(truncateText(text, MARKER.length + 5))
            .toBe(`012${MARKER}89`);
    });

    it('尾部预算为零时不返回原文', () => {
        expect(truncateText(text, MARKER.length + 1))
            .toBe(`0${MARKER}`);
    });

    it('预算不足以容纳正文时只保留提示', () => {
        expect(truncateText(text, MARKER.length))
            .toBe(MARKER);

        expect(truncateText(text, 5))
            .toBe(MARKER.slice(0, 5));

        expect(truncateText(text, 0)).toBe('');
    });

    it.each([
        -1,
        1.5,
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1,
    ])('拒绝非法预算 %s', (budget) => {
        expect(() => truncateText(text, budget)).toThrow();
    });

    it('任何合法预算下输出都不会超限', () => {
        for (let budget = 0; budget <= 120; budget++) {
            expect(truncateText(text, budget).length)
                .toBeLessThanOrEqual(budget);
        }
    });
});