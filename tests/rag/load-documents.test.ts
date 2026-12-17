
import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
    vi,
} from 'vitest';

import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';

import {
    loadDocuments,
} from '../../src/rag/document-loader.js';

import {
    scanRepository,
    type ScannedFile,
} from '../../src/rag/repository-scanner.js';

vi.mock('node:fs/promises', async importOriginal => {
    const actual =
        await importOriginal<typeof import('node:fs/promises')>();

    return {
        ...actual,
        realpath: vi.fn(actual.realpath),
        stat: vi.fn(actual.stat),
        lstat: vi.fn(actual.lstat),
        readFile: vi.fn(actual.readFile),
    };
});

const actualFs =
    await vi.importActual<typeof import('node:fs/promises')>(
        'node:fs/promises',
    );

// Loader 使用的是无 encoding 的 Buffer 读取方式。
// 在测试层收窄 Mock 签名，避免 Node.js 重载类型冲突。
type ReadBuffer = (
    filePath: string,
    options?: { signal?: AbortSignal },
) => Promise<Buffer>;

const readBufferMock = vi.mocked(
    fs.readFile as ReadBuffer,
);

let workspace: string;
let root: string;

beforeEach(async () => {
    vi.resetAllMocks();

    vi.mocked(fs.realpath)
        .mockImplementation(actualFs.realpath);

    vi.mocked(fs.stat)
        .mockImplementation(actualFs.stat);

    vi.mocked(fs.lstat)
        .mockImplementation(actualFs.lstat);

    vi.mocked(fs.readFile)
        .mockImplementation(actualFs.readFile);

    const temp = await fs.mkdtemp(
        path.join(os.tmpdir(), 'document-loader-'),
    );

    workspace = await actualFs.realpath(temp);
    root = path.join(workspace, 'repo');

    await fs.mkdir(root);
});

afterEach(async () => {
    await fs.rm(workspace, {
        recursive: true,
        force: true,
    });
});

function scannedFile(relativePath: string): ScannedFile {
    return {
        absolutePath: path.join(root, relativePath),
        relativePath,
    };
}

async function createFile(
    relativePath: string,
    content: string | Uint8Array = 'const x = 1;',
): Promise<ScannedFile> {
    const file = scannedFile(relativePath);

    await fs.mkdir(path.dirname(file.absolutePath), {
        recursive: true,
    });

    await fs.writeFile(file.absolutePath, content);

    return file;
}

function hash(content: string | Uint8Array): string {
    return createHash('sha256')
        .update(content)
        .digest('hex');
}

describe('loadDocuments - 根目录与参数校验', () => {
    it.each([
        '',
        ' ',
        '\t',
        '\n',
        null as unknown as string,
    ])('拒绝非法根路径：%j', async input => {
        await expect(
            loadDocuments(input, []),
        ).rejects.toThrow();

        expect(fs.realpath).not.toHaveBeenCalled();
    });

    const invalidBudgets = [
        0,
        -1,
        1.5,
        NaN,
        Infinity,
        -Infinity,
        Number.MAX_SAFE_INTEGER + 1,
        null as unknown as number,
    ];

    it.each(invalidBudgets)(
        '拒绝非法 maxFileSize：%s',
        async maxFileSize => {
            await expect(
                loadDocuments(root, [], { maxFileSize }),
            ).rejects.toThrow();

            expect(fs.realpath).not.toHaveBeenCalled();
        },
    );

    it.each(invalidBudgets)(
        '拒绝非法 maxTotalBytes：%s',
        async maxTotalBytes => {
            await expect(
                loadDocuments(root, [], { maxTotalBytes }),
            ).rejects.toThrow();

            expect(fs.realpath).not.toHaveBeenCalled();
        },
    );

    it('拒绝不存在的根目录', async () => {
        await expect(
            loadDocuments(path.join(root, 'missing'), []),
        ).rejects.toMatchObject({
            code: 'ENOENT',
        });
    });

    it('拒绝普通文件作为根目录', async () => {
        const file = await createFile('index.ts');

        await expect(
            loadDocuments(file.absolutePath, []),
        ).rejects.toThrow(/directory/i);
    });

    it('空文件列表仍然校验根目录', async () => {
        expect(await loadDocuments(root, []))
            .toEqual([]);

        expect(fs.realpath).toHaveBeenCalled();
        expect(fs.stat).toHaveBeenCalled();
        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('支持相对根目录路径', async () => {
        const file = await createFile('index.ts');

        const relativeRoot = path.relative(
            process.cwd(),
            root,
        );

        expect(
            await loadDocuments(relativeRoot, [file]),
        ).toEqual(
            await loadDocuments(root, [file]),
        );
    });
});

describe('loadDocuments - 正常加载', () => {
    it('构建完整 CodeDocument', async () => {
        const content = 'const x = 1;';
        const file = await createFile('src/index.ts', content);

        expect(
            await loadDocuments(root, [file]),
        ).toEqual([
            {
                id: 'src/index.ts',
                content,
                contentHash: hash(content),
                sizeBytes: Buffer.byteLength(content),
            },
        ]);
    });

    it('按照输入文件顺序返回文档', async () => {
        const a = await createFile('a.ts');
        const b = await createFile('b.ts');

        const documents = await loadDocuments(root, [b, a]);

        expect(documents.map(doc => doc.id))
            .toEqual(['b.ts', 'a.ts']);
    });

    it('保留空文件', async () => {
        const file = await createFile('empty.ts', '');

        expect(
            await loadDocuments(root, [file]),
        ).toEqual([
            {
                id: 'empty.ts',
                content: '',
                contentHash: hash(''),
                sizeBytes: 0,
            },
        ]);
    });

    it('保留纯空白及换行符', async () => {
        const content = '  \t\n\r\n  ';
        const file = await createFile('blank.ts', content);

        expect(
            await loadDocuments(root, [file]),
        ).toEqual([
            {
                id: 'blank.ts',
                content,
                contentHash: hash(content),
                sizeBytes: Buffer.byteLength(content),
            },
        ]);
    });

    it('中文和 Emoji 使用真实字节大小', async () => {
        const content = '你好😀';
        const file = await createFile('unicode.ts', content);

        const documents = await loadDocuments(root, [file]);

        expect(documents[0]?.content).toBe(content);
        expect(documents[0]?.sizeBytes).toBe(10);
        expect(documents[0]?.contentHash).toBe(hash(content));
    });

    it('同内容不同路径拥有不同 ID 和相同 Hash', async () => {
        const a = await createFile('src/a.ts', 'same');
        const b = await createFile('src/b.ts', 'same');

        const documents = await loadDocuments(root, [a, b]);

        expect(documents.map(doc => doc.id))
            .toEqual(['src/a.ts', 'src/b.ts']);

        expect(documents.map(doc => doc.contentHash))
            .toEqual([hash('same'), hash('same')]);
    });

    it('文件修改后 ID 不变而 Hash 变化', async () => {
        const file = await createFile('index.ts', 'old');

        const before = await loadDocuments(root, [file]);

        await fs.writeFile(file.absolutePath, 'new');

        const after = await loadDocuments(root, [file]);

        expect(before[0]?.id).toBe('index.ts');
        expect(after[0]?.id).toBe('index.ts');

        expect(before[0]?.contentHash).toBe(hash('old'));
        expect(after[0]?.contentHash).toBe(hash('new'));
    });

    it('允许根目录本身为软链接', async () => {
        const file = await createFile('index.ts');
        const alias = path.join(workspace, 'repo-alias');

        await fs.symlink(root, alias, 'dir');

        expect(
            await loadDocuments(alias, [file]),
        ).toEqual(
            await loadDocuments(root, [file]),
        );
    });

    it('保留文件名中的 Unicode 和空格', async () => {
        const file = await createFile('src/中文 文件.ts');

        const documents = await loadDocuments(root, [file]);

        expect(documents[0]?.id).toBe('src/中文 文件.ts');
    });
});

describe('loadDocuments - 路径安全与 ID', () => {
    it('拒绝非绝对路径的 absolutePath', async () => {
        await expect(
            loadDocuments(root, [
                {
                    absolutePath: 'src/index.ts',
                    relativePath: 'src/index.ts',
                },
            ]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('拒绝仓库外部文件', async () => {
        const outside = path.join(workspace, 'outside.ts');

        await fs.writeFile(outside, 'outside');

        await expect(
            loadDocuments(root, [
                {
                    absolutePath: outside,
                    relativePath: '../outside.ts',
                },
            ]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('拒绝具有相同路径前缀的外部文件', async () => {
        const outsideRoot = `${root}-other`;

        await fs.mkdir(outsideRoot);

        const outside = path.join(outsideRoot, 'index.ts');

        await fs.writeFile(outside, 'outside');

        await expect(
            loadDocuments(root, [
                {
                    absolutePath: outside,
                    relativePath: '../repo-other/index.ts',
                },
            ]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('拒绝不匹配的 relativePath', async () => {
        const file = await createFile('src/index.ts');

        await expect(
            loadDocuments(root, [
                {
                    ...file,
                    relativePath: 'src/other.ts',
                },
            ]),
        ).rejects.toThrow();
    });

    it.each([
        'src/./index.ts',
        'src/core/../index.ts',
        'src//index.ts',
        './src/index.ts',
    ])('拒绝非规范相对路径：%s', async relativePath => {
        const file = await createFile('src/index.ts');

        await expect(
            loadDocuments(root, [
                {
                    ...file,
                    relativePath,
                },
            ]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('拒绝重复 Document ID', async () => {
        const file = await createFile('index.ts');

        await expect(
            loadDocuments(root, [file, { ...file }]),
        ).rejects.toThrow();

        expect(fs.readFile).toHaveBeenCalledTimes(1);
    });

    it('拒绝普通文件被替换成软链接', async () => {
        const file = await createFile('index.ts');
        const target = await createFile('target.ts');

        await fs.unlink(file.absolutePath);
        await fs.symlink(target.absolutePath, file.absolutePath);

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it.each([
        true,
        false,
    ])('拒绝中间目录软链接（越界：%s）', async outside => {
        const file = await createFile('src/index.ts');

        const target = path.join(
            outside ? workspace : root,
            'target-directory',
        );

        await fs.mkdir(target);

        await fs.writeFile(
            path.join(target, 'index.ts'),
            'target content',
        );

        const src = path.join(root, 'src');

        await fs.rm(src, { recursive: true });
        await fs.symlink(target, src, 'dir');

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });
});

describe('loadDocuments - 文件及目录过滤', () => {
    it.each([
        'image.png',
        '.hidden.ts',
        '.env.production.json',
        'config/SECRETS.JSON',
        'src/node_modules/lib/index.ts',
        'src/.private/nested/index.ts',
    ])('拒绝非法候选文件：%s', async relativePath => {
        const file = await createFile(relativePath);

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });
});

describe('loadDocuments - 文本内容校验', () => {
    it('拒绝非法 UTF-8', async () => {
        const file = await createFile(
            'invalid.ts',
            Uint8Array.from([0xff, 0xfe]),
        );

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toThrow();
    });

    it('拒绝包含 NUL 的文件', async () => {
        const file = await createFile(
            'binary.ts',
            Uint8Array.from([0x41, 0x00, 0x42]),
        );

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toThrow();
    });

    it('BOM 解码后移除，但 Hash 保留原始字节差异', async () => {
        const bytes = Uint8Array.from([
            0xef, 0xbb, 0xbf,
            0x41, 0x42, 0x43,
        ]);

        const file = await createFile('bom.ts', bytes);

        expect(
            await loadDocuments(root, [file]),
        ).toEqual([
            {
                id: 'bom.ts',
                content: 'ABC',
                contentHash: hash(bytes),
                sizeBytes: 6,
            },
        ]);
    });

    it('第二个文件非法时不返回部分文档', async () => {
        const valid = await createFile('valid.ts', 'hello');

        const invalid = await createFile(
            'invalid.ts',
            Uint8Array.from([0xff]),
        );

        await expect(
            loadDocuments(root, [valid, invalid]),
        ).rejects.toThrow();
    });
});

describe('loadDocuments - 资源预算', () => {
    it('恰好达到单文件大小预算时成功', async () => {
        const file = await createFile('index.ts', '12345');

        const documents = await loadDocuments(root, [file], {
            maxFileSize: 5,
        });

        expect(documents[0]?.sizeBytes).toBe(5);
    });

    it('读取前拒绝超出单文件大小的文件', async () => {
        const file = await createFile('index.ts', '123456');

        await expect(
            loadDocuments(root, [file], {
                maxFileSize: 5,
            }),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('累计字节数恰好达到预算时成功', async () => {
        const a = await createFile('a.ts', '123');
        const b = await createFile('b.ts', '4567');

        const documents = await loadDocuments(root, [a, b], {
            maxTotalBytes: 7,
        });

        expect(
            documents.reduce(
                (sum, doc) => sum + doc.sizeBytes,
                0,
            ),
        ).toBe(7);
    });

    it('读取前检查当前文件与历史累计大小', async () => {
        const a = await createFile('a.ts', '1234');
        const b = await createFile('b.ts', '5678');

        await expect(
            loadDocuments(root, [a, b], {
                maxTotalBytes: 7,
            }),
        ).rejects.toThrow();

        expect(fs.readFile).toHaveBeenCalledTimes(1);
        expect(fs.readFile).not.toHaveBeenCalledWith(
            b.absolutePath,
            expect.anything(),
        );
    });

    it('第一个文件就超过总预算时不读取', async () => {
        const file = await createFile('index.ts', '123456');

        await expect(
            loadDocuments(root, [file], {
                maxTotalBytes: 5,
            }),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('读取期间文件增长，重新检查单文件预算', async () => {
        const file = await createFile('index.ts', '123');

        readBufferMock.mockResolvedValueOnce(
            Buffer.from('123456'),
        );

        await expect(
            loadDocuments(root, [file], {
                maxFileSize: 5,
            }),
        ).rejects.toThrow();

        expect(fs.readFile).toHaveBeenCalledTimes(1);
    });

    it('读取期间文件增长，重新检查总量预算', async () => {
        const a = await createFile('a.ts', '1234');
        const b = await createFile('b.ts', '5');

        readBufferMock
            .mockResolvedValueOnce(Buffer.from('1234'))
            .mockResolvedValueOnce(Buffer.from('567'));

        await expect(
            loadDocuments(root, [a, b], {
                maxFileSize: 10,
                maxTotalBytes: 6,
            }),
        ).rejects.toThrow();

        expect(fs.readFile).toHaveBeenCalledTimes(2);
    });

    it('使用实际读取大小而非元数据大小更新累计预算', async () => {
        const a = await createFile('a.ts', '1234');
        const b = await createFile('b.ts', '5678');

        // 模拟第一个文件在读取时缩短为 2 字节
        readBufferMock.mockResolvedValueOnce(
            Buffer.from('12'),
        );

        const documents = await loadDocuments(root, [a, b], {
            maxTotalBytes: 6,
        });

        expect(documents.map(doc => doc.sizeBytes))
            .toEqual([2, 4]);
    });

    it('默认允许恰好 64 KiB 的文件', async () => {
        const file = await createFile(
            'index.ts',
            Buffer.alloc(64 * 1024, 0x61),
        );

        const documents = await loadDocuments(root, [file]);

        expect(documents[0]?.sizeBytes).toBe(64 * 1024);
    });

    it('默认拒绝超过 64 KiB 的文件', async () => {
        const file = await createFile(
            'index.ts',
            Buffer.alloc(64 * 1024 + 1, 0x61),
        );

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });
});

describe('loadDocuments - AbortSignal', () => {
    it('入口取消优先于参数校验及文件系统操作', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel before load');

        controller.abort(reason);

        await expect(
            loadDocuments(
                '',
                [],
                { maxFileSize: 0 },
                controller.signal,
            ),
        ).rejects.toBe(reason);

        expect(fs.realpath).not.toHaveBeenCalled();
        expect(fs.stat).not.toHaveBeenCalled();
        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('根目录 realpath 后检查取消', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel after root realpath');

        vi.mocked(fs.realpath).mockImplementationOnce(
            async () => {
                controller.abort(reason);
                return root;
            },
        );

        await expect(
            loadDocuments(root, [], {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.stat).not.toHaveBeenCalled();
    });

    it('根目录 stat 后检查取消', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel after root stat');

        const file = await createFile('index.ts');

        vi.mocked(fs.stat).mockImplementationOnce(
            async (...args) => {
                const result = await actualFs.stat(...args);
                controller.abort(reason);
                return result;
            },
        );

        await expect(
            loadDocuments(root, [file], {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.lstat).not.toHaveBeenCalled();
    });

    it('候选文件 lstat 后检查取消', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel after lstat');

        const file = await createFile('index.ts');

        vi.mocked(fs.lstat).mockImplementationOnce(
            async (...args) => {
                const result = await actualFs.lstat(...args);
                controller.abort(reason);
                return result;
            },
        );

        await expect(
            loadDocuments(root, [file], {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.realpath).toHaveBeenCalledTimes(1);
        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('候选文件 realpath 后检查取消', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel after file realpath');

        const file = await createFile('index.ts');

        vi.mocked(fs.realpath)
            .mockResolvedValueOnce(root)
            .mockImplementationOnce(async () => {
                controller.abort(reason);
                return file.absolutePath;
            });

        await expect(
            loadDocuments(root, [file], {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('向 readFile 传递调用方的 Signal', async () => {
        const controller = new AbortController();
        const file = await createFile('index.ts');

        await loadDocuments(
            root,
            [file],
            {},
            controller.signal,
        );

        expect(fs.readFile).toHaveBeenCalledWith(
            file.absolutePath,
            expect.objectContaining({
                signal: controller.signal,
            }),
        );
    });

    it('读取完成后取消，不继续处理后续文件', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel after read');

        const a = await createFile('a.ts');
        const b = await createFile('b.ts');

        readBufferMock.mockImplementationOnce(async () => {
            controller.abort(reason);
            return Buffer.from('hello');
        });

        await expect(
            loadDocuments(root, [a, b], {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.readFile).toHaveBeenCalledTimes(1);
        expect(fs.lstat).toHaveBeenCalledTimes(1);
    });
});

describe('loadDocuments - 异常传播', () => {
    it('候选文件不存在时传播 ENOENT', async () => {
        const file = scannedFile('missing.ts');

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toMatchObject({
            code: 'ENOENT',
        });
    });

    it('拒绝目录伪装成普通文件', async () => {
        const file = scannedFile('directory.ts');

        await fs.mkdir(file.absolutePath);

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toThrow();

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('传播候选文件 realpath 异常', async () => {
        const file = await createFile('index.ts');

        const error = Object.assign(
            new Error('file disappeared'),
            { code: 'ENOENT' },
        );

        vi.mocked(fs.realpath)
            .mockResolvedValueOnce(root)
            .mockRejectedValueOnce(error);

        await expect(
            loadDocuments(root, [file]),
        ).rejects.toBe(error);

        expect(fs.readFile).not.toHaveBeenCalled();
    });

    it('传播读取异常，不继续加载后续文件', async () => {
        const a = await createFile('a.ts');
        const b = await createFile('b.ts');

        const error = Object.assign(
            new Error('permission denied'),
            { code: 'EACCES' },
        );

        readBufferMock.mockRejectedValueOnce(error);

        await expect(
            loadDocuments(root, [a, b]),
        ).rejects.toBe(error);

        expect(fs.readFile).toHaveBeenCalledTimes(1);
    });
});

describe('Repository Scanner + Document Loader', () => {
    it('扫描并加载真实仓库候选文件', async () => {
        await createFile('src/index.ts', 'const x = 1;');
        await createFile('docs/README.md', '# Hello');
        await createFile('tests/index.test.ts', 'test code');

        await createFile('node_modules/lib/index.ts');
        await createFile('.env', 'FAKE_TEST_VALUE');
        await createFile('image.png');

        const files = await scanRepository(root);
        const documents = await loadDocuments(root, files);

        expect(documents).toEqual([
            {
                id: 'docs/README.md',
                content: '# Hello',
                contentHash: hash('# Hello'),
                sizeBytes: 7,
            },
            {
                id: 'src/index.ts',
                content: 'const x = 1;',
                contentHash: hash('const x = 1;'),
                sizeBytes: 12,
            },
            {
                id: 'tests/index.test.ts',
                content: 'test code',
                contentHash: hash('test code'),
                sizeBytes: 9,
            },
        ]);

        expect(fs.readFile).toHaveBeenCalledTimes(3);
    });

    it('文件扫描后被删除，整个加载任务失败', async () => {
        const file = await createFile('src/index.ts');

        const files = await scanRepository(root);

        await fs.unlink(file.absolutePath);

        await expect(
            loadDocuments(root, files),
        ).rejects.toMatchObject({
            code: 'ENOENT',
        });

        expect(fs.readFile).not.toHaveBeenCalled();
    });
});
