import type { EvaluationReport } from './types.js';

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function saveEvaluationReport(
    filePath: string,
    report: EvaluationReport,
): Promise<void> {
    const fileContent = JSON.stringify(report, null, 2);
    const actualPath = path.resolve(filePath);
    const parentDir = path.dirname(actualPath);
    await mkdir(parentDir, { recursive: true });

    await writeFile(actualPath, fileContent, {
        flag: 'wx',
        encoding: 'utf-8'
    })
}