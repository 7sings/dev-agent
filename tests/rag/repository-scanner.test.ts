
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

import {
    scanRepository,
} from '../../src/rag/repository-scanner.js';

vi.mock('node:fs/promises', async importOriginal => {
    const actual =
        await importOriginal<typeof import('node:fs/promises')>();

    return {
        ...actual,
        realpath: vi.fn(actual.realpath),
        readdir: vi.fn(actual.readdir),
        stat: vi.fn(actual.stat),
    };
});

const actualFs =
    await vi.importActual<typeof import('node:fs/promises')>(
        'node:fs/promises',
    );

let workspace: string;
let root: string;

beforeEach(async () => {
    vi.resetAllMocks();

    vi.mocked(fs.realpath).mockImplementation(actualFs.realpath);
    vi.mocked(fs.readdir).mockImplementation(actualFs.readdir);
    vi.mocked(fs.stat).mockImplementation(actualFs.stat);

    workspace = await fs.mkdtemp(
        path.join(os.tmpdir(), 'repository-scanner-'),
    );

    workspace = await actualFs.realpath(workspace);

    root = path.join(workspace, 'repo');

    await fs.mkdir(root);
});

afterEach(async () => {
    await fs.rm(workspace, {
        recursive: true,
        force: true,
    });
});

async function createFile(
    relativePath: string,
    content = 'export const value = 1;',
): Promise<string> {
    const absolutePath = path.join(root, relativePath);

    await fs.mkdir(path.dirname(absolutePath), {
        recursive: true,
    });

    await fs.writeFile(absolutePath, content);

    return absolutePath;
}

async function scanPaths(
    scanRoot = root,
): Promise<string[]> {
    const files = await scanRepository(scanRoot);

    return files.map(file => file.relativePath);
}

describe('scanRepository - 根目录与参数校验', () => {
    it.each([
        '',
        ' ',
        '\t',
        '\n',
    ])('拒绝空白根路径：%j', async input => {
        await expect(
            scanRepository(input),
        ).rejects.toThrow();
    });

    it.each([
        0,
        -1,
        1.5,
        NaN,
        Infinity,
        -Infinity,
        Number.MAX_SAFE_INTEGER + 1,
        '10' as unknown as number,
        null as unknown as number,
    ])('拒绝非法 maxFiles：%s', async maxFiles => {
        await expect(
            scanRepository(root, { maxFiles }),
        ).rejects.toThrow();

        expect(fs.realpath).not.toHaveBeenCalled();
    });

    it('拒绝不存在的根目录', async () => {
        await expect(
            scanRepository(path.join(root, 'missing')),
        ).rejects.toMatchObject({
            code: 'ENOENT',
        });
    });

    it('拒绝普通文件作为根目录', async () => {
        const file = await createFile('index.ts');

        await expect(
            scanRepository(file),
        ).rejects.toThrow(/directory/i);
    });

    it('拒绝非字符串根路径', async () => {
        await expect(
            scanRepository(null as unknown as string),
        ).rejects.toThrow();
    });
});

describe('scanRepository - 基础扫描', () => {
    it('空目录返回空数组', async () => {
        expect(await scanRepository(root)).toEqual([]);
    });

    it('扫描单个文件并返回完整路径', async () => {
        const file = await createFile('index.ts');

        expect(await scanRepository(root)).toEqual([
            {
                absolutePath: file,
                relativePath: 'index.ts',
            },
        ]);
    });

    it('扫描同一目录中的多个文件', async () => {
        await createFile('a.ts');
        await createFile('b.ts');
        await createFile('c.ts');

        expect(await scanPaths()).toEqual([
            'a.ts',
            'b.ts',
            'c.ts',
        ]);
    });

    it('递归扫描多层目录', async () => {
        await createFile('src/core/agent.ts');
        await createFile('src/tools/read-file.ts');
        await createFile('tests/agent.test.ts');

        expect(await scanPaths()).toEqual([
            'src/core/agent.ts',
            'src/tools/read-file.ts',
            'tests/agent.test.ts',
        ]);
    });

    it('不同目录中的同名文件具有不同相对路径', async () => {
        await createFile('src/index.ts');
        await createFile('tests/index.ts');

        expect(await scanPaths()).toEqual([
            'src/index.ts',
            'tests/index.ts',
        ]);
    });

    it('支持相对路径作为扫描根目录', async () => {
        await createFile('src/index.ts');

        const relativeRoot = path.relative(
            process.cwd(),
            root,
        );

        expect(
            await scanRepository(relativeRoot),
        ).toEqual(await scanRepository(root));
    });

    it('使用确定性的字符串升序排序', async () => {
        await createFile('z.ts');
        await createFile('src/z.ts');
        await createFile('a.ts');
        await createFile('B.ts');
        await createFile('src/a.ts');

        expect(await scanPaths()).toEqual([
            'B.ts',
            'a.ts',
            'src/a.ts',
            'src/z.ts',
            'z.ts',
        ]);
    });

    it('保留文件名中的空格与 Unicode 字符', async () => {
        await createFile('src/my file.ts');
        await createFile('src/中文.ts');

        expect(await scanPaths()).toEqual([
            'src/my file.ts',
            'src/中文.ts',
        ]);
    });
});

describe('scanRepository - 文件与目录过滤', () => {
    it('忽略默认黑名单目录及其整个子树', async () => {
        for (const directory of [
            'node_modules',
            '.git',
            'dist',
            'build',
            'coverage',
            '.next',
            '.cache',
        ]) {
            await createFile(`${directory}/nested/index.ts`);
        }

        await createFile('src/index.ts');

        expect(await scanPaths()).toEqual([
            'src/index.ts',
        ]);
    });

    it('忽略任意层级的隐藏目录', async () => {
        await createFile('.hidden/index.ts');
        await createFile('src/.private/index.ts');
        await createFile('src/index.ts');

        expect(await scanPaths()).toEqual([
            'src/index.ts',
        ]);
    });

    it('不误伤名称相似的正常目录', async () => {
        await createFile('distribution/index.ts');
        await createFile('my-node_modules/index.ts');
        await createFile('src/index.ts');

        expect(await scanPaths()).toEqual([
            'distribution/index.ts',
            'my-node_modules/index.ts',
            'src/index.ts',
        ]);
    });

    it('跳过不支持的文件扩展名', async () => {
        await createFile('image.png');
        await createFile('video.mp4');
        await createFile('index.js.map');
        await createFile('Dockerfile');
        await createFile('index.ts');

        expect(await scanPaths()).toEqual([
            'index.ts',
        ]);
    });

    it('跳过敏感文件及隐藏文件', async () => {
        for (const file of [
            '.env',
            '.env.local',
            '.env.production.json',
            'secrets.json',
            'config/credentials.json',
            'config/SECRETS.JSON',
            'service-account.json',
            'src/.hidden.ts',
        ]) {
            await createFile(file);
        }

        await createFile('src/config.ts');

        expect(await scanPaths()).toEqual([
            'src/config.ts',
        ]);
    });

    it('被过滤的目录项不进入 realpath 校验', async () => {
        const ignoredFile = await createFile('image.png');
        const secretFile = await createFile('secrets.json');

        await createFile('node_modules/index.ts');
        await createFile('src/index.ts');

        await scanRepository(root);

        expect(fs.realpath).not.toHaveBeenCalledWith(
            ignoredFile,
        );

        expect(fs.realpath).not.toHaveBeenCalledWith(
            secretFile,
        );

        expect(fs.realpath).not.toHaveBeenCalledWith(
            path.join(root, 'node_modules'),
        );

        expect(fs.readdir).not.toHaveBeenCalledWith(
            path.join(root, 'node_modules'),
            expect.anything(),
        );
    });
});

describe('scanRepository - Symbolic Link', () => {
    it('跳过指向仓库内部文件的软链接', async () => {
        const target = await createFile('index.ts');

        await fs.symlink(
            target,
            path.join(root, 'alias.ts'),
        );

        expect(await scanPaths()).toEqual([
            'index.ts',
        ]);
    });

    it('跳过指向仓库外部文件的软链接', async () => {
        const outside = path.join(workspace, 'outside.ts');

        await fs.writeFile(outside, 'outside');

        await fs.symlink(
            outside,
            path.join(root, 'escape.ts'),
        );

        await createFile('index.ts');

        expect(await scanPaths()).toEqual([
            'index.ts',
        ]);
    });

    it('跳过指向仓库外部目录的软链接', async () => {
        const outside = path.join(workspace, 'outside');

        await fs.mkdir(outside);
        await fs.writeFile(
            path.join(outside, 'secret.ts'),
            'outside',
        );

        await fs.symlink(
            outside,
            path.join(root, 'escape'),
            'dir',
        );

        await createFile('index.ts');

        expect(await scanPaths()).toEqual([
            'index.ts',
        ]);
    });

    it('跳过失效软链接及循环目录链接', async () => {
        await fs.symlink(
            path.join(workspace, 'missing.ts'),
            path.join(root, 'broken.ts'),
        );

        await fs.symlink(
            root,
            path.join(root, 'loop'),
            'dir',
        );

        await createFile('index.ts');

        expect(await scanPaths()).toEqual([
            'index.ts',
        ]);
    });

    it('允许根目录本身为软链接', async () => {
        const file = await createFile('src/index.ts');

        const alias = path.join(workspace, 'repo-alias');

        await fs.symlink(root, alias, 'dir');

        expect(await scanRepository(alias)).toEqual([
            {
                absolutePath: file,
                relativePath: 'src/index.ts',
            },
        ]);
    });
});

describe('scanRepository - maxFiles', () => {
    it('恰好达到文件预算时扫描成功', async () => {
        await createFile('a.ts');
        await createFile('b.ts');

        const files = await scanRepository(root, {
            maxFiles: 2,
        });

        expect(files).toHaveLength(2);
    });

    it('超过文件预算时抛出异常', async () => {
        await createFile('a.ts');
        await createFile('b.ts');

        await expect(
            scanRepository(root, { maxFiles: 1 }),
        ).rejects.toThrow(/maxFiles/i);
    });

    it('跨目录共享同一个文件预算', async () => {
        await createFile('src/a.ts');
        await createFile('src/b.ts');
        await createFile('tests/a.test.ts');

        await expect(
            scanRepository(root, { maxFiles: 2 }),
        ).rejects.toThrow(/maxFiles/i);
    });

    it('被过滤的文件不占用预算', async () => {
        await createFile('node_modules/a.ts');
        await createFile('image.png');
        await createFile('secrets.json');
        await createFile('index.ts');

        const files = await scanRepository(root, {
            maxFiles: 1,
        });

        expect(files.map(file => file.relativePath))
            .toEqual(['index.ts']);
    });

    it('默认允许恰好 1000 个候选文件', async () => {
        await Promise.all(
            Array.from({ length: 1000 }, (_, index) =>
                fs.writeFile(
                    path.join(root, `${index}.ts`),
                    '',
                ),
            ),
        );

        expect(
            await scanRepository(root),
        ).toHaveLength(1000);
    });

    it('默认拒绝超过 1000 个候选文件', async () => {
        await Promise.all(
            Array.from({ length: 1001 }, (_, index) =>
                fs.writeFile(
                    path.join(root, `${index}.ts`),
                    '',
                ),
            ),
        );

        await expect(
            scanRepository(root),
        ).rejects.toThrow(/maxFiles/i);
    });
});

describe('scanRepository - AbortSignal', () => {
    it('入口已取消时不执行文件系统操作', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel before scan');

        controller.abort(reason);

        await expect(
            scanRepository(root, {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.realpath).not.toHaveBeenCalled();
        expect(fs.stat).not.toHaveBeenCalled();
        expect(fs.readdir).not.toHaveBeenCalled();
    });

    it('入口取消优先于参数校验', async () => {
        const controller = new AbortController();
        const reason = new Error('abort first');

        controller.abort(reason);

        await expect(
            scanRepository(
                '',
                { maxFiles: 0 },
                controller.signal,
            ),
        ).rejects.toBe(reason);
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
            scanRepository(root, {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.stat).not.toHaveBeenCalled();
    });

    it('根目录 stat 后检查取消', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel after stat');

        const stats = await actualFs.stat(root);

        vi.mocked(fs.stat).mockResolvedValueOnce(stats);

        // 在 stat 完成时触发取消
        vi.mocked(fs.stat).mockReset();
        vi.mocked(fs.stat).mockImplementation(
            async () => {
                controller.abort(reason);
                return stats;
            },
        );

        await expect(
            scanRepository(root, {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.readdir).not.toHaveBeenCalled();
    });

    it('readdir 后取消时不解析候选文件', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel after readdir');

        const file = await createFile('index.ts');

        // const entries = await actualFs.readdir(root, {
        //     withFileTypes: true,
        // });

        vi.mocked(fs.readdir).mockImplementationOnce(
            async (...args) => {
                controller.abort(reason);
                return actualFs.readdir(...args);
            },
        );

        await expect(
            scanRepository(root, {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.realpath).not.toHaveBeenCalledWith(file);
    });

    it('候选目录 realpath 后取消，不再递归', async () => {
        const controller = new AbortController();
        const reason = new Error('cancel before recursion');

        await createFile('src/index.ts');

        const src = path.join(root, 'src');

        vi.mocked(fs.realpath)
            .mockResolvedValueOnce(root)
            .mockImplementationOnce(async () => {
                controller.abort(reason);
                return src;
            });

        await expect(
            scanRepository(root, {}, controller.signal),
        ).rejects.toBe(reason);

        expect(fs.readdir).toHaveBeenCalledTimes(1);
    });
});

describe('scanRepository - 异常与路径安全', () => {
    it('候选文件真实路径越界时拒绝扫描', async () => {
        await createFile('index.ts');

        const outside = path.join(workspace, 'outside.ts');

        vi.mocked(fs.realpath)
            .mockResolvedValueOnce(root)
            .mockResolvedValueOnce(outside);

        await expect(
            scanRepository(root),
        ).rejects.toThrow(/outside repository root/i);
    });

    it('候选目录真实路径越界时拒绝递归', async () => {
        await createFile('src/index.ts');

        vi.mocked(fs.realpath)
            .mockResolvedValueOnce(root)
            .mockResolvedValueOnce(
                path.join(workspace, 'outside'),
            );

        await expect(
            scanRepository(root),
        ).rejects.toThrow(/outside repository root/i);

        expect(fs.readdir).toHaveBeenCalledTimes(1);
    });

    it('拒绝仅具有相同路径前缀的外部目录', async () => {
        await createFile('index.ts');

        vi.mocked(fs.realpath)
            .mockResolvedValueOnce(root)
            .mockResolvedValueOnce(`${root}-other/index.ts`);

        await expect(
            scanRepository(root),
        ).rejects.toThrow(/outside repository root/i);
    });

    it('候选文件扫描期间消失时终止扫描', async () => {
        await createFile('index.ts');

        const error = Object.assign(
            new Error('file disappeared'),
            { code: 'ENOENT' },
        );

        vi.mocked(fs.realpath)
            .mockResolvedValueOnce(root)
            .mockRejectedValueOnce(error);

        await expect(
            scanRepository(root),
        ).rejects.toBe(error);
    });

    it('传播目录读取异常，不返回部分结果', async () => {
        await createFile('index.ts');

        const error = Object.assign(
            new Error('permission denied'),
            { code: 'EACCES' },
        );

        vi.mocked(fs.readdir).mockRejectedValueOnce(error);

        await expect(
            scanRepository(root),
        ).rejects.toBe(error);
    });
});
