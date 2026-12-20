import { describe, it, expect } from 'vitest';
import { sliceLineRange } from '../../src/utils/line-range.js';

describe('sliceLineRange', () => {
    it('读取指定范围并保留原始换行符', () => {
        expect(sliceLineRange('abc\r\ndef\r\nghi', 2, 1))
            .toEqual({
                content: 'def\r\n',
                startLine: 2,
                endLine: 2,
                totalLines: 3,
                hasMore: true,
            });
    });

    it('支持混合换行符', () => {
        expect(sliceLineRange('a\nb\rc\r\nd', 2, 2))
            .toEqual({
                content: 'b\rc\r\n',
                startLine: 2,
                endLine: 3,
                totalLines: 4,
                hasMore: true,
            });
    });

    it('超出请求范围时读取至文件末尾', () => {
        expect(sliceLineRange('a\nb\nc', 2, 100))
            .toEqual({
                content: 'b\nc',
                startLine: 2,
                endLine: 3,
                totalLines: 3,
                hasMore: false,
            });
    });

    it('完整范围保留原始文本', () => {
        const content = '你好\r\nAgent 🚀\n';

        expect(sliceLineRange(content, 1, 100).content)
            .toBe(content);
    });

    it('保留末尾空逻辑行', () => {
        expect(sliceLineRange('abc\n', 2, 1))
            .toEqual({
                content: '',
                startLine: 2,
                endLine: 2,
                totalLines: 2,
                hasMore: false,
            });
    });

    it('空文本包含一个空逻辑行', () => {
        expect(sliceLineRange('', 1, 10))
            .toEqual({
                content: '',
                startLine: 1,
                endLine: 1,
                totalLines: 1,
                hasMore: false,
            });
    });

    it.each([
        [0, 1],
        [1, 0],
        [1.5, 1],
        [1, Infinity],
        [Number.MAX_SAFE_INTEGER + 1, 1],
        [3, 1],
    ])('拒绝非法范围 startLine=%s limit=%s', (start, limit) => {
        expect(() => sliceLineRange('a\nb', start, limit))
            .toThrow();
    });
});