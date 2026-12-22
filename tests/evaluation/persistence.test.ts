import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
} from 'vitest';

import {
    mkdtemp,
    readFile,
    writeFile,
    rm,
} from 'node:fs/promises';

import { tmpdir } from 'node:os';
import path from 'node:path';

import {
    saveEvaluationReport,
} from '../../src/evaluation/persistence.js';

import {
    createEvaluationReport,
} from '../../src/evaluation/report.js';

import type {
    EvaluationMetadata,
} from '../../src/evaluation/types.js';

function createReport() {
    const metadata: EvaluationMetadata = {
        schemaVersion: 1,
        createdAt: '2026-12-22T08:00:00.000Z',
        modelId: 'test-model',
        runtime: 'graph',
        ruleVersion: 'v1',
        codeVersion: 'test-commit',
        evaluationOptions: {
            maxIterations: 18,
            llmTimeoutMs: 180_000,
            llmMaxRetries: 2,
            toolTimeoutMs: 10_000,
            initialActiveTools: ['read_file'],
            reserveFinalIteration: false,
            streamingEnabled: false,
            context: {
                contextWindow: 327680,
                reservedOutputTokens: 40960,
                safetyMargin: 20480,
                maxToolOutputLength: 8192,
                maxToolContentLength: 4096,
            },
        },
    };

    return createEvaluationReport(metadata, []);
}

describe('saveEvaluationReport', () => {
    let tempDir: string;

    beforeEach(async () => {
        tempDir = await mkdtemp(
            path.join(tmpdir(), 'evaluation-report-'),
        );
    });

    afterEach(async () => {
        await rm(tempDir, {
            recursive: true,
            force: true,
        });
    });

    it('保存完整且格式化的 JSON 报告', async () => {
        const report = createReport();
        const filePath = path.join(tempDir, 'report.json');

        await saveEvaluationReport(filePath, report);

        const raw = await readFile(filePath, 'utf-8');

        expect(JSON.parse(raw)).toEqual(report);
        expect(raw).toBe(JSON.stringify(report, null, 2));
    });

    it('自动创建多级父目录', async () => {
        const filePath = path.join(
            tempDir,
            'evaluation',
            'day22',
            'report.json',
        );

        const report = createReport();

        await saveEvaluationReport(filePath, report);

        const raw = await readFile(filePath, 'utf-8');

        expect(JSON.parse(raw)).toEqual(report);
    });

    it('目标文件存在时拒绝覆盖并保留原内容', async () => {
        const filePath = path.join(tempDir, 'report.json');

        await writeFile(filePath, 'original content');

        await expect(
            saveEvaluationReport(filePath, createReport()),
        ).rejects.toMatchObject({
            code: 'EEXIST',
        });

        expect(
            await readFile(filePath, 'utf-8'),
        ).toBe('original content');
    });

    it('并发保存到同一路径时只有一个成功', async () => {
        const filePath = path.join(tempDir, 'report.json');

        const first = createReport();
        const second = createReport();

        second.metadata.runtime = 'legacy';

        const results = await Promise.allSettled([
            saveEvaluationReport(filePath, first),
            saveEvaluationReport(filePath, second),
        ]);

        expect(
            results.filter(item => item.status === 'fulfilled'),
        ).toHaveLength(1);

        expect(
            results.filter(item => item.status === 'rejected'),
        ).toHaveLength(1);

        const saved = JSON.parse(
            await readFile(filePath, 'utf-8'),
        );

        expect([first, second]).toContainEqual(saved);
    });

    it('父目录创建失败时传播文件系统异常', async () => {
        const parent = path.join(tempDir, 'not-a-directory');

        await writeFile(parent, 'content');

        await expect(
            saveEvaluationReport(
                path.join(parent, 'report.json'),
                createReport(),
            ),
        ).rejects.toThrow();
    });
});