
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import { McpManager } from '../mcp/manager';
import { ToolRegistry } from '../tools/registry';

let passed = 0;
let failed = 0;

const start = performance.now();

async function test(
    name: string,
    fn: () => void | Promise<void>
) {
    try {
        await fn();
        passed++;
        console.log(`✅ ${name}`);
    } catch (error) {
        failed++;
        console.error(`❌ ${name}`);
        console.error(error);
    }
}

const manager = new McpManager();
const registry = new ToolRegistry();

const projectToolName =
    'mcp_project-info_get_project_info';

console.log('\n🧪 MCP Manager Tests\n');

try {
    await test('Case 1: 从 JSON 初始化 MCP', async () => {
        await manager.initialize(
            'mcp.json',
            registry
        );
    });

    await test('Case 2: 自动注册自研 MCP Tool', () => {
        const tool = registry.get(projectToolName);

        assert.ok(tool);
        assert.equal(tool.name, projectToolName);
    });

    await test('Case 3: 自动注册第三方 MCP Tool', () => {
        const schemas = registry.getSchemas();

        const filesystemTools = schemas.filter(
            schema =>
                schema.type === 'function' &&
                schema.function.name.startsWith(
                    'mcp_filesystem_'
                )
        );

        assert.ok(
            filesystemTools.length > 0,
            'No filesystem MCP tools found'
        );
    });

    await test('Case 4: MCP Schema 转换正确', () => {
        const tool = registry.get(projectToolName);

        assert.ok(tool);

        assert.equal(
            tool.schema.type,
            'function'
        );

        assert.equal(
            tool.schema.function.name,
            projectToolName
        );

        assert.ok(
            tool.schema.function.parameters
        );
    });

    await test('Case 5: 通过 Registry 调用自研 MCP', async () => {
        const result = await registry.execute(
            projectToolName,
            { section: 'basic' }
        );

        assert.ok(
            JSON.stringify(result).includes(
                'dev-agent'
            )
        );
    });

    await test('Case 6: 通过 Registry 调用第三方 MCP', async () => {
        const result = await registry.execute(
            'mcp_filesystem_list_directory',
            { path: '.' }
        );

        assert.ok(
            JSON.stringify(result).includes(
                'index.ts'
            )
        );
    });

    await test('Case 7: 非法工具参数被拒绝', async () => {
        await assert.rejects(
            registry.execute(
                projectToolName,
                { section: 'invalid' }
            )
        );
    });

    await test('Case 8: 保留外部取消原因', async () => {
        const controller = new AbortController();
        const reason = new Error('Task cancelled');

        controller.abort(reason);

        await assert.rejects(
            registry.execute(
                projectToolName,
                { section: 'basic' },
                { signal: controller.signal }
            ),
            (error: unknown) => error === reason
        );
    });

} finally {
    await test('Case 9: 正常关闭 MCP 连接', async () => {
        await manager.close();
    });

    await test('Case 10: 重复关闭不会报错', async () => {
        await manager.close();
    });
}

console.log('\n' + '='.repeat(45));
console.log(`Total:   ${passed + failed}`);
console.log(`Passed:  ${passed} ✅`);
console.log(`Failed:  ${failed} ${failed ? '❌' : ''}`);
console.log(`Time:    ${(performance.now() - start).toFixed(2)}ms`);
console.log('='.repeat(45));

if (failed > 0) {
    process.exitCode = 1;
}
