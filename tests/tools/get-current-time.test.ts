import {
    describe,
    it,
    expect,
    vi,
    beforeEach,
    afterEach,
} from 'vitest';
import { z } from 'zod';
import {
    getCurrentTimeTool,
} from '../../src/tools/get-current-time.js';

describe('getCurrentTimeTool', () => {
    beforeEach(() => {
        vi.useFakeTimers();

        vi.setSystemTime(
            new Date('2026-01-01T08:00:00Z')
        );
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('should return the correct time in Shanghai', async () => {
        const result = await getCurrentTimeTool.execute({
            timezone: 'Asia/Shanghai',
        });

        expect(typeof result).toBe('string');
        expect(result).toContain('16:00:00');
    });

    it('should return the correct time in Tokyo', async () => {
        const result = await getCurrentTimeTool.execute({
            timezone: 'Asia/Tokyo',
        });

        expect(result).toContain('17:00:00');
    });

    it('should return the correct time in New York', async () => {
        const result = await getCurrentTimeTool.execute({
            timezone: 'America/New_York',
        });

        expect(result).toContain('03:00:00');
    });

    it('should return the correct UTC time', async () => {
        const result = await getCurrentTimeTool.execute({
            timezone: 'UTC',
        });

        expect(result).toContain('08:00:00');
    });

    it.each([
        null,
        undefined,
        123,
        'Asia/Shanghai',
        [],
        {},
    ])('should reject invalid arguments: %j', async (args) => {
        await expect(
            getCurrentTimeTool.execute(args)
        ).rejects.toThrow(z.ZodError);
    });

    it.each([
        123,
        null,
        undefined,
        true,
        [],
        {},
    ])('should reject non-string timezone: %j', async (timezone) => {
        await expect(
            getCurrentTimeTool.execute({ timezone })
        ).rejects.toThrow(z.ZodError);
    });

    it.each([
        'Invalid/Timezone',
        'Shenzhen',
    ])('should reject invalid timezone: %s', async (timezone) => {
        await expect(
            getCurrentTimeTool.execute({ timezone })
        ).rejects.toThrow(RangeError);
    });

    it.each([
        '',
        '   ',
        '\t\n',
    ])('should reject blank timezone: %j', async (timezone) => {
        await expect(
            getCurrentTimeTool.execute({ timezone })
        ).rejects.toThrow(z.ZodError);
    });

    it('should reject unexpected properties', async () => {
        await expect(
            getCurrentTimeTool.execute({
                timezone: 'Asia/Shanghai',
                extra: true,
            })
        ).rejects.toThrow(z.ZodError);
    });
});