import ts from 'typescript';
import path from 'node:path';

import type {
    CodeParser,
    CodeSpan,
} from './types.js';

export class TypeScriptParser implements CodeParser {
    async parse(
        content: string,
        filePath: string,
    ): Promise<CodeSpan[]> {
        // TODO 1: 根据扩展名确定 ScriptKind
        const scriptKind = this.getScriptKind(filePath);
        if (scriptKind === undefined) {
            return [];
        }
        // TODO 2: 解析源码
        const sourceFile = ts.createSourceFile(
            filePath,
            content,
            ts.ScriptTarget.Latest,
            false,
            scriptKind,
        );

        // TODO 3: 提取顶层语句的源码区间
        return sourceFile.statements.map((statement) => ({
            start: statement.getFullStart(),
            end: statement.getEnd(),
        }));
    }

    private getScriptKind(filePath: string): ts.ScriptKind | undefined {
        const ext = path.extname(filePath).toLowerCase();

        switch (ext) {
            case '.tsx':
                return ts.ScriptKind.TSX;
            case '.ts':
            case '.mts':
            case '.cts':
                return ts.ScriptKind.TS;
            case '.jsx':
                return ts.ScriptKind.JSX;
            case '.js':
            case '.mjs':
            case '.cjs':
                return ts.ScriptKind.JS;
            default:
                return undefined;
        }
    }
}