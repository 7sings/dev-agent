import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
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


    describe('multi-root discovery', () => {
        it('01 - supports a single root string', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('02 - supports a single-element array', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover([root]);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('03 - discovers skills from multiple roots', async () => {
            const userRoot = join(root, 'user');
            const projectRoot = join(root, 'project');

            await skill('user/alpha', markdown('alpha'));
            await skill('project/beta', markdown('beta'));

            await registry.discover([userRoot, projectRoot]);

            expect(registry.list().map(s => s.name).sort())
                .toEqual(['alpha', 'beta']);

            await expect(registry.load('alpha'))
                .resolves.toBe('# Instructions\nRead files first.\n');

            await expect(registry.load('beta'))
                .resolves.toBe('# Instructions\nRead files first.\n');
        });

        it('04 - accepts an empty root array', async () => {
            await registry.discover([]);

            expect(registry.list()).toEqual([]);
        });

        it('05 - propagates errors from subsequent roots', async () => {
            await skill('alpha', markdown('alpha'));

            await expect(
                registry.discover([root, join(root, 'missing')])
            ).rejects.toMatchObject({
                code: 'ENOENT',
            });
        });
    });


    describe('skill priority', () => {
        it('later root overrides earlier root', async () => {
            const userRoot = join(root, 'user');
            const projectRoot = join(root, 'project');

            await skill(
                'user/alpha',
                markdown('alpha', 'User skill', 'User body\n')
            );

            await skill(
                'project/alpha',
                markdown('alpha', 'Project skill', 'Project body\n')
            );

            await registry.discover([userRoot, projectRoot]);

            expect(registry.list()).toEqual([
                { name: 'alpha', description: 'Project skill' },
            ]);

            await expect(registry.load('alpha'))
                .resolves.toBe('Project body\n');
        });

        it('reversing root order reverses priority', async () => {
            const userRoot = join(root, 'user');
            const projectRoot = join(root, 'project');

            await skill(
                'user/alpha',
                markdown('alpha', 'User skill', 'User body\n')
            );

            await skill(
                'project/alpha',
                markdown('alpha', 'Project skill', 'Project body\n')
            );

            await registry.discover([projectRoot, userRoot]);

            expect(registry.list()).toEqual([
                { name: 'alpha', description: 'User skill' },
            ]);

            await expect(registry.load('alpha'))
                .resolves.toBe('User body\n');
        });
    });


    describe('optional roots', () => {
        it('01 - discovers an existing optional root', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover([
                { path: root, optional: true },
            ]);

            expect(registry.list()).toEqual([
                { name: 'alpha', description: 'Review source code' },
            ]);
        });

        it('02 - skips a missing optional root and continues', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover([
                { path: join(root, 'missing'), optional: true },
                root,
            ]);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('03 - rejects a missing required root', async () => {
            await expect(
                registry.discover([
                    { path: join(root, 'missing'), optional: false },
                ])
            ).rejects.toMatchObject({ code: 'ENOENT' });
        });

        it('04 - defaults optional to false', async () => {
            await expect(
                registry.discover([
                    { path: join(root, 'missing') },
                ])
            ).rejects.toMatchObject({ code: 'ENOENT' });
        });

        it('05 - rejects missing SKILL.md inside an optional root', async () => {
            await mkdir(join(root, 'alpha'));

            await expect(
                registry.discover([
                    { path: root, optional: true },
                ])
            ).rejects.toMatchObject({ code: 'ENOENT' });
        });

        it('06 - rejects invalid metadata inside an optional root', async () => {
            await skill('alpha', markdown('INVALID'));

            await expect(
                registry.discover([
                    { path: root, optional: true },
                ])
            ).rejects.toThrow(/Invalid skill metadata/);
        });
    });


    describe('atomic discovery', () => {
        it('01 - commits all skills when discovery succeeds', async () => {
            await skill('user/alpha', markdown('alpha'));
            await skill('project/beta', markdown('beta'));

            await registry.discover([
                join(root, 'user'),
                join(root, 'project'),
            ]);

            expect(registry.list().map(s => s.name).sort())
                .toEqual(['alpha', 'beta']);
        });

        it('02 - does not commit partial results from one root', async () => {
            await skill('alpha', markdown('alpha'));
            await skill('beta', markdown('beta'));
            await skill('gamma', markdown('INVALID'));

            await expect(registry.discover(root))
                .rejects.toThrow(/Invalid skill metadata/);

            expect(registry.list()).toEqual([]);
        });

        it('03 - does not commit earlier roots when a later root fails', async () => {
            await skill('user/alpha', markdown('alpha'));
            await skill('project/beta', markdown('INVALID'));

            await expect(
                registry.discover([
                    join(root, 'user'),
                    join(root, 'project'),
                ])
            ).rejects.toThrow(/Invalid skill metadata/);

            expect(registry.list()).toEqual([]);
        });

        it('04 - preserves existing skills when discovery fails', async () => {
            await skill('existing/alpha', markdown('alpha'));

            await registry.discover(join(root, 'existing'));

            const before = registry.list().map(s => ({ ...s }));

            await skill('user/beta', markdown('beta'));
            await skill('project/gamma', markdown('INVALID'));

            await expect(
                registry.discover([
                    join(root, 'user'),
                    join(root, 'project'),
                ])
            ).rejects.toThrow(/Invalid skill metadata/);

            expect(registry.list()).toEqual(before);

            await expect(registry.load('beta'))
                .rejects.toThrow('Unknown skill: beta');
        });

        it('05 - preserves the original skill when an override fails to commit', async () => {
            await skill(
                'existing/alpha',
                markdown('alpha', 'Original', 'Original body\n')
            );

            await registry.discover(join(root, 'existing'));

            await skill(
                'user/alpha',
                markdown('alpha', 'Override', 'Override body\n')
            );

            await skill('project/beta', markdown('INVALID'));

            await expect(
                registry.discover([
                    join(root, 'user'),
                    join(root, 'project'),
                ])
            ).rejects.toThrow(/Invalid skill metadata/);

            expect(registry.list()).toEqual([
                { name: 'alpha', description: 'Original' },
            ]);

            await expect(registry.load('alpha'))
                .resolves.toBe('Original body\n');
        });

    });



    describe('snapshot replacement', () => {
        it('01 - replaces existing skills on successful discovery', async () => {
            await skill('existing/alpha', markdown('alpha'));
            await skill('user/beta', markdown('beta'));

            await registry.discover(join(root, 'existing'));
            await registry.discover(join(root, 'user'));

            expect(registry.list().map(s => s.name))
                .toEqual(['beta']);

            await expect(registry.load('alpha'))
                .rejects.toThrow('Unknown skill: alpha');
        });

        it('02 - removes deleted skills after rediscovery', async () => {
            await skill('alpha', markdown('alpha'));
            await skill('beta', markdown('beta'));

            await registry.discover(root);

            await rm(join(root, 'beta'), { recursive: true });

            await registry.discover(root);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);

            await expect(registry.load('beta'))
                .rejects.toThrow('Unknown skill: beta');
        });

        it('03 - discovers newly added skills', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await skill('beta', markdown('beta'));

            await registry.discover(root);

            expect(registry.list().map(s => s.name).sort())
                .toEqual(['alpha', 'beta']);
        });

        it('04 - updates metadata after rediscovery', async () => {
            await skill('alpha', markdown('alpha', 'Original'));

            await registry.discover(root);

            await skill('alpha', markdown('alpha', 'Updated'));

            await registry.discover(root);

            expect(registry.list()).toEqual([
                { name: 'alpha', description: 'Updated' },
            ]);
        });

        it('05 - clears the registry with an empty root array', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);
            await registry.discover([]);

            expect(registry.list()).toEqual([]);
        });

        it('06 - clears the registry when the root becomes empty', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await rm(join(root, 'alpha'), { recursive: true });

            await registry.discover(root);

            expect(registry.list()).toEqual([]);
        });
    });



    describe('metadata isolation', () => {
        it('01 - isolates the returned array', async () => {
            await skill('alpha', markdown('alpha'));
            await registry.discover(root);

            const result = registry.list();

            result.length = 0;

            expect(registry.list()).toEqual([
                {
                    name: 'alpha',
                    description: 'Review source code',
                },
            ]);
        });

        it('02 - isolates returned metadata objects', async () => {
            await skill('alpha', markdown('alpha'));
            await registry.discover(root);

            const first = registry.list()[0];

            if (!first) {
                throw new Error('Expected a skill');
            }

            first.name = 'modified';
            first.description = 'Modified description';

            expect(registry.list()).toEqual([
                {
                    name: 'alpha',
                    description: 'Review source code',
                },
            ]);

            await expect(registry.load('alpha'))
                .resolves.toBe('# Instructions\nRead files first.\n');

            await expect(registry.load('modified'))
                .rejects.toThrow('Unknown skill: modified');
        });

        it('03 - returns independent snapshots on each call', async () => {
            await skill('alpha', markdown('alpha'));
            await registry.discover(root);

            const first = registry.list();
            const second = registry.list();

            expect(first).toEqual(second);
            expect(first).not.toBe(second);
            expect(first).toHaveLength(1);
            expect(second).toHaveLength(1);
            expect(first[0]).not.toBe(second[0]);
        });
    });



    describe('skill path security', () => {
        it('01 - accepts a regular skill file', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('02 - accepts a symlink targeting a file inside the root', async () => {
            await mkdir(join(root, 'alpha'));

            const target = join(root, 'instructions.md');

            await writeFile(target, markdown('alpha'), 'utf8');

            await symlink(
                target,
                join(root, 'alpha', 'SKILL.md'),
                'file'
            );

            await registry.discover(root);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('03 - rejects a symlink escaping the root', async () => {
            const skillRoot = join(root, 'skills');

            await mkdir(join(skillRoot, 'alpha'), {
                recursive: true,
            });

            const target = join(root, 'outside.md');

            await writeFile(target, markdown('alpha'), 'utf8');

            await symlink(
                target,
                join(skillRoot, 'alpha', 'SKILL.md'),
                'file'
            );

            await expect(registry.discover(skillRoot))
                .rejects.toThrow(/Skill path escapes root/);

            expect(registry.list()).toEqual([]);
        });

        it('04 - rejects a target in a similarly named sibling directory', async () => {
            const skillRoot = join(root, 'skills');
            const backupRoot = join(root, 'skills-backup');

            await mkdir(join(skillRoot, 'alpha'), {
                recursive: true,
            });

            await mkdir(backupRoot);

            const target = join(backupRoot, 'instructions.md');

            await writeFile(target, markdown('alpha'), 'utf8');

            await symlink(
                target,
                join(skillRoot, 'alpha', 'SKILL.md'),
                'file'
            );

            await expect(registry.discover(skillRoot))
                .rejects.toThrow(/Skill path escapes root/);
        });

        it('05 - accepts a symlinked root directory', async () => {
            await skill('actual/alpha', markdown('alpha'));

            const linkedRoot = join(root, 'linked');

            await symlink(
                join(root, 'actual'),
                linkedRoot,
                'dir'
            );

            await registry.discover(linkedRoot);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('06 - rejects a dangling skill file symlink', async () => {
            await mkdir(join(root, 'alpha'));

            await symlink(
                join(root, 'missing.md'),
                join(root, 'alpha', 'SKILL.md'),
                'file'
            );

            await expect(registry.discover(root))
                .rejects.toMatchObject({ code: 'ENOENT' });
        });

        it('07 - skips symlinked skill directories', async () => {
            await skill('outside/alpha', markdown('alpha'));

            const skillRoot = join(root, 'skills');

            await mkdir(skillRoot);

            await symlink(
                join(root, 'outside', 'alpha'),
                join(skillRoot, 'alpha'),
                'dir'
            );

            await registry.discover(skillRoot);

            expect(registry.list()).toEqual([]);
        });

        it('08 - skips a missing optional root', async () => {
            await expect(
                registry.discover([
                    {
                        path: join(root, 'missing'),
                        optional: true,
                    },
                ])
            ).resolves.toBeUndefined();

            expect(registry.list()).toEqual([]);
        });
    });


    describe('skill load path security', () => {
        it('01 - loads a regular skill file', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await expect(registry.load('alpha'))
                .resolves.toBe('# Instructions\nRead files first.\n');
        });

        it('02 - rejects a file replaced by an external symlink', async () => {
            const skillRoot = join(root, 'skills');

            await skill('skills/alpha', markdown('alpha'));
            await registry.discover(skillRoot);

            const skillPath = join(skillRoot, 'alpha', 'SKILL.md');
            const outside = join(root, 'outside.md');

            await writeFile(outside, markdown('alpha'), 'utf8');

            await rm(skillPath);
            await symlink(outside, skillPath, 'file');

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Skill path escapes root/);
        });

        it('03 - accepts a file replaced by an internal symlink', async () => {
            await skill('alpha', markdown('alpha'));
            await registry.discover(root);

            const skillPath = join(root, 'alpha', 'SKILL.md');
            const target = join(root, 'updated.md');

            await writeFile(
                target,
                markdown('alpha', 'Review source code', 'Updated body\n'),
                'utf8'
            );

            await rm(skillPath);
            await symlink(target, skillPath, 'file');

            await expect(registry.load('alpha'))
                .resolves.toBe('Updated body\n');
        });

        it('04 - rejects an existing symlink redirected outside', async () => {
            const skillRoot = join(root, 'skills');

            await mkdir(join(skillRoot, 'alpha'), {
                recursive: true,
            });

            const skillPath = join(skillRoot, 'alpha', 'SKILL.md');
            const inside = join(skillRoot, 'inside.md');
            const outside = join(root, 'outside.md');

            await writeFile(inside, markdown('alpha'), 'utf8');
            await writeFile(outside, markdown('alpha'), 'utf8');

            await symlink(inside, skillPath, 'file');
            await registry.discover(skillRoot);

            await rm(skillPath);
            await symlink(outside, skillPath, 'file');

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Skill path escapes root/);
        });

        it('05 - rejects a skill directory replaced by an external symlink', async () => {
            const skillRoot = join(root, 'skills');
            const skillDir = join(skillRoot, 'alpha');

            await skill('skills/alpha', markdown('alpha'));
            await registry.discover(skillRoot);

            await skill('outside/alpha', markdown('alpha'));

            await rm(skillDir, { recursive: true });

            await symlink(
                join(root, 'outside', 'alpha'),
                skillDir,
                'dir'
            );

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Skill path escapes root/);
        });
    });


    describe('regular file validation', () => {
        it('01 - discovers a regular skill file', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            expect(registry.list()).toEqual([
                {
                    name: 'alpha',
                    description: 'Review source code',
                },
            ]);
        });

        it('02 - rejects a directory named SKILL.md', async () => {
            await mkdir(join(root, 'alpha', 'SKILL.md'), {
                recursive: true,
            });

            await expect(registry.discover(root))
                .rejects.toThrow(/Not a regular file/);

            expect(registry.list()).toEqual([]);
        });

        it('03 - rejects a symlink targeting a directory', async () => {
            const skillDir = join(root, 'alpha');
            const target = join(skillDir, 'target');

            await mkdir(target, { recursive: true });

            await symlink(
                target,
                join(skillDir, 'SKILL.md'),
                'dir'
            );

            await expect(registry.discover(root))
                .rejects.toThrow(/Not a regular file/);

            expect(registry.list()).toEqual([]);
        });

        it('04 - loads a regular skill file', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await expect(registry.load('alpha'))
                .resolves.toBe(
                    '# Instructions\nRead files first.\n'
                );
        });

        it('05 - rejects a skill file replaced by a directory', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            const skillPath = join(root, 'alpha', 'SKILL.md');

            await rm(skillPath);
            await mkdir(skillPath);

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Not a regular file/);
        });

        it('06 - rejects a skill file replaced by a directory symlink', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            const skillPath = join(root, 'alpha', 'SKILL.md');
            const target = join(root, 'alpha', 'target');

            await mkdir(target);
            await rm(skillPath);
            await symlink(target, skillPath, 'dir');

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Not a regular file/);
        });
    });


    describe('skill file size validation', () => {
        const limit = 64 * 1024;

        function sizedMarkdown(bytes: number): string {
            const base = markdown('alpha');
            const remaining = bytes - Buffer.byteLength(base, 'utf8');

            if (remaining < 0) {
                throw new Error('Requested size is too small');
            }

            return base + 'x'.repeat(remaining);
        }

        it('01 - accepts a file below the size limit', async () => {
            await skill('alpha', sizedMarkdown(limit - 1));

            await registry.discover(root);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('02 - accepts a file exactly at the size limit', async () => {
            await skill('alpha', sizedMarkdown(limit));

            await registry.discover(root);

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('03 - rejects a file one byte over the limit', async () => {
            await skill('alpha', sizedMarkdown(limit + 1));

            await expect(registry.discover(root))
                .rejects.toThrow(
                    /Skill file too large: .+ \(65537 bytes, max 65536\)/
                );

            expect(registry.list()).toEqual([]);
        });

        it('04 - measures bytes rather than string length', async () => {
            const raw = markdown(
                'alpha',
                'Review source code',
                '中'.repeat(30_000)
            );

            expect(raw.length).toBeLessThan(limit);

            expect(Buffer.byteLength(raw, 'utf8'))
                .toBeGreaterThan(limit);

            await skill('alpha', raw);

            await expect(registry.discover(root))
                .rejects.toThrow(/Skill file too large/);
        });

        it('05 - rejects a file that grows after discovery', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await skill('alpha', sizedMarkdown(limit + 1));

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Skill file too large/);
        });

        it('06 - loads a file that grows exactly to the limit', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            const raw = sizedMarkdown(limit);

            await skill('alpha', raw);

            const body = await registry.load('alpha');

            expect(body.startsWith('# Instructions')).toBe(true);
            expect(body.endsWith('x')).toBe(true);
            expect(Buffer.byteLength(body, 'utf8'))
                .toBe(
                    Buffer.byteLength(
                        '# Instructions\nRead files first.\n',
                        'utf8'
                    ) +
                    limit -
                    Buffer.byteLength(markdown('alpha'), 'utf8')
                );
        });
    });


    describe('skill metadata consistency', () => {
        it('01 - loads an unchanged skill', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await expect(registry.load('alpha'))
                .resolves.toBe('# Instructions\nRead files first.\n');
        });

        it('02 - accepts updated instructions', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await skill(
                'alpha',
                markdown('alpha', 'Review source code', 'Updated body\n')
            );

            await expect(registry.load('alpha'))
                .resolves.toBe('Updated body\n');
        });

        it('03 - accepts a valid description change without updating registry', async () => {
            await skill(
                'alpha',
                markdown('alpha', 'Original description')
            );

            await registry.discover(root);

            await skill(
                'alpha',
                markdown('alpha', 'Updated description', 'Updated body\n')
            );

            await expect(registry.load('alpha'))
                .resolves.toBe('Updated body\n');

            expect(registry.list()).toEqual([
                {
                    name: 'alpha',
                    description: 'Original description',
                },
            ]);
        });

        it('04 - rejects a changed skill name', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await skill('alpha', markdown('beta'));

            await expect(registry.load('alpha'))
                .rejects.toThrow('Skill name mismatch');
        });

        it('05 - rejects removed frontmatter', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await skill('alpha', '# Instructions\nNo metadata\n');

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Invalid skill metadata/);
        });

        it('06 - rejects an invalid description', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await skill('alpha', markdown('alpha', ''));

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Invalid skill metadata/);
        });

        it('07 - rejects an invalid skill name', async () => {
            await skill('alpha', markdown('alpha'));

            await registry.discover(root);

            await skill('alpha', markdown('INVALID'));

            await expect(registry.load('alpha'))
                .rejects.toThrow(/Invalid skill metadata/);
        });
    });


    describe('skill refresh', () => {
        it('01 - discovers newly added skills on refresh', async () => {
            await skill('alpha', markdown('alpha'));
            await registry.discover(root);

            await skill('beta', markdown('beta'));
            await registry.refresh();

            expect(registry.list().map(s => s.name).sort())
                .toEqual(['alpha', 'beta']);
        });

        it('02 - removes deleted skills on refresh', async () => {
            await skill('alpha', markdown('alpha'));
            await skill('beta', markdown('beta'));
            await registry.discover(root);

            await rm(join(root, 'beta'), { recursive: true });
            await registry.refresh();

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('03 - preserves the registry when refresh fails', async () => {
            await skill('alpha', markdown('alpha'));
            await registry.discover(root);

            await skill('beta', markdown('INVALID'));

            await expect(registry.refresh())
                .rejects.toThrow(/Invalid skill metadata/);

            expect(registry.list()).toEqual([
                { name: 'alpha', description: 'Review source code' },
            ]);

            // 修复文件后仍然可以正常刷新
            await skill('beta', markdown('beta'));
            await registry.refresh();

            expect(registry.list().map(s => s.name).sort())
                .toEqual(['alpha', 'beta']);
        });

        it('04 - preserves previous roots after failed discovery', async () => {
            await skill('original/alpha', markdown('alpha'));
            await registry.discover(join(root, 'original'));

            await expect(
                registry.discover(join(root, 'missing'))
            ).rejects.toMatchObject({ code: 'ENOENT' });

            await skill('original/beta', markdown('beta'));
            await registry.refresh();

            expect(registry.list().map(s => s.name).sort())
                .toEqual(['alpha', 'beta']);
        });

        it('05 - isolates the input roots array', async () => {
            await skill('original/alpha', markdown('alpha'));
            await skill('other/beta', markdown('beta'));

            const roots = [join(root, 'original')];

            await registry.discover(roots);

            roots.push(join(root, 'other'));

            await registry.refresh();

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('06 - isolates input root configuration objects', async () => {
            await skill('original/alpha', markdown('alpha'));
            await skill('other/beta', markdown('beta'));

            const config = {
                path: join(root, 'original'),
                optional: false,
            };

            await registry.discover([config]);

            config.path = join(root, 'other');
            config.optional = true;

            await registry.refresh();

            expect(registry.list().map(s => s.name))
                .toEqual(['alpha']);
        });

        it('07 - snapshots all roots before asynchronous discovery', async () => {
            await skill('first/alpha', markdown('alpha'));
            await skill('second/beta', markdown('beta'));
            await skill('other/gamma', markdown('gamma'));

            const second = {
                path: join(root, 'second'),
            };

            const roots = [
                { path: join(root, 'first') },
                second,
            ];

            const pending = registry.discover(roots);

            // 在 discover 尚未完成时修改外部配置
            second.path = join(root, 'other');
            roots.push({ path: join(root, 'other') });

            await pending;

            expect(registry.list().map(s => s.name).sort())
                .toEqual(['alpha', 'beta']);

            await registry.refresh();

            expect(registry.list().map(s => s.name).sort())
                .toEqual(['alpha', 'beta']);
        });

        it('08 - allows refresh before initial discovery', async () => {
            await expect(registry.refresh())
                .resolves.toBeUndefined();

            expect(registry.list()).toEqual([]);
        });
    });



});


