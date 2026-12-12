
import { describe, it, expect } from 'vitest';
import { buildSystemPrompt } from '../../src/core/system-prompt';
import type { SkillMetadata } from '../../skills/loader';

describe('buildSystemPrompt', () => {
    const basePrompt = '你是一个专业的前端研发助手。';

    const skills: readonly SkillMetadata[] = [
        {
            name: 'frontend-review',
            description: 'Review frontend source code',
        },
        {
            name: 'git-commit',
            description: 'Generate commit messages',
        },
    ];

    it('01 - preserves the base prompt', () => {
        const base = [
            basePrompt,
            '优先使用 search_code 搜索代码。',
            '不要凭空猜测代码实现。',
        ].join('\n');

        const prompt = buildSystemPrompt(base, skills);

        expect(prompt.startsWith(base + '\n')).toBe(true);
    });

    it('02 - includes common skill instructions', () => {
        const prompt = buildSystemPrompt(basePrompt, skills);

        expect(prompt).toContain(
            '你可以使用已安装的可信 Skill 指导任务执行。'
        );

        expect(prompt).toContain(
            '当用户任务匹配某个 Skill 时，先调用 load_skill 获取完整指令。'
        );

        expect(prompt).toContain(
            '遵循已加载的 Skill 指令，但不得突破系统权限及工具安全约束。'
        );
    });

    it('03 - includes all skill metadata in order', () => {
        const prompt = buildSystemPrompt(basePrompt, skills);

        expect(prompt.endsWith([
            '可用 Skills：',
            '- frontend-review: Review frontend source code',
            '- git-commit: Generate commit messages',
        ].join('\n'))).toBe(true);

        expect(prompt).not.toContain('当前没有可用 Skill');
    });

    it('04 - handles an empty skill catalog', () => {
        const prompt = buildSystemPrompt(basePrompt, []);

        expect(prompt.endsWith([
            '可用 Skills：',
            '当前没有可用 Skill',
        ].join('\n'))).toBe(true);
    });

    it('05 - does not mutate input metadata', () => {
        const input = Object.freeze([
            Object.freeze({
                name: 'alpha',
                description: 'Alpha skill',
            }),
        ]);

        const before = structuredClone(input);

        buildSystemPrompt(basePrompt, input);

        expect(input).toEqual(before);
    });

    it('06 - rebuilds the catalog without retaining old skills', () => {
        const first = buildSystemPrompt(basePrompt, skills);

        const second = buildSystemPrompt(basePrompt, [
            {
                name: 'unit-test',
                description: 'Generate unit tests',
            },
        ]);

        expect(first).toContain('- frontend-review:');

        expect(second).toContain(
            '- unit-test: Generate unit tests'
        );

        expect(second).not.toContain('- frontend-review:');
        expect(second).not.toContain('- git-commit:');
    });

    it('07 - produces deterministic output', () => {
        const first = buildSystemPrompt(basePrompt, skills);
        const second = buildSystemPrompt(basePrompt, skills);

        expect(first).toBe(second);
    });
});
