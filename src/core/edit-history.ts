import { constants, open } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { assertSafeDirectory } from '../utils/path-utils.js';

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const mode = z.number().int().min(0).max(0o777);
const edit = z.object({
    taskId: z.string().min(1),
    filePath: z.string().min(1),
    snapshotId: hash,
    beforeHash: hash,
    afterHash: hash,
    beforeMode: mode,
    afterMode: mode,
});
const record = edit.extend({ id: z.number().int().positive(), timestamp: z.number().int() });
export type EditRecord = z.infer<typeof record>;

export class EditHistory {
    constructor(private readonly path: string) {}

    private async connect() {
        await assertSafeDirectory(dirname(this.path));
        const handle = await open(this.path, constants.O_CREAT | constants.O_RDWR |
            constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
        try {
            const stat = await handle.stat();
            if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe history database');
        } finally {
            await handle.close();
        }
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(this.path);
        try {
            db.exec(`
                CREATE TABLE IF NOT EXISTS edits (
                    id INTEGER PRIMARY KEY,
                    timestamp INTEGER NOT NULL,
                    taskId TEXT NOT NULL,
                    filePath TEXT NOT NULL,
                    snapshotId TEXT NOT NULL,
                    beforeHash TEXT NOT NULL,
                    afterHash TEXT NOT NULL,
                    beforeMode INTEGER NOT NULL,
                    afterMode INTEGER NOT NULL
                ) STRICT;
                CREATE INDEX IF NOT EXISTS edits_by_path ON edits(filePath, id);
            `);
            return db;
        } catch (error) {
            db.close();
            throw error;
        }
    }

    /** 先取得写锁。替换失败时关闭连接会回滚未提交的记录。 */
    async apply(input: z.infer<typeof edit>, replace: () => Promise<void>): Promise<boolean> {
        const row = edit.parse(input);
        const db = await this.connect();
        try {
            db.exec('BEGIN IMMEDIATE');
            db.prepare(`INSERT INTO edits
                (timestamp, taskId, filePath, snapshotId, beforeHash, afterHash, beforeMode, afterMode)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(Date.now(), row.taskId, row.filePath,
                    row.snapshotId, row.beforeHash, row.afterHash, row.beforeMode, row.afterMode);
            await replace();
            // rename 已成功，不能把数据库提交失败当成文件未写入并让模型重试。
            try {
                db.exec('COMMIT');
                return true;
            } catch {
                return false;
            }
        } finally {
            db.close();
        }
    }

    /** 同一毫秒内的多次编辑仍按数据库序号排列。 */
    async list(filePath?: string): Promise<EditRecord[]> {
        const db = await this.connect();
        try {
            const rows = filePath === undefined
                ? db.prepare('SELECT * FROM edits ORDER BY id').all()
                : db.prepare('SELECT * FROM edits WHERE filePath = ? ORDER BY id').all(filePath);
            return rows.map(row => record.parse(row));
        } finally {
            db.close();
        }
    }
}
