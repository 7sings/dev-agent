
import { describe, it, expect } from 'vitest';

import {
    shouldIgnoreDirectory,
    isSensitiveFile,
    isSupportedFile,
} from '../../src/rag/file-filter.js';

describe('shouldIgnoreDirectory', () => {
    it.each([
        'node_modules',
        'Node_modules',
        '.git',
        'dist',
        'build',
        'coverage',
        '.next',
        '.cache',
    ])('忽略默认黑名单目录：%s', name => {
        expect(shouldIgnoreDirectory(name)).toBe(true);
    });

    it.each([
        '.vscode',
        '.github',
        '.idea',
        '.hidden',
        '.dev-agent',
    ])('忽略隐藏目录：%s', name => {
        expect(shouldIgnoreDirectory(name)).toBe(true);
    });

    it.each([
        'src',
        'tests',
        'docs',
        'scripts',
        'distribution',
        'my-node_modules',
        'node_modules ',
        ' .github',
        'DIST',
    ])('保留正常目录及非精确匹配目录：%s', name => {
        expect(shouldIgnoreDirectory(name)).toBe(false);
    });
});

describe('isSensitiveFile', () => {
    it.each([
        '.env',
        '.env.local',
        '.env.production',
        '.env.production.json',
        '.env.example',
        '.ENV',
        '.ENV.LOCAL',
        'config/.env',
        'credentials.json',
        'config/credentials.json',
        'config/SECRETS.JSON',
        'service-account.json',
    ])('识别敏感文件：%s', filePath => {
        expect(isSensitiveFile(filePath)).toBe(true);
    });

    it.each([
        'environment.ts',
        '.environment.ts',
        '.envconfig.json',
        'my-secrets.json',
        'credentials.ts',
        'service-account.example.json',
        'credentials.json ',
        'config/index.ts',
    ])('不误判非敏感文件：%s', filePath => {
        expect(isSensitiveFile(filePath)).toBe(false);
    });
});

describe('isSupportedFile', () => {
    it.each([
        'index.ts',
        'App.tsx',
        'main.js',
        'App.jsx',
        'config.mjs',
        'config.cjs',
        'package.json',
        'README.md',
        'src/App.TSX',
        'src/index.TS',
        'docs/README.MD',
        'src/types.d.ts',
    ])('允许支持的文件类型：%s', filePath => {
        expect(isSupportedFile(filePath)).toBe(true);
    });

    it.each([
        'image.png',
        'video.mp4',
        'archive.zip',
        'binary.exe',
        'main.js.map',
        'style.css',
        'index.html',
        'Dockerfile',
        'LICENSE',
        'index.ts ',
        'config.json.bak',
        'file.',
    ])('拒绝不支持的文件类型：%s', filePath => {
        expect(isSupportedFile(filePath)).toBe(false);
    });

    it.each([
        'credentials.json',
        'config/credentials.json',
        'SECRETS.JSON',
        'service-account.json',
        '.env',
        '.env.local.json',
        '.hidden.ts',
        'src/.hidden.ts',
        '.eslintrc.js',
        '.config.json',
    ])('拒绝敏感文件或隐藏文件：%s', filePath => {
        expect(isSupportedFile(filePath)).toBe(false);
    });

    describe('职责边界', () => {
        it('仅判断文件名，不判断父目录是否合法', () => {
            expect(
                isSupportedFile('.git/config.json'),
            ).toBe(true);
        });

        it('仅判断文件名，不检查文件是否存在', () => {
            expect(
                isSupportedFile('not-exist.ts'),
            ).toBe(true);
        });

        it('不负责路径安全校验', () => {
            expect(
                isSupportedFile('../outside.ts'),
            ).toBe(true);
        });
    });
});
