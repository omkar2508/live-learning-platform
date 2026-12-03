import { describe, expect, it } from 'vitest';
import { addDays, isoWeekday, utcToZoned, zonedTimeToUtc } from '../src/utils/time.js';

describe('time-zone conversion', () => {
  it('converts local wall-clock times to UTC', () => {
    expect(zonedTimeToUtc('2026-12-01', '17:00', 'Asia/Kolkata').toISOString()).toBe('2026-12-01T11:30:00.000Z');
    expect(zonedTimeToUtc('2026-12-01', '00:15', 'Asia/Kolkata').toISOString()).toBe('2026-11-30T18:45:00.000Z');
  });

  it('keeps the local time across a DST change (America/New_York)', () => {
    // EST (UTC-5) before 8 March 2026, EDT (UTC-4) after.
    expect(zonedTimeToUtc('2026-03-02', '18:00', 'America/New_York').toISOString()).toBe('2026-03-02T23:00:00.000Z');
    expect(zonedTimeToUtc('2026-03-09', '18:00', 'America/New_York').toISOString()).toBe('2026-03-09T22:00:00.000Z');
    // Autumn: EDT -> EST on 1 November 2026.
    expect(zonedTimeToUtc('2026-10-26', '18:00', 'America/New_York').toISOString()).toBe('2026-10-26T22:00:00.000Z');
    expect(zonedTimeToUtc('2026-11-02', '18:00', 'America/New_York').toISOString()).toBe('2026-11-02T23:00:00.000Z');
  });

  it('round-trips and computes weekdays', () => {
    const instant = zonedTimeToUtc('2026-07-15', '09:30', 'Europe/London');
    expect(utcToZoned(instant, 'Europe/London')).toEqual({ date: '2026-07-15', time: '09:30', weekday: 3 });
    expect(isoWeekday('2026-11-29')).toBe(7); // Sunday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});
