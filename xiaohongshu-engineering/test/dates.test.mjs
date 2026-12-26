import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, beijingDayEnd, beijingDayStart, isCalendarDate, todayInShanghai } from '../src/dates.mjs';
import { dateFilter } from '../src/ark/datacenter.mjs';

test('only days that exist are dates', () => {
    for (const d of ['2026-02-28', '2028-02-29', '2026-12-31', '2026-01-01']) assert.equal(isCalendarDate(d), true, d);
    for (const d of ['2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-1-1', '20260101']) assert.equal(isCalendarDate(d), false, d);
});

test('month arithmetic clamps to the month end like dayjs', () => {
    assert.equal(addMonths('2026-08-31', -6), '2026-02-28');
    assert.equal(addMonths('2026-05-31', -1), '2026-04-30');
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonths('2026-03-15', -6), '2025-09-15');
    assert.equal(addMonths('2026-12-31', 2), '2027-02-28');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('Beijing days and today', () => {
    assert.equal(beijingDayStart('2026-03-28'), 1774627200000);
    assert.equal(beijingDayEnd('2026-09-28'), 1790611199999);
    assert.equal(todayInShanghai(new Date('2026-09-28T16:30:00Z')), '2026-09-29');
});

test('custom data-center ranges must be real, ordered days', () => {
    assert.throws(() => dateFilter('2026-02-01..2026-02-30'), /real calendar days/);
    assert.throws(() => dateFilter('2026-09-10..2026-09-01'), /before the start/);
});

test('beijingTimeMs reads the order pages\' "YYYY-MM-DD HH:mm:ss" as Beijing time (+08:00), and nothing else', async () => {
    const { beijingTimeMs } = await import('../src/dates.mjs');
    assert.equal(beijingTimeMs('2026-09-21 12:26:11'), Date.parse('2026-09-21T12:26:11.000+08:00'));
    assert.equal(beijingTimeMs('2026-09-21 12:26:11'), Date.parse('2026-09-21T04:26:11.000Z'), 'not read as UTC');
    assert.equal(beijingTimeMs('2026-01-01 00:00:00'), Date.parse('2025-12-31T16:00:00.000Z'));
    for (const bad of ['', undefined, null, 5, '2026-09-21', '2026-09-21T12:26:11', '2026-09-21 12:26', '2026-09-21 24:00:00', '2026-09-21 12:60:00', '2026-09-21 12:00:60', '2026-02-30 10:00:00', '2026-13-01 10:00:00', ' 2026-09-21 12:26:11', '2026-09-21 12:26:11 ']) {
        assert.equal(beijingTimeMs(bad), null, String(bad));
    }
});
