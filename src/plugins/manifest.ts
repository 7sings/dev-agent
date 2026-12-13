import { readFile, realpath, stat } from 'node:fs/promises';
import { join, resolve, isAbsolute } from 'node:path';
import { z } from 'zod';
import { isPathInside } from '../utils/path-utils';


export const pluginNameSchema = z.string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const pluginManifestSchema = z.strictObject({
    // TODO: 定义 name
    name: pluginNameSchema,


    // TODO: 定义 version
    version: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/),

    // TODO: 定义 description
    description: z.string().min(1).max(1024).regex(/\S+/),


    // TODO: 定义 mcp
    mcp: z.string().regex(/\S+/).optional(),

    // TODO: 定义 skills
    skills: z.string().regex(/\S+/).optional()
}).refine(
    manifest => {
        // TODO: 至少存在 mcp 或 skills 之一
        return manifest.mcp || manifest.skills
    },
    {
        message: 'Plugin must provide at least one capability',
    }
);

export type PluginManifest = z.output<
    typeof pluginManifestSchema
>;

export interface PluginInfo {
    manifest: PluginManifest;
    rootPath: string;
    mcpConfigPath?: string;
    skillsPath?: string;
}
const MAX_MANIFEST_FILE_BYTES = 64 * 1024;

export async function loadPluginManifest(
    pluginDir: string
): Promise<PluginInfo> {
    const actualRoot = await realpath(pluginDir);

    const manifestPath = join(
        actualRoot,
        'plugin.json'
    );

    // TODO 1：获取 manifest 真实路径
    const actualPath = await realpath(manifestPath);
    // TODO 2：使用 isPathInside 校验路径边界
    if (!isPathInside(actualRoot, actualPath)) {
        throw new Error(`Plugin manifest path escapes root: ${manifestPath}`);
    }
    // TODO 3：使用 stat 检查是否为普通文件
    const fileInfo = await stat(actualPath)
    if (!fileInfo.isFile()) {
        throw new Error(`Not a regular file: ${actualPath}`)
    }

    // TODO 4：检查文件大小是否超过限制
    if (fileInfo.size > MAX_MANIFEST_FILE_BYTES) {
        throw new Error(
            `Plugin manifest file too large: ${actualPath} ` +
            `(${fileInfo.size} bytes, max ${MAX_MANIFEST_FILE_BYTES})`
        );
    }
    // TODO 5：读取经过校验的真实路径
    const raw = await readFile(actualPath, 'utf-8');

    const data: unknown = JSON.parse(raw);

    const manifest = pluginManifestSchema.parse(data);
    // 保留之前的 JSON.parse、Zod 校验和返回逻辑


    const mcpConfigPath = manifest.mcp !== undefined
        ? await resolveCapabilityPath(
            actualRoot, manifest.mcp, 'file'
        )
        : undefined;

    const skillsPath = manifest.skills !== undefined
        ? await resolveCapabilityPath(
            actualRoot, manifest.skills, 'directory'
        )
        : undefined;
    return {
        manifest,
        rootPath: actualRoot,
        mcpConfigPath,
        skillsPath
    }
}


async function resolveCapabilityPath(
    rootPath: string,
    relativePath: string,
    type: 'file' | 'directory'
): Promise<string> {
    // TODO 1：拒绝绝对路径
    if (isAbsolute(relativePath)) {
        throw new Error(`Plugin capability path must be relative: ${relativePath}`);
    }
    // TODO 2：resolve 拼接路径

    const path = resolve(rootPath, relativePath);

    // TODO 3：校验逻辑路径是否位于根目录内
    if (!isPathInside(rootPath, path)) {
        throw new Error(`Plugin capability path escapes root: ${path}`);
    }

    // TODO 4：realpath 获取真实路径
    const actualPath = await realpath(path);

    // TODO 5：再次校验真实路径边界
    if (!isPathInside(rootPath, actualPath)) {
        throw new Error(`Plugin capability path escapes root: ${actualPath}`);
    }

    // TODO 6：stat 校验目标类型
    const info = await stat(actualPath);
    if (type === 'file' && !info.isFile()) {
        throw new Error(`Not a regular file: ${actualPath}`);
    }
    if (type === 'directory' && !info.isDirectory()) {
        throw new Error(`Not a directory: ${actualPath}`);
    }

    // TODO 7：返回真实路径
    return actualPath;
}