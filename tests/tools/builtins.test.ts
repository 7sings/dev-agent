import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createBuiltinRegistry } from '../../src/tools/builtins';

it('keeps create_file unavailable without an authorized directory', async () => {
  const { registry, initialActiveTools } = createBuiltinRegistry();
  expect(initialActiveTools).toContain('read_file');
  expect(initialActiveTools).not.toContain('create_file');
  expect(registry.get('create_file')).toBeUndefined();
  await expect(registry.execute('search_tools', { query: 'create_file' }))
    .resolves.toEqual({ tools: [] });
});

it('exposes create_file in the first round and writes to the supplied directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-builtins-'));
  try {
    const { registry, initialActiveTools } = createBuiltinRegistry(root);
    expect(registry.getSchemas(initialActiveTools)).toContainEqual(
      expect.objectContaining({ function: expect.objectContaining({ name: 'create_file' }) }),
    );
    await registry.execute('create_file', { fileName: 'demo.txt', content: '测试' });
    expect(await readFile(join(root, 'demo.txt'), 'utf8')).toBe('测试');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
