import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveSafeCreatePath } from '../../src/utils/safe-create-path.js';

describe('resolveSafeCreatePath', () => {
    let root: string;

    afterEach(async () => {
        if (root) await rm(root, { recursive: true, force: true });
        root = '';
    });

    async function createRoot() {
        root = await mkdtemp(path.join(tmpdir(), 'safe-create-path-'));
        const artifacts = path.join(root, 'artifacts');
        await mkdir(artifacts);
        return artifacts;
    }

    it.each(['测评报告.md', '报告-v2_最终.md', '测'.repeat(85), 'report.md', 'notes.txt', 'index.ts', 'config.json', 'README', 'my-file_v2.test.ts'])(
        'allows a safe filename: %s',
        async fileName => {
            const artifacts = await createRoot();
            await expect(resolveSafeCreatePath(artifacts, fileName))
                .resolves.toBe(path.join(await realpath(artifacts), fileName));
        },
    );

    it.each([
        '', '.', '..', '../report.md', 'subdir/report.md',
        '/tmp/report.md', 'artifacts/report.md', '.env',
        ' report.md', 'report.md ', 'report?.md', 'report\\0.md',
        'a'.repeat(256), '测'.repeat(86), '报告\u202e.md', '测评/../报告.md',
        '报告.key', '报告\\a.md', '.报告.md', '测评 报告.md',
    ])('rejects an unsafe filename: %j', async fileName => {
        const artifacts = await createRoot();
        await expect(resolveSafeCreatePath(artifacts, fileName)).rejects.toThrow();
    });

    it('requires an existing absolute artifact root', async () => {
        await expect(resolveSafeCreatePath('relative/artifacts', 'report.md')).rejects.toThrow(/absolute/);
        await expect(resolveSafeCreatePath(path.join(tmpdir(), 'missing-artifacts-dir'), 'report.md'))
            .rejects.toThrow(/does not exist/);
    });

    it('rejects a symbolic-link artifact root', async () => {
        const base = await createRoot();
        const linkPath = path.join(root, 'artifacts-link');
        await symlink(base, linkPath);
        await expect(resolveSafeCreatePath(linkPath, 'report.md')).rejects.toThrow(/symbolic link/);
    });

    it('rejects a non-directory artifact root', async () => {
        const artifacts = await createRoot();
        const filePath = path.join(root, 'not-a-directory');
        await import('node:fs/promises').then(({ writeFile }) => writeFile(filePath, 'x'));
        await expect(resolveSafeCreatePath(filePath, 'report.md')).rejects.toThrow(/directory/);
    });
});
