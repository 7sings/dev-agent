import { mkdir, mkdtemp, readdir, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApprovalAdapterRegistry } from '../../src/core/approval-adapter.js';
import { calculateFingerprint, createPendingApproval } from '../../src/core/approval.js';
import { guardApprovedTool, type ApprovedToolGuardInput } from '../../src/core/tool-guard.js';
import { createFileTool } from '../../src/tools/create-file.js';

describe('guardApprovedTool', () => {
    let base: string;
    let input: ApprovedToolGuardInput;
    const args = { fileName: 'a.ts', content: 'private test content' };

    beforeEach(async () => {
        base = await mkdtemp(join(tmpdir(), 'agent-guard-'));
        const artifactRoot = join(base, 'artifacts');
        await mkdir(artifactRoot);
        const approvalAdapters = createApprovalAdapterRegistry({ root: artifactRoot });
        const pendingApproval = await createPendingApproval('call_1', 'create_file', args, approvalAdapters);
        input = {
            approvalAdapters,
            artifactRoot,
            pendingApproval: Object.freeze(pendingApproval),
            decision: {
                decision: 'approved',
                toolCallId: pendingApproval.toolCallId,
                fingerprint: pendingApproval.fingerprint,
            },
            tool: { ...createFileTool(artifactRoot), execute: vi.fn() },
            policyContext: {
                deniedTools: new Set(),
                approvalRequiredTools: new Set(),
                approvableTools: new Set(['create_file']),
            },
        };
    });

    afterEach(async () => {
        if (base) await rm(base, { recursive: true, force: true });
    });

    async function expectDenied(change: Partial<ApprovedToolGuardInput>) {
        const candidate = { ...input, ...change };
        const result = await guardApprovedTool(candidate);
        expect(result.kind).toBe('deny');
        if (result.kind === 'deny') {
            expect(result.reason).toMatch(/\S/);
            expect(result.reason).not.toContain(base);
            expect(result.reason).not.toContain(args.content);
        }
        expect(candidate.tool.execute).not.toHaveBeenCalled();
    }

    it.each(['allow', 'ask'] as const)('passes a valid approval under %s without writing', async permission => {
        const tool = { ...input.tool, permission };
        expect(await guardApprovedTool({ ...input, tool })).toEqual({ kind: 'pass' });
        expect(tool.execute).not.toHaveBeenCalled();
        expect(await readdir(input.artifactRoot)).toEqual([]);
    });

    it('honors a new host denial after approval', async () => {
        await expectDenied({
            policyContext: { ...input.policyContext, deniedTools: new Set(['create_file']) },
        });
    });

    it('honors a new tool denial after approval', async () => {
        await expectDenied({ tool: { ...input.tool, permission: 'deny' } });
    });

    it('fails closed if approval support disappears', async () => {
        await expectDenied({ policyContext: { ...input.policyContext, approvableTools: new Set() } });
    });

    it('denies a different registered tool', async () => {
        await expectDenied({ tool: { ...input.tool, name: 'other_tool' } });
    });

    it('does not override a rejection even when current policy allows', async () => {
        await expectDenied({
            tool: { ...input.tool, permission: 'allow' },
            decision: { ...input.decision, decision: 'rejected' },
        });
    });

    it('rejects a decision for another call even with the same fingerprint', async () => {
        await expectDenied({ decision: { ...input.decision, toolCallId: 'call_2' } });
    });

    it('rejects a mismatched decision fingerprint', async () => {
        await expectDenied({ decision: { ...input.decision, fingerprint: '0'.repeat(64) } });
    });

    it('detects a changed snapshot path despite matching stored fingerprints', async () => {
        await expectDenied({
            pendingApproval: {
                ...input.pendingApproval, toolName: 'create_file',
                snapshot: { absolutePath: join(base, 'other.ts') },
            },
        });
    });

    // Keep both fingerprints consistent to reach argument parsing and path revalidation.
    it.each([
        ['valid but different path', JSON.stringify({ content: args.content, fileName: 'other.ts' })],
        ['noncanonical arguments', JSON.stringify(args)],
        ['invalid JSON', '{'],
        ['invalid content', JSON.stringify({ ...args, content: null })],
        ['path traversal', JSON.stringify({ ...args, fileName: '../escape.ts' })],
    ])('denies %s without throwing or leaking details', async (_, canonicalArgs) => {
        const changed = { ...input.pendingApproval, canonicalArgs };
        const fingerprint = calculateFingerprint(changed);
        await expectDenied({
            pendingApproval: { ...changed, fingerprint },
            decision: { ...input.decision, fingerprint },
        });
    });

    it('denies a different valid output root after resume', async () => {
        const other = join(base, 'other');
        await mkdir(other);
        await expectDenied({ artifactRoot: other });
    });

    it('denies a missing root without exposing its path', async () => {
        await rm(input.artifactRoot, { recursive: true });
        await expectDenied({});
    });

    it('denies a root replaced with a symbolic link', async () => {
        const moved = join(base, 'moved');
        await rename(input.artifactRoot, moved);
        await symlink(moved, input.artifactRoot, 'junction');
        await expectDenied({});
    });
});
