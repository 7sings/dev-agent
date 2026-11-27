import {
    mkdtemp,
    mkdir,
    writeFile,
    rm,
    realpath,
} from 'node:fs/promises';

import { tmpdir } from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';

export async function createWorkspace() {
    const directory = await mkdtemp(
        path.join(tmpdir(), 'dev-agent-test-')
    );

    const root = await realpath(directory);

    try {
        await mkdir(path.join(root, 'src/core'), {
            recursive: true,
        });

        await writeFile(
            path.join(root, 'src/core/agent.ts'),
            'export const agent = "test";',
            'utf-8'
        );

        await writeFile(
            path.join(root, 'src/types.ts'),
            'export type Message = string;',
            'utf-8'
        );

        // 模拟项目根目录中的敏感文件
        // 使用虚构内容，不涉及真实密钥
        await writeFile(
            path.join(root, '.env'),
            'API_KEY=fake-test-key',
            'utf-8'
        );

        // 模拟与 src 同名前缀的外部目录
        await mkdir(path.join(root, 'src-backup'));

        await writeFile(
            path.join(root, 'src-backup/config.ts'),
            'export const config = {};',
            'utf-8'
        );

        // 只 Mock 项目根目录，不 Mock 文件系统
        const cwdSpy = vi.spyOn(process, 'cwd')
            .mockReturnValue(root);

        return {
            root,

            async cleanup() {
                cwdSpy.mockRestore();

                await rm(root, {
                    recursive: true,
                    force: true,
                });
            },
        };

    } catch (error) {
        await rm(root, {
            recursive: true,
            force: true,
        });

        throw error;
    }
}