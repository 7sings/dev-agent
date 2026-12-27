import { createHash } from 'node:crypto';
import path, { dirname, isAbsolute } from 'node:path';
import { atomicCreateFile } from '../utils/atomic-create-file';
import { assertSafeDirectory, isPathInside } from '../utils/path-utils';
import { mkdir, lstat, realpath, readFile } from 'node:fs/promises';

export interface SnapshotStore {
    save(content: Buffer): Promise<string>;
    load(snapshotId: string): Promise<Buffer>;
    has(snapshotId: string): Promise<boolean>;
}

const SNAPSHOT_ID_RE = /^[a-f0-9]{64}$/;

export class FileSnapshotStore implements SnapshotStore {
    private constructor(
        private readonly root: string,
    ) { }
    /**
     *  1. 拒绝空路径、NUL 字符和相对路径。
        2. 自动创建不存在的存储目录。
        3. 拒绝根目录本身是符号链接。
        4. 拒绝普通文件作为根目录。
        5. 使用 realpath 规范化。
        6. 使用规范化后的路径构造实例。
     * @param root 
     */
    static async create(root: string): Promise<FileSnapshotStore> {
        if (!root || root.includes('\0') || !isAbsolute(root)) {
            throw new Error(`root: ${root} is invalid!`);
        }
        const normalizedRoot = path.resolve(root);
        await mkdir(normalizedRoot, {
            recursive: true,
            mode: 0o700,
        });
        await assertSafeDirectory(normalizedRoot);


        const actualPath = await realpath(normalizedRoot);
        return new FileSnapshotStore(actualPath);
    }

    private calculateHash(content: Buffer): string {
        return createHash('sha256')
            .update(content)
            .digest('hex');

    }

    private resolveSnapshotPath(snapshotId: string): string {
        if (!SNAPSHOT_ID_RE.test(snapshotId)) {
            throw new Error(`snapshotId: ${snapshotId} is invalid!`)
        }
        if (!isAbsolute(this.root)) {
            throw new Error(`root: ${this.root} is not absolute path!`);
        }

        const filePath = path.join(
            this.root,
            snapshotId.slice(0, 2),
            snapshotId.slice(2),
        );
        if (!isPathInside(this.root, filePath)) {
            throw new Error(`file path: ${filePath} is invalid!`);
        }
        return filePath;
    }

    private async assertSnapshotFile(
        filePath: string,
    ): Promise<void> {
        await assertSafeDirectory(dirname(filePath));

        const info = await lstat(filePath);

        if (!info.isFile()) {
            throw new Error('Expected a regular snapshot file.');
        }
    }

    async save(content: Buffer): Promise<string> {
        const copyBytes = Buffer.from(content);
        const snapshotId = this.calculateHash(copyBytes);
        const targetPath = this.resolveSnapshotPath(snapshotId);
        const chunkDir = path.resolve(dirname(targetPath));

        await assertSafeDirectory(this.root);

        try {
            await mkdir(chunkDir, { mode: 0o700 });
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
                throw error;
            }
        }

        await assertSafeDirectory(chunkDir);

        try {
            await atomicCreateFile(targetPath, copyBytes, undefined, 0o600);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
                throw error;
            }

            await this.load(snapshotId);
        }

        return snapshotId;
    }

    /**
     * @description // 1. 解析快照路径
    // 2. 复核根目录
    // 3. 复核分片目录
    // 4. 使用 lstat 检查目标为普通文件，拒绝软链接
    // 5. 读取文件内容
    // 6. 重新计算 SHA-256，与 snapshotId 比较
    // 7. 不一致则抛出完整性异常
    // 8. 返回 Buffer
     * @param snapshotId 
     * @returns 
     */
    async load(snapshotId: string): Promise<Buffer> {
        const targetPath = this.resolveSnapshotPath(snapshotId);
        await assertSafeDirectory(path.resolve(this.root));
        await this.assertSnapshotFile(targetPath);
        const buffer = await readFile(targetPath);
        const hash = this.calculateHash(buffer);
        if (snapshotId !== hash) {
            throw new Error(`Snapshot integrity check failed.`);
        }
        return buffer;

    }

    async has(snapshotId: string): Promise<boolean> {
        const targetPath = this.resolveSnapshotPath(snapshotId);

        // 根目录异常必须向上传播
        await assertSafeDirectory(this.root);
        try {
            await this.assertSnapshotFile(targetPath);
            return true;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                return false;
            }

            throw error;
        }
    }
}