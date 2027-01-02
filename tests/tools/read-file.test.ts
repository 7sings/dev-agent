import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
} from 'vitest';

import { z } from 'zod';

import path from 'node:path';
import { writeFile, symlink } from 'node:fs/promises';

import { readFileTool } from '../../src/tools/read-file.js';
import { createWorkspace } from '../helpers/workspace.js';

describe('readFileTool', () => {
    let workspace: Awaited<ReturnType<typeof createWorkspace>>;

    beforeEach(async () => {
        workspace = await createWorkspace();
    });

    afterEach(async () => {
        await workspace?.cleanup();
    });

    it('should read a TypeScript file', async () => {
        const result = await readFileTool.execute({
            path: 'src/core/agent.ts',
        });

        expect(result).toEqual({
            path: path.join('src', 'core', 'agent.ts'),
            content: 'export const agent = "test";',
            startLine: 1,
            endLine: 1,
            totalLines: 1,
            hasMore: false,
        });
    });

    it('should read an empty file', async () => {
        await writeFile(
            path.join(workspace.root, 'src/empty.ts'),
            ''
        );

        const result = await readFileTool.execute({
            path: 'src/empty.ts',
        });

        expect(result).toMatchObject({
            content: '',
        });
    });

    it('should preserve UTF-8 content', async () => {
        const content = '你好，Agent 🚀';

        await writeFile(
            path.join(workspace.root, 'src/example.md'),
            content,
            'utf-8'
        );

        const result = await readFileTool.execute({
            path: 'src/example.md',
        });

        expect(result).toMatchObject({
            content,
        });
    });

    it.each([
        null,
        undefined,
        123,
        'src/types.ts',
        {},
        { path: 123 },
        { path: null },
        { path: '' },
        { path: '   ' },
        { path: '\t\n' },
        { path: 'src', extra: true },
    ])('should reject invalid arguments: %j', async (args) => {
        await expect(
            readFileTool.execute(args)
        ).rejects.toThrow(z.ZodError);
    });

    it('should reject a directory', async () => {
        await expect(
            readFileTool.execute({
                path: 'src/core',
            })
        ).rejects.toThrow();
    });

    it('should reject files outside src', async () => {
        await expect(
            readFileTool.execute({
                path: '.env',
            })
        ).rejects.toThrow(
            'Target path is outside the allowed root'
        );
    });

    it.each([
        'credentials.json',
        'secrets.json',
        'service-account.json',
        '.env',
        '.env.local',
    ])('should reject sensitive files: %s', async (name) => {
        await writeFile(
            path.join(workspace.root, 'src', name),
            'fake-secret'
        );

        await expect(
            readFileTool.execute({
                path: `src/${name}`,
            })
        ).rejects.toThrow();
    });

    it('should reject unsupported file extensions', async () => {
        await writeFile(
            path.join(workspace.root, 'src/image.png'),
            Buffer.from([0, 1, 2, 3])
        );

        await expect(
            readFileTool.execute({
                path: 'src/image.png',
            })
        ).rejects.toThrow('Unsupported file type');
    });

    it('should allow a file of exactly 2 MiB', async () => {
        const content = 'a'.repeat(2 * 1024 * 1024);

        await writeFile(
            path.join(workspace.root, 'src/limit.ts'),
            content
        );

        const result = await readFileTool.execute({
            path: 'src/limit.ts',
        });

        expect(result).toMatchObject({
            content,
        });
    });

    it('should reject a file larger than 2 MiB', async () => {
        await writeFile(
            path.join(workspace.root, 'src/large.ts'),
            'a'.repeat(2 * 1024 * 1024 + 1)
        );

        await expect(
            readFileTool.execute({
                path: 'src/large.ts',
            })
        ).rejects.toThrow(/2MB/);
    });

    it('should reject symbolic links outside src', async () => {
        await symlink(
            path.join(workspace.root, '.env'),
            path.join(workspace.root, 'src/link.ts')
        );

        await expect(
            readFileTool.execute({
                path: 'src/link.ts',
            })
        ).rejects.toThrow(
            'Target path is outside the allowed root'
        );
    });

    it('should reject a symlink pointing to a sensitive file', async () => {
        const target = path.join(
            workspace.root,
            'src/secrets.json'
        );

        await writeFile(target, '{"key":"fake-secret"}');

        await symlink(
            target,
            path.join(workspace.root, 'src/config.json')
        );

        await expect(
            readFileTool.execute({
                path: 'src/config.json',
            })
        ).rejects.toThrow(
            'Access to sensitive files is not allowed'
        );
    });

    it('should reject a nonexistent file', async () => {
        await expect(
            readFileTool.execute({
                path: 'src/missing.ts',
            })
        ).rejects.toThrow();
    });

    it('按指定行范围返回原始文本', async () => {
        await writeFile(
            path.join(workspace.root, 'src/range.ts'),
            'a\r\nb\r\nc\r\nd',
        );

        const result = await readFileTool.execute({
            path: 'src/range.ts',
            startLine: 2,
            limit: 2,
        });

        expect(result).toEqual({
            path: path.join('src', 'range.ts'),
            content: 'b\r\nc\r\n',
            startLine: 2,
            endLine: 3,
            totalLines: 4,
            hasMore: true,
        });
    });

    it('默认最多读取前 200 行', async () => {
        const lines = Array.from(
            { length: 201 },
            (_, i) => `line ${i + 1}`,
        );

        await writeFile(
            path.join(workspace.root, 'src/long.ts'),
            lines.join('\n'),
        );

        const result = await readFileTool.execute({
            path: 'src/long.ts',
        });

        expect(result).toMatchObject({
            content: lines.slice(0, 200).join('\n') + '\n',
            startLine: 1,
            endLine: 200,
            totalLines: 201,
            hasMore: true,
        });
    });

    it.each([
        { startLine: 0 },
        { startLine: 1.5 },
        { limit: 0 },
        { limit: 501 },
    ])('拒绝非法行范围 %j', async (args) => {
        await expect(readFileTool.execute({
            path: 'src/core/agent.ts',
            ...args,
        })).rejects.toThrow(z.ZodError);
    });

    it('起始行超出文件范围时抛出异常', async () => {
        await expect(readFileTool.execute({
            path: 'src/core/agent.ts',
            startLine: 10000,
        })).rejects.toThrow();
    });
});