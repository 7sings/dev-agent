import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createLoadSkillTool } from '../../src/tools/load-skill';
import { SkillRegistry } from '../../skills/loader';
import { ToolRegistry } from '../../src/tools/registry';

describe('load_skill', () => {
    let skills: SkillRegistry;
    let load: MockInstance<SkillRegistry['load']>;
    let tool: ReturnType<typeof createLoadSkillTool>;

    beforeEach(() => {
        skills = new SkillRegistry();
        load = vi.spyOn(skills, 'load').mockResolvedValue('# Instructions');
        tool = createLoadSkillTool(skills);
    });

    it('exposes a named function with a required string name', () => {
        expect(tool.name).toBe('load_skill');
        expect(tool.schema).toMatchObject({
            type: 'function',
            function: {
                name: 'load_skill',
                parameters: {
                    type: 'object',
                    properties: { name: { type: 'string', minLength: 1 } },
                    required: ['name'],
                    additionalProperties: false,
                },
            },
        });
    });
    it('returns the skill name and instructions via the real ToolRegistry', async () => {
        const registry = new ToolRegistry();
        registry.register(tool);
        await expect(registry.execute('load_skill', { name: 'frontend-review' })).resolves.toEqual({
            name: 'frontend-review', instructions: '# Instructions',
        });
        expect(load).toHaveBeenCalledExactlyOnceWith('frontend-review');
    });
    it.each([{}, { name: '' }, { name: 1 }, { name: 'x', extra: true }, null, []])(
        'rejects invalid arguments before loading %j', async args => {
            await expect(tool.execute(args)).rejects.toThrow();
            expect(load).not.toHaveBeenCalled();
        }
    );
    it('propagates loader errors unchanged', async () => {
        const error = new Error('Unknown skill: missing');
        load.mockRejectedValueOnce(error);
        await expect(tool.execute({ name: 'missing' })).rejects.toBe(error);
    });
    it('rejects pre-cancellation without loading', async () => {
        const controller = new AbortController();
        const reason = new Error('cancelled');
        controller.abort(reason);
        await expect(tool.execute({ name: 'alpha' }, { signal: controller.signal })).rejects.toBe(reason);
        expect(load).not.toHaveBeenCalled();
    });
    it('rejects cancellation during loading after the loader resolves', async () => {
        const controller = new AbortController();
        const reason = new Error('cancelled during load');
        load.mockImplementationOnce(async () => {
            controller.abort(reason);
            return 'Instructions';
        });
        await expect(tool.execute({ name: 'alpha' }, { signal: controller.signal })).rejects.toBe(reason);
        expect(load).toHaveBeenCalledTimes(1);
    });
});
