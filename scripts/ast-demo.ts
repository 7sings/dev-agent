
import ts from 'typescript';

const content = `
import fs from 'node:fs';

// 计算两个数字之和
export function add(a: number, b: number) {
    return a + b;
}

export class Calculator {
    multiply(a: number, b: number) {
        return a * b;
    }
}

const square = (x: number) => x * x;
`;

const sourceFile = ts.createSourceFile(
    'example.ts',
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
);

for (const node of sourceFile.statements) {
    console.log({
        kind: ts.SyntaxKind[node.kind],
        start: node.getStart(sourceFile),
        fullStart: node.getFullStart(),
        end: node.getEnd(),
        text: node.getText(sourceFile),
        fullText: node.getFullText(sourceFile),
    });
}
