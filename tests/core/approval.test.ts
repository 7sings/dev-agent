import { z } from 'zod';
import { createApprovalAdapterRegistry, hasApprovalAdapter } from '../../src/core/approval-adapter.js';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    calculateFingerprint,
    toExecutionApproval,
    createPendingApproval,
    validateApprovalResponse,
    type ApprovalDecision,
    type ApprovalRequest,
    type ApprovalResponse,
    type PendingApproval,
} from '../../src/core/approval.js';

const args = { fileName: 'hello.ts', content: '你好\n' };

function snapshot(toolCallId: string, fileName = 'hello.ts') {
    const data = {
        toolCallId,
        toolName: 'create_file',
        canonicalArgs: JSON.stringify({ content: 'hello', fileName }),
        snapshot: { absolutePath: '/artifacts/' + fileName },
    } as const;
    return { ...data, fingerprint: calculateFingerprint(data) };
}

it('only projects the approved edit path, original hash and permissions into tool execution', () => {
    const absolutePath = '/project/demo.ts';
    const contentHash = 'a'.repeat(64);
    const approved = {
        ...snapshot('edit'), toolName: 'edit_file' as const,
        snapshot: { absolutePath, contentHash, mode: 0o755, diff: 'display only' },
    };
    const execution = toExecutionApproval(approved);
    expect(execution).toStrictEqual({ toolName: 'edit_file', snapshot: { absolutePath, contentHash, mode: 0o755 } });
    expect(execution.snapshot).not.toBe(approved.snapshot);
});

describe('calculateFingerprint', () => {
    const base = snapshot('call_1');

    it('uses a canonical UTF-8 SHA-256 digest of exactly the operation fields', () => {
        const { snapshot, canonicalArgs, toolCallId, toolName } = base;
        const json = JSON.stringify({ canonicalArgs, snapshot, toolCallId, toolName });
        const expected = createHash('sha256').update(json, 'utf8').digest('hex');
        expect(calculateFingerprint({ toolName, toolCallId, canonicalArgs, snapshot })).toBe(expected);
        expect(calculateFingerprint(base)).toBe(expected);
    });

    it('binds the operation and the version of the file to the approval', () => {
        const edit = {
            ...base, toolName: 'edit_file' as const,
            snapshot: { ...base.snapshot, contentHash: 'a'.repeat(64), mode: 0o644, diff: 'change' },
        };
        const digest = calculateFingerprint(edit);
        expect(digest).not.toBe(base.fingerprint);
        expect(calculateFingerprint({
            ...edit, snapshot: { ...edit.snapshot, mode: 0o600 },
        })).not.toBe(digest);
        expect(calculateFingerprint({
            ...edit, snapshot: { ...edit.snapshot, contentHash: 'b'.repeat(64) },
        })).not.toBe(digest);
    });

    it.each([
        { toolCallId: 'call_2' },
        { canonicalArgs: JSON.stringify({ content: 'changed', fileName: 'hello.ts' }) },
        { snapshot: { absolutePath: '/other/hello.ts' } },
    ])('binds the changed field %j', change => {
        expect(calculateFingerprint({ ...base, ...change })).not.toBe(base.fingerprint);
    });
});

function prepareCreate(id: string, input: unknown, root: string) {
    return createPendingApproval(id, 'create_file', input, createApprovalAdapterRegistry({ root }));
}

describe('createPendingApproval', () => {
    let root: string;

    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'agent-approval-'));
    });

    afterEach(async () => {
        await rm(root, { recursive: true, force: true });
    });

    it('freezes both the registry and the registered adapter', () => {
        const registry = createApprovalAdapterRegistry({ root });
        expect(Object.isFrozen(registry)).toBe(true);
        expect(Object.isFrozen(registry.create_file)).toBe(true);
        expect(hasApprovalAdapter(registry, 'create_file')).toBe(true);
    });

    it.each(['constructor', '__proto__', 'toString', 'unknown_tool'])('rejects unregistered tool %s', async name => {
        const registry = createApprovalAdapterRegistry({ root });
        expect(hasApprovalAdapter(registry, name)).toBe(false);
        await expect(createPendingApproval('id', name, args, registry)).rejects.toThrow(/approved/);
    });

    it('rejects transformations that change approved content on a second parse', async () => {
        const registry = createApprovalAdapterRegistry({ root });
        const parameters = z.strictObject({
            fileName: z.string(),
            content: z.string().transform(value => value + '\n'),
        });
        await expect(createPendingApproval('id', 'create_file', args, {
            ...registry,
            create_file: { ...registry.create_file, parameters },
        })).rejects.toThrow(/not idempotent/);
    });

    it('canonicalizes key order, preserves content and creates no files', async () => {
        const first = await prepareCreate('call_1', args, root);
        const reversed = await prepareCreate('call_1', {
            content: args.content, fileName: args.fileName,
        }, root);
        expect(first).toEqual({
            toolName: 'create_file',
            toolCallId: 'call_1',
            canonicalArgs: JSON.stringify({ content: args.content, fileName: args.fileName }),
            snapshot: { absolutePath: join(await realpath(root), args.fileName) },
            fingerprint: calculateFingerprint(first),
        });
        expect(reversed).toEqual(first);
        expect(await readdir(root)).toEqual([]);
    });

    it('binds the resolved output directory even for identical arguments', async () => {
        const other = await mkdtemp(join(root, 'other-'));
        const first = await prepareCreate('call_1', args, root);
        const second = await prepareCreate('call_1', args, other);
        expect(first.fingerprint).not.toBe(second.fingerprint);
    });

    it('accepts exactly 64 KiB and rejects one additional UTF-8 byte', async () => {
        const content = '🦆'.repeat(16384);
        expect(Buffer.byteLength(content)).toBe(65536);
        await expect(prepareCreate('id', { ...args, content }, root)).resolves.toMatchObject({
            toolCallId: 'id',
        });
        await expect(prepareCreate('id', { ...args, content: content + 'a' }, root))
            .rejects.toThrow(RangeError);
        expect(await readdir(root)).toEqual([]);
    });

    it.each(['', ' \t\n'])('rejects blank ID %j', async id => {
        await expect(prepareCreate(id, args, root)).rejects.toThrow();
    });

    it.each([
        { ...args, fileName: '../escape.ts' },
        { ...args, fileName: 'nested/file.ts' },
        { ...args, fileName: '.env' },
        { ...args, content: 42 },
        { ...args, overwrite: true },
        { fileName: 'missing-content.ts' },
    ])('rejects invalid arguments %j', async input => {
        await expect(prepareCreate('id', input, root)).rejects.toThrow();
    });
});

function approve({ toolCallId, fingerprint }: PendingApproval): ApprovalDecision {
    return { toolCallId, fingerprint, decision: 'approved' };
}

describe('validateApprovalResponse', () => {
    const a = snapshot('call_1', 'a.ts');
    const b = snapshot('call_2', 'b.ts');
    const request: ApprovalRequest = {
        requestId: 'req_1', taskId: 'task_1', pendingApprovalList: [a, b],
    };
    const yes = approve(a);
    const no: ApprovalDecision = {
        toolCallId: b.toolCallId, fingerprint: b.fingerprint,
        decision: 'rejected', reason: '不需要该文件',
    };
    const response: ApprovalResponse = {
        requestId: request.requestId, taskId: request.taskId, decisions: [yes, no],
    };

    it('matches unordered mixed decisions by ID and preserves the request', () => {
        const before = structuredClone(request);
        const result = validateApprovalResponse(request, { ...response, decisions: [no, yes] });
        expect(result).toEqual({ call_1: yes, call_2: no });
        expect(request).toEqual(before);
    });

    it('rejects duplicate IDs in the request even if the last snapshot matches', () => {
        const duplicate = snapshot(a.toolCallId, 'other.ts');
        expect(() => validateApprovalResponse({
            ...request, pendingApprovalList: [duplicate, a, b],
        }, response)).toThrow(/duplicate pending/i);
    });

    it('rejects a late fingerprint mismatch without consuming earlier approvals', () => {
        const bad = { ...approve(b), fingerprint: a.fingerprint };
        expect(() => validateApprovalResponse(request, {
            ...response, decisions: [yes, bad],
        })).toThrow(/fingerprint/i);
        expect(validateApprovalResponse(request, response)).toEqual({ call_1: yes, call_2: no });
    });

    it.each([
        ['wrong request', { requestId: 'old' }],
        ['wrong task', { taskId: 'other' }],
        ['unknown ID', { decisions: [yes, approve(snapshot('unknown'))] }],
        ['duplicate ID', { decisions: [yes, no, yes] }],
        ['missing decision', { decisions: [yes] }],
        ['mismatched rejection fingerprint', { decisions: [yes, { ...no, fingerprint: a.fingerprint }] }],
        ['empty batch', { decisions: [] }],
        ['invalid action', { decisions: [{ ...yes, decision: 'allow' }, no] }],
        ['replacement arguments', { decisions: [{ ...yes, args }, no] }],
        ['extra response field', { absolutePath: '/tmp/other.ts' }],
        ['reason on approval', { decisions: [{ ...yes, reason: 'ok' }, no] }],
        ['blank reason', { decisions: [yes, { ...no, reason: '  ' }] }],
        ['oversized reason', { decisions: [yes, { ...no, reason: 'x'.repeat(501) }] }],
        ['invalid timestamp', { decisions: [{ ...yes, decidedAt: -1 }, no] }],
    ] as const)('rejects %s', (_, patch) => {
        expect(() => validateApprovalResponse(request, { ...response, ...patch })).toThrow();
    });

    it('rejects a null response', () => {
        expect(() => validateApprovalResponse(request, null)).toThrow();
    });

    it.each(['__proto__', 'constructor', 'toString'])('keeps %s as an own property', id => {
        const item = snapshot(id);
        const decision = approve(item);
        const result = validateApprovalResponse(
            { ...request, pendingApprovalList: [item] },
            { ...response, decisions: [decision] },
        );
        expect(Object.hasOwn(result, id)).toBe(true);
        expect(result[id]).toEqual(decision);
        expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    });
});
