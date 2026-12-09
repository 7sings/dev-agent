
import { z } from 'zod';

const FindingSchema = z.object({
    file: z.string().min(1),
    line: z.number().int().positive(),
    severity: z.enum(['info', 'warning', 'error']),
    description: z.string().min(1),
});

export const SubagentReportSchema = z.object({
    summary: z.string().min(1),
    findings: z.array(FindingSchema),
    needsFollowUp: z.boolean(),
});

type SubagentReport = z.infer<
    typeof SubagentReportSchema
>;

export function buildReport(
    file: string,
    source: string
): SubagentReport {
    // TODO 1:
    // 按行扫描 source，找到包含 TODO 的行
    //
    // 每个 TODO 行生成一个 Finding：
    // - file: 文件名
    // - line: 真实行号，从 1 开始
    // - severity: 'info'
    // - description: 对应行 trim() 后的内容
    //
    const lines = source.split(/\r?\n/).map((item, index) => ({ text: item, lineNo: index + 1 }))
    const findings = lines.filter((line) => line.text.includes('TODO')).map(item => ({
        file,
        line: item.lineNo,
        severity: 'info',
        description: item.text.trim()
    }))
    // TODO 2:
    // summary 描述找到多少个 TODO 行
    //

    const count = findings.length;

    const summary = `Found ${count} TODO ${count === 1 ? 'line' : 'lines'}.`;
    // TODO 3:
    // needsFollowUp = findings.length > 0
    //
    const needsFollowUp = findings.length > 0
    // TODO 4:
    // 使用 SubagentReportSchema.parse()
    // 校验最终输出
    return SubagentReportSchema.parse({
        summary,
        findings,
        needsFollowUp
    })
}

// const report = buildReport(
//     'src/index.ts',
//     `const a = 1;
// // TODO: validate
// const b = 2;
// // TODO: add tests`
// );

// console.log(report);

// console.log(buildReport('src/index.ts', ''))

// console.log(buildReport('src/index.ts', '// TODO'))

// try {
//     SubagentReportSchema.parse({
//         summary: 'Invalid report',
//         findings: [{
//             file: 'src/index.ts',
//             line: 0,
//             severity: 'info',
//             description: 'TODO',
//         }],
//         needsFollowUp: true,
//     });

//     throw new Error('Expected Zod validation to fail');
// } catch (error) {
//     if (!(error instanceof z.ZodError)) {
//         throw error;
//     }

//     console.log('✅ Invalid line number rejected');
// }