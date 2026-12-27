import { describe, expect, it } from 'vitest';
import { applyExactEdit } from '../../src/utils/apply-exact-edit.js';

describe('applyExactEdit', () => {
    it.each([
        ['empty search', 'abc', '', 'X', /empty/i],
        ['no change', 'abc', 'b', 'b', /identical|no change/i],
        ['missing text', 'abc', 'B', 'X', /not found|no match/i],
        ['empty file', '', 'a', 'X', /not found|no match/i],
        ['separate matches', 'a-b-a', 'a', 'X', /multiple|ambiguous/i],
        ['overlapping matches', 'aaa', 'aa', 'X', /multiple|ambiguous/i],
    ] as const)('rejects %s', (_, original, oldString, newString, reason) => {
        expect(() => applyExactEdit(original, oldString, newString)).toThrow(reason);
    });

    it.each([
        ['start', 'abc', 'ab', 'X', 'Xc'],
        ['end', 'abc', 'bc', 'X', 'aX'],
        ['delete a span', 'abc', 'b', '', 'ac'],
        ['delete all', 'abc', 'abc', '', ''],
        ['literal search', 'a.*b', '.*', '+', 'a+b'],
        ['whitespace only', 'a  b', '  ', '\t', 'a\tb'],
        ['multiline CRLF', '\tA\r\nB\r\n  C ', 'A\r\nB', 'D', '\tD\r\n  C '],
        ['Unicode', '前😀中🦆后', '😀中', '文', '前文🦆后'],
    ] as const)('handles %s', (_, original, oldString, newString, expected) => {
        expect(applyExactEdit(original, oldString, newString)).toBe(expected);
    });

    it('inserts replacement tokens literally', () => {
        const replacement = "$& $$ $' $` $1";
        expect(applyExactEdit('aXb', 'X', replacement)).toBe('a' + replacement + 'b');
    });
});
