import { describe, expect, it, vi } from 'vitest';
import { evaluateToolPolicy } from '../../src/core/tool-policy.js';
import { createBuiltinRegistry } from '../../src/tools/builtins.js';
import { readFileTool } from '../../src/tools/read-file.js';
import { createLoadSkillTool } from '../../src/tools/load-skill.js';
import { SkillRegistry } from '../../skills/loader.js';

describe('evaluateToolPolicy', () => {
    const permissions = ['allow', 'ask', 'deny', undefined] as const;
    // Expected results follow the four permission columns above.
    const cases = [
        { denied: false, forced: false, supported: false, expected: ['allow', 'deny', 'deny', 'deny'] },
        { denied: false, forced: false, supported: true,  expected: ['allow', 'ask',  'deny', 'ask'] },
        { denied: false, forced: true,  supported: false, expected: ['deny',  'deny', 'deny', 'deny'] },
        { denied: false, forced: true,  supported: true,  expected: ['ask',   'ask',  'deny', 'ask'] },
        { denied: true,  forced: false, supported: false, expected: ['deny',  'deny', 'deny', 'deny'] },
        { denied: true,  forced: false, supported: true,  expected: ['deny',  'deny', 'deny', 'deny'] },
        { denied: true,  forced: true,  supported: false, expected: ['deny',  'deny', 'deny', 'deny'] },
        { denied: true,  forced: true,  supported: true,  expected: ['deny',  'deny', 'deny', 'deny'] },
    ] as const;

    describe.each(cases)('denied=$denied forced=$forced supported=$supported', row => {
        permissions.forEach((permission, index) => {
            it(`evaluates ${permission ?? 'undeclared'} without executing the tool`, () => {
                const tool = Object.freeze({ ...readFileTool, permission, execute: vi.fn() });
                const names = (include: boolean) => new Set(include ? [tool.name] : ['other_tool']);
                const context = {
                    deniedTools: names(row.denied),
                    approvalRequiredTools: names(row.forced),
                    approvableTools: names(row.supported),
                };
                const before = structuredClone(context);
                const decision = evaluateToolPolicy(tool, context);
                expect(decision.kind).toBe(row.expected[index]);
                if (decision.kind !== 'allow') expect(decision.reason).toMatch(/\S/);
                expect(context).toEqual(before);
                expect(tool.execute).not.toHaveBeenCalled();
            });
        });
    });

    it('keeps CLI permission metadata out of model schemas', () => {
        const { registry } = createBuiltinRegistry(process.cwd());
        registry.register(createLoadSkillTool(new SkillRegistry()));
        for (const name of ['get_current_time', 'list_directory', 'read_file', 'search_code',
            'search_tools', 'load_skill', 'create_file']) {
            const tool = registry.get(name);
            expect(tool?.permission, name).toBe(name === 'create_file' ? 'ask' : 'allow');
            expect(JSON.stringify(tool?.schema)).not.toContain('"permission":');
        }
    });
});
