import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillRegistry } from '../../skills/loader';

describe('SkillRegistry', () => {
    let root: string;
    let registry: SkillRegistry;
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'dev-agent-skills-'));
        registry = new SkillRegistry();
    });
    afterEach(async () => {
        await rm(root, { recursive: true, force: true });
    });

    async function skill(dir: string, raw: string) {
        const path = join(root, dir);
        await mkdir(path, { recursive: true });
        await writeFile(join(path, 'SKILL.md'), raw, 'utf8');
    }
    function markdown(name: string, description = 'Review source code', body = '# Instructions\nRead files first.\n') {
        return ['---', 'name: ' + JSON.stringify(name), 'description: ' + JSON.stringify(description), '---', body].join('\n');
    }

    it('starts empty and handles empty discovery', async () => {
        expect(registry.list()).toEqual([]);
        await registry.discover(root);
        expect(registry.list()).toEqual([]);
    });
    it('discovers metadata only and loads the instruction body', async () => {
        await skill('frontend-review', markdown('frontend-review'));
        await registry.discover(root);
        expect(registry.list()).toEqual([{ name: 'frontend-review', description: 'Review source code' }]);
        await expect(registry.load('frontend-review')).resolves.toBe('# Instructions\nRead files first.\n');
    });
    it('discovers multiple skills, ignores ordinary files and strips extra metadata', async () => {
        await skill('alpha', markdown('alpha'));
        await skill('beta', '---\nname: beta\ndescription: Beta\nextra: ignored\n---\nBody\n');
        await writeFile(join(root, 'README.md'), 'ignore', 'utf8');
        await registry.discover(root);
        expect(registry.list().sort((a, b) => a.name.localeCompare(b.name))).toEqual([
            { name: 'alpha', description: 'Review source code' },
            { name: 'beta', description: 'Beta' },
        ]);
    });
    it('uses the same trimStart policy for discovery and load', async () => {
        await skill('alpha', '\n \n' + markdown('alpha'));
        await registry.discover(root);
        await expect(registry.load('alpha')).resolves.toBe('# Instructions\nRead files first.\n');
    });
    it('reads the body on demand instead of caching the original body', async () => {
        await skill('alpha', markdown('alpha'));
        await registry.discover(root);
        await skill('alpha', markdown('alpha', 'Review source code', 'Updated\n'));
        await expect(registry.load('alpha')).resolves.toBe('Updated\n');
    });
    it('rejects unknown skill names including path-like input', async () => {
        for (const name of ['missing', '../alpha', '/alpha']) {
            await expect(registry.load(name)).rejects.toThrow('Unknown skill: ' + name);
        }
    });
    it('rejects metadata name mismatching the directory', async () => {
        await skill('alpha', markdown('beta'));
        await expect(registry.discover(root)).rejects.toThrow('Skill name mismatch');
    });
    it.each([
        ['missing frontmatter', 'plain text'],
        ['missing name', '---\ndescription: Test\n---\nBody'],
        ['missing description', '---\nname: alpha\n---\nBody'],
        ['empty description', markdown('alpha', '')],
        ['long description', markdown('alpha', 'x'.repeat(1025))],
        ['empty name', markdown('')],
        ['uppercase name', markdown('Alpha')],
        ['underscore name', markdown('alpha_beta')],
        ['double hyphen', markdown('alpha--beta')],
        ['long name', markdown('a'.repeat(65))],
    ])('rejects invalid metadata: %s', async (_label, raw) => {
        await skill('alpha', raw);
        await expect(registry.discover(root)).rejects.toThrow(/Invalid skill metadata in .*SKILL\.md/);
        expect(registry.list()).toEqual([]);
    });
    it('propagates a missing SKILL.md', async () => {
        await mkdir(join(root, 'alpha'));
        await expect(registry.discover(root)).rejects.toMatchObject({ code: 'ENOENT' });
    });
    it('propagates a missing root', async () => {
        await expect(registry.discover(join(root, 'missing'))).rejects.toMatchObject({ code: 'ENOENT' });
    });
    it('propagates a file disappearing after discovery', async () => {
        await skill('alpha', markdown('alpha'));
        await registry.discover(root);
        await rm(join(root, 'alpha', 'SKILL.md'));
        await expect(registry.load('alpha')).rejects.toMatchObject({ code: 'ENOENT' });
    });
    it('accepts metadata at the maximum length boundaries', async () => {
        const name = 'a'.repeat(64);
        const description = 'x'.repeat(1024);
        await skill(name, markdown(name, description));
        await registry.discover(root);
        expect(registry.list()).toEqual([{ name, description }]);
    });
});
