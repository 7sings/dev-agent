import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path, { join } from 'node:path';

import matter from 'gray-matter';
import { z } from 'zod';
import { type Dirent } from 'node:fs';

const MAX_SKILL_FILE_BYTES = 64 * 1024;

const metadataSchema = z.object({
    name: z.string()
        .min(1)
        .max(64)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),

    description: z.string().min(1).max(1024),
});

export interface SkillMetadata {
    name: string;
    description: string;
}

export interface SkillRoot {
    path: string;
    optional?: boolean;
}

interface ParsedSkill {
    content: string;
    metadata: SkillMetadata;
}

interface SkillInfo {
    metadata: SkillMetadata;
    path: string;
    rootPath: string;
}

function isPathInside(
    root: string,
    target: string
): boolean {
    const relative = path.relative(root, target);

    return relative !== '' &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative);
}

async function assertSkillFile(
    filePath: string
): Promise<void> {
    // TODO

    const info = await stat(filePath);

    if (!info.isFile()) {
        throw new Error(`Not a regular file: ${filePath}`);
    }

    if (info.size > MAX_SKILL_FILE_BYTES) {
        throw new Error(
            `Skill file too large: ${filePath} ` +
            `(${info.size} bytes, max ${MAX_SKILL_FILE_BYTES})`
        );
    }
}

async function readSkill(
    filePath: string
): Promise<ParsedSkill> {
    await assertSkillFile(filePath);


    const raw = await readFile(filePath, 'utf8');

    const { data, content } = matter(raw.trimStart());

    const parsed = metadataSchema.safeParse(data);
    if (!parsed.success) {
        throw new Error(`Invalid skill metadata in ${filePath}: ${parsed.error.message}`);
    }
    const metadata = parsed.data;
    return {
        metadata,
        content
    }
}

export class SkillRegistry {
    private readonly skills = new Map<
        string,
        SkillInfo
    >();
    private roots: readonly SkillRoot[] = [];

    async discover(roots: readonly (string | SkillRoot)[] | string) {
        const dirs = typeof roots === 'string' ? [roots] : roots;
        const skillMaps: (Map<string, SkillInfo>)[] = [];
        const preparedRoots: SkillRoot[] = dirs.map(dir =>
            typeof dir === 'string'
                ? { path: dir }
                : { ...dir }
        );
        for (const dir of preparedRoots) {
            const skill = await this.discoverOne(dir);
            skillMaps.push(skill);
        }

        this.skills.clear();
        this.roots = preparedRoots;
        for (const skill of skillMaps) {
            for (const [skillName, skillInfo] of skill) {
                this.skills.set(skillName, skillInfo);
            }
        }
    }

    async refresh() {
        await this.discover(this.roots);
    }

    private async discoverOne(root: SkillRoot): Promise<Map<string, SkillInfo>> {
        const skillMap = new Map<string, SkillInfo>();
        const { path: dir, optional } = root;
        let entries: Dirent[] = [];
        let actualRoot: string;

        try {
            actualRoot = await realpath(dir);
            entries = await readdir(actualRoot, {
                withFileTypes: true,
            });
        } catch (error) {
            if (optional && typeof error === 'object' &&
                error !== null &&
                'code' in error && error.code === 'ENOENT') {
                return skillMap;
            }
            throw error;
        }


        for (const entry of entries) {
            if (!entry.isDirectory()) continue;

            const path = join(
                actualRoot,
                entry.name,
                'SKILL.md'
            );

            const actualPath = await realpath(path);
            if (!isPathInside(actualRoot, actualPath)) {
                throw new Error(`Skill path escapes root: ${path}`);
            }

            const { metadata } = await readSkill(actualPath);



            if (metadata.name !== entry.name) {
                throw new Error('Skill name mismatch');
            }

            skillMap.set(metadata.name, {
                metadata,
                path,
                rootPath: actualRoot
            });
        }
        return skillMap;
    }

    list(): SkillMetadata[] {
        return Array.from(
            this.skills.values(),
            item => ({ ...item.metadata })
        );
    }

    async load(name: string): Promise<string> {
        const skill = this.skills.get(name);

        if (!skill) {
            throw new Error(`Unknown skill: ${name}`);
        }
        const actualPath = await realpath(skill.path);
        if (!isPathInside(skill.rootPath, actualPath)) {
            throw new Error(`Skill path escapes root: ${skill.path}`);
        }
        const { content, metadata } = await readSkill(actualPath);
        if (name !== metadata.name) {
            throw new Error('Skill name mismatch');
        }
        return content;
    }
}