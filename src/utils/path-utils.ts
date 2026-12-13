import path from "node:path";

export function isPathInside(
    root: string,
    target: string
): boolean {
    const relative = path.relative(root, target);

    return relative !== '' &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative);
}