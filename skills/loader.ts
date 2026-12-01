import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import matter from 'gray-matter';
import { z } from 'zod';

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

export class SkillRegistry {
    private readonly skills = new Map<
        string,
        {
            metadata: SkillMetadata;
            path: string;
        }
    >();

    async discover(root: string): Promise<void> {
        const entries = await readdir(root, {
            withFileTypes: true,
        });

        for (const entry of entries) {
            if (!entry.isDirectory()) continue;

            const path = join(
                root,
                entry.name,
                'SKILL.md'
            );

            const raw = await readFile(path, 'utf8');

            const { data } = matter(raw.trimStart());

            console.log('Skill path:', path);
            console.log('Metadata:', data);
            console.log('Raw preview:', JSON.stringify(raw.slice(0, 200)));
            const metadata = metadataSchema.parse(data);

            if (metadata.name !== entry.name) {
                throw new Error('Skill name mismatch');
            }

            this.skills.set(metadata.name, {
                metadata,
                path,
            });
        }
    }

    list(): SkillMetadata[] {
        return Array.from(
            this.skills.values(),
            item => item.metadata
        );
    }

    async load(name: string): Promise<string> {
        const skill = this.skills.get(name);

        if (!skill) {
            throw new Error(`Unknown skill: ${name}`);
        }

        const raw = await readFile(
            skill.path,
            'utf8'
        );

        return matter(raw).content;
    }
}