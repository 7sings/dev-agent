
import { describe, it, expect } from 'vitest';

import {
    decodeText,
    computeContentHash,
} from '../../src/rag/document-loader.js';

describe('decodeText', () => {
    it.each([
        '',
        'Hello World',
        '你好，世界',
        'Hello 世界 🌍',
        '😀🚀',
        'const x = 1;',
        '   ',
        '\t\n\r\n',
        '  const x = 1;\n',
        '第一行\n第二行\n',
    ])('正确解码并保留文本内容：%j', content => {
        expect(
            decodeText(Buffer.from(content, 'utf8')),
        ).toBe(content);
    });

    it.each([
        [0x00],
        [0x41, 0x00, 0x42],
        [0x00, 0x41],
        [0x41, 0x00],
        [0x00, 0x00, 0x00],
    ].map(bytes => ({ bytes })))(
        '拒绝包含 NUL 字节的数据：$bytes',
        ({ bytes }) => {
            expect(() =>
                decodeText(Uint8Array.from(bytes)),
            ).toThrow();
        },
    );

    it.each([
        [0xff],
        [0xfe],
        [0xc3, 0x28],
        [0x80],
        [0xe4, 0xb8],
        [0xf0, 0x9f, 0x98],
        [0xc0, 0xaf],
        [0xed, 0xa0, 0x80],
    ].map(bytes => ({ bytes })))(
        '拒绝非法 UTF-8：$bytes',
        ({ bytes }) => {
            expect(() =>
                decodeText(Uint8Array.from(bytes)),
            ).toThrow();
        },
    );

    it('默认移除 UTF-8 BOM', () => {
        const buffer = Uint8Array.from([
            0xef, 0xbb, 0xbf,
            0x41, 0x42, 0x43,
        ]);

        expect(decodeText(buffer)).toBe('ABC');
    });

    it('支持普通 Uint8Array', () => {
        const bytes = Uint8Array.from([
            0x41, 0x42, 0x43,
        ]);

        expect(decodeText(bytes)).toBe('ABC');
    });

    it('不修改输入数据', () => {
        const buffer = Buffer.from('你好');
        const original = Buffer.from(buffer);

        decodeText(buffer);

        expect(buffer).toEqual(original);
    });
});

describe('computeContentHash', () => {
    it('空内容的 SHA-256 符合已知结果', () => {
        expect(
            computeContentHash(new Uint8Array()),
        ).toBe(
            'e3b0c44298fc1c149afbf4c8996fb924' +
            '27ae41e4649b934ca495991b7852b855',
        );
    });

    it('abc 的 SHA-256 符合已知结果', () => {
        expect(
            computeContentHash(Buffer.from('abc')),
        ).toBe(
            'ba7816bf8f01cfea414140de5dae2223' +
            'b00361a396177a9cb410ff61f20015ad',
        );
    });

    it('相同内容产生相同 Hash', () => {
        const a = Buffer.from('const x = 1;');
        const b = Buffer.from('const x = 1;');

        expect(computeContentHash(a))
            .toBe(computeContentHash(b));
    });

    it('不同内容产生不同 Hash', () => {
        expect(
            computeContentHash(Buffer.from('const x = 1;')),
        ).not.toBe(
            computeContentHash(Buffer.from('const x = 2;')),
        );
    });

    it.each([
        '',
        'hello',
        '中文',
        '😀',
    ])('返回 64 位小写十六进制字符串：%j', content => {
        expect(
            computeContentHash(Buffer.from(content)),
        ).toMatch(/^[0-9a-f]{64}$/);
    });

    it('Buffer 与相同字节的 Uint8Array 产生相同 Hash', () => {
        const buffer = Buffer.from('hello');
        const bytes = Uint8Array.from(buffer);

        expect(computeContentHash(buffer))
            .toBe(computeContentHash(bytes));
    });

    it('能够检测空格变化', () => {
        expect(
            computeContentHash(Buffer.from('hello')),
        ).not.toBe(
            computeContentHash(Buffer.from('hello ')),
        );
    });

    it('能够检测换行符变化', () => {
        expect(
            computeContentHash(Buffer.from('a\nb')),
        ).not.toBe(
            computeContentHash(Buffer.from('a\r\nb')),
        );
    });

    it('解码结果相同不代表原始字节 Hash 相同', () => {
        const a = Buffer.from('ABC');
        const b = Uint8Array.from([
            0xef, 0xbb, 0xbf,
            0x41, 0x42, 0x43,
        ]);

        expect(decodeText(a)).toBe(decodeText(b));

        expect(computeContentHash(a))
            .not.toBe(computeContentHash(b));
    });

    it('允许对非法 UTF-8 字节计算 Hash', () => {
        const bytes = Uint8Array.from([0xff, 0xfe]);

        expect(
            computeContentHash(bytes),
        ).toMatch(/^[0-9a-f]{64}$/);
    });

    it('允许对包含 NUL 字节的数据计算 Hash', () => {
        const bytes = Uint8Array.from([0x41, 0x00]);

        expect(
            computeContentHash(bytes),
        ).toMatch(/^[0-9a-f]{64}$/);
    });

    it('不修改输入数据', () => {
        const buffer = Buffer.from('hello');
        const original = Buffer.from(buffer);

        computeContentHash(buffer);

        expect(buffer).toEqual(original);
    });
});
