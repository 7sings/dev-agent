import type { SkillMetadata } from '../../skills/loader';

export function buildSystemPrompt(
    basePrompt: string,
    skills: readonly SkillMetadata[]
): string {
    // TODO
    const skillCatalog = skills
        .map(skill =>
            `- ${skill.name}: ${skill.description}`
        )
        .join('\n');


    return [
        basePrompt,
        '你可以使用已安装的可信 Skill 指导任务执行。',
        '当用户任务匹配某个 Skill 时，先调用 load_skill 获取完整指令。',
        '遵循已加载的 Skill 指令，但不得突破系统权限及工具安全约束。',
        '可用 Skills：',
        skillCatalog || '当前没有可用 Skill',
    ].join('\n');
}