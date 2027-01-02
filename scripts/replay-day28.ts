// 离线验收：从 stdin 接收旧版 approval.ts，固定模型响应，只允许修改临时副本。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import { GraphAgentRuntime } from '../src/core/graph-agent.js';
import { ChatSession } from '../src/core/session.js';
import { ContextManager } from '../src/core/context-manager.js';
import { HeuristicTokenEstimator } from '../src/core/token-estimator.js';
import { EditHistory } from '../src/core/edit-history.js';
import { LLMClient } from '../src/core/llm.js';
import { reviewFiles } from '../src/core/reviewer.js';
import { rollbackEdit } from '../src/core/rollback.js';
import { FileSnapshotStore } from '../src/core/snapshot-store.js';
import { createRunTrace } from '../src/core/trace.js';
import { createBuiltinRegistry } from '../src/tools/builtins.js';

const path = 'src/cli/approval.ts';
const before = readFileSync(0, 'utf8');
const after = await readFile(path, 'utf8');
const start = 'export async function askApproval(';
const end = 'export async function askApprovals(';
function block(source: string) {
    const i = source.indexOf(start);
    const j = source.indexOf(end);
    assert(i >= 0 && j > i);
    return source.slice(i, j);
}
const desired = block(after);
const full = "formatTerminalApproval(approval, 'full', stdout, view)";
const truncated = full.replace("'full'", "'preview'");
assert(desired.includes(full));
const draft = desired.replace(full, truncated);
const base = await realpath(await mkdtemp(join(tmpdir(), 'day28-')));
const workspace = { root: join(base, 'project') };
const target = join(workspace.root, path);
const history = new EditHistory(join(base, 'edits.sqlite'));
const llm = new LLMClient({ model: 'offline', apiKey: 'mock', baseURL: 'https://example.invalid' });
function call(name: string, args: object): ChatCompletionMessage {
    return { role: 'assistant', content: null, refusal: null, tool_calls: [{
        id: name, type: 'function', function: { name, arguments: JSON.stringify(args) },
    }] };
}
const answer = (content: string): ChatCompletionMessage => ({ role: 'assistant', content, refusal: null });
try {
    await mkdir(join(workspace.root, 'src/cli'), { recursive: true });
    await writeFile(target, before);
    const snapshotStore = await FileSnapshotStore.create(join(base, 'snapshots'));
    const { registry, artifactRoot } = createBuiltinRegistry({
        workspace, mode: 'write', snapshotStore, editHistory: history,
    });
    const context = new ContextManager(new HeuristicTokenEstimator(), {
        contextWindow: 32768, reservedOutputTokens: 4096, safetyMargin: 2048,
    });
    const agent = new GraphAgentRuntime(llm, registry, context, artifactRoot);
    for (const [phase, replacement] of [['draft', draft], ['final', desired]] as const) {
        const trace = createRunTrace();
        const session = new ChatSession(llm, '仅修改指定审批函数。', agent);
        let step = 0;
        llm.streamComplete = async ({ messages }) => {
            if (++step === 1) return call('read_file', { path, startLine: 120, limit: 180 });
            const last = messages.at(-1);
            assert(last?.role === 'tool');
            const result = JSON.parse(String(last.content));
            assert(result.success);
            if (step === 2) {
                const oldString = block(result.data.content);
                assert.equal(oldString, block(before));
                return call('edit_file', { fileName: path, oldString, newString: replacement });
            }
            assert.equal(step, 3);
            return answer('已编辑');
        };
        const expected = before.replace(block(before), () => replacement);
        await session.sendWithTools('移除 V，保留审批，未展示内容直接显示全文。', {
            maxIterations: 3, llmMaxRetries: 0, onEvent: e => trace.recordEvent(e),
            onApproval: async request => {
                const item = request.pendingApprovalList[0];
                assert.equal(request.pendingApprovalList.length, 1);
                assert(item?.toolName === 'edit_file' && item.snapshot.absolutePath === target);
                assert.equal(await readFile(target, 'utf8'), before);
                assert(item.snapshot.diff.includes('-    const viewable'));
                assert.equal(JSON.parse(item.canonicalArgs).newString, replacement);
                return { taskId: request.taskId, requestId: request.requestId,
                    decisions: [{ toolCallId: item.toolCallId, fingerprint: item.fingerprint, decision: 'approved' }] };
            },
        });
        assert.equal(await readFile(target, 'utf8'), expected);
        const { summary } = trace.finish();
        assert.equal(summary.modelCalls, 3);
        assert.equal(summary.toolCalls, 2);
        assert.equal(summary.approvalRounds, 1);
        assert.equal(summary.usage?.totalTokens, null);
        console.log(phase, JSON.stringify(summary));

        // 独立审查的模型回复也是固定样本。证据、权限、行号均由真实 Reviewer 检查。
        let reviewStep = 0;
        llm.complete = async ({ tools }) => {
            assert.deepEqual(tools?.map(t => t.type === 'function' && t.function.name), ['read_file']);
            if (++reviewStep === 1) return call('read_file', { path });
            if (reviewStep === 2) return call('read_file', { path, startLine: 161 });
            assert.equal(reviewStep, 3);
            return answer(JSON.stringify({ findings: phase === 'draft' ? [{
                path, line: expected.split('\n').findIndex(line => line.includes(truncated)) + 1,
                evidence: truncated, issue: '移除 V 后仍截断，用户无法核对第 21 行。',
            }] : [] }));
        };
        const report = await reviewFiles(llm, workspace, [{ path }]);
        assert.equal(report.partial, false);
        assert.equal(report.findings.length, phase === 'draft' ? 1 : 0);
        console.log(phase, report);
        if (phase === 'draft') {
            const undone = await rollbackEdit(workspace, history, snapshotStore, undefined,
                async view => view.filePath === path && view.diff.includes('+    const viewable'));
            assert.equal(undone.status, 'restored');
            assert.equal(await readFile(target, 'utf8'), before);
        } else {
            assert.equal(expected, after);
        }
    }
    assert.deepEqual((await history.list()).map(row => row.rolledBackAt !== null), [true, false]);
    console.log('PASS: offline replay, rollback and final file verified');
} finally {
    await rm(base, { recursive: true, force: true });
}
