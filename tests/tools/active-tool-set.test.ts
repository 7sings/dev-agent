import { describe, expect, it } from 'vitest';
import { ActiveToolSet } from '../../src/tools/active-tool-set';

describe('ActiveToolSet', () => {
    it('starts empty by default', () => {
        const active = new ActiveToolSet();

        expect(active.list()).toEqual([]);
        expect(active.has('read_file')).toBe(false);
    });

    it('initializes with provided names', () => {
        const active = new ActiveToolSet([
            'search_tools',
            'read_file',
        ]);

        expect(active.list()).toEqual([
            'search_tools',
            'read_file',
        ]);
    });

    it('deduplicates initial names', () => {
        const active = new ActiveToolSet([
            'read_file',
            'read_file',
        ]);

        expect(active.list()).toEqual(['read_file']);
    });

    it('activates multiple tools', () => {
        const active = new ActiveToolSet();

        active.activate(['read_file', 'search_code']);

        expect(active.has('read_file')).toBe(true);
        expect(active.has('search_code')).toBe(true);
    });

    it('preserves previously activated tools', () => {
        const active = new ActiveToolSet(['search_tools']);

        active.activate(['read_file']);

        expect(active.list()).toEqual([
            'search_tools',
            'read_file',
        ]);
    });

    it('deduplicates repeated activations', () => {
        const active = new ActiveToolSet(['read_file']);

        active.activate([
            'read_file',
            'search_code',
            'search_code',
        ]);

        expect(active.list()).toEqual([
            'read_file',
            'search_code',
        ]);
    });

    it('preserves insertion order', () => {
        const active = new ActiveToolSet(['search_tools']);

        active.activate(['browser_click', 'read_file']);
        active.activate(['search_tools', 'browser_snapshot']);

        expect(active.list()).toEqual([
            'search_tools',
            'browser_click',
            'read_file',
            'browser_snapshot',
        ]);
    });

    it('supports empty activation', () => {
        const active = new ActiveToolSet(['read_file']);

        active.activate([]);

        expect(active.list()).toEqual(['read_file']);
    });

    it('returns false for inactive tools', () => {
        const active = new ActiveToolSet(['read_file']);

        expect(active.has('browser_click')).toBe(false);
    });

    it('isolates constructor input mutations', () => {
        const names = ['read_file'];
        const active = new ActiveToolSet(names);

        names.push('browser_click');

        expect(active.list()).toEqual(['read_file']);
    });

    it('isolates activation input mutations', () => {
        const active = new ActiveToolSet();
        const names = ['read_file'];

        active.activate(names);

        names.push('browser_click');

        expect(active.list()).toEqual(['read_file']);
    });

    it('returns independent arrays', () => {
        const active = new ActiveToolSet(['read_file']);

        const first = active.list();
        const second = active.list();

        expect(first).not.toBe(second);

        first.push('browser_click');
        second.pop();

        expect(active.list()).toEqual(['read_file']);
    });

    it('isolates state between instances', () => {
        const first = new ActiveToolSet(['search_tools']);
        const second = new ActiveToolSet(['search_tools']);

        first.activate(['browser_click']);

        expect(first.has('browser_click')).toBe(true);
        expect(second.has('browser_click')).toBe(false);
    });

    it('preserves previously captured snapshots', () => {
        const active = new ActiveToolSet(['search_tools']);

        const snapshot = active.list();

        active.activate(['browser_click']);

        expect(snapshot).toEqual(['search_tools']);
        expect(active.list()).toEqual([
            'search_tools',
            'browser_click',
        ]);
    });
});