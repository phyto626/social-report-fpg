const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../public/date-ranges');

const at = (s) => new Date(s); // 本機時間

test('上個月是完整的一個月，清晨也不會差一天', () => {
  assert.deepEqual(R.preset('lastMonth', at('2026-12-01T07:30:00')), { start: '2026-11-01', end: '2026-11-30' });
  assert.deepEqual(R.preset('lastMonth', at('2027-01-15T00:05:00')), { start: '2026-12-01', end: '2026-12-31' });
});

test('本月至今、上一季', () => {
  assert.deepEqual(R.preset('thisMonth', at('2026-12-10T06:00:00')), { start: '2026-12-01', end: '2026-12-10' });
  assert.deepEqual(R.preset('lastQuarter', at('2026-12-10T14:00:00')), { start: '2026-07-01', end: '2026-09-30' });
  assert.deepEqual(R.preset('lastQuarter', at('2027-02-10T14:00:00')), { start: '2026-10-01', end: '2026-12-31' });
});

test('「至今」類比較，兩邊天數相同', () => {
  const now = at('2026-12-10T14:00:00');
  assert.deepEqual(R.comparison('mom', now), {
    a: { start: '2026-11-01', end: '2026-11-10' }, b: { start: '2026-12-01', end: '2026-12-10' },
  });
  assert.deepEqual(R.comparison('yoy', now), {
    a: { start: '2025-12-01', end: '2025-12-10' }, b: { start: '2026-12-01', end: '2026-12-10' },
  });
  const q = R.comparison('qoq', now);
  assert.equal(q.a.start, '2026-07-01');
  assert.equal(q.b.start, '2026-10-01');
  assert.equal(R.dayCount(q.a.start, q.a.end), R.dayCount(q.b.start, q.b.end));
});

test('基準月較短時，停在該月最後一天', () => {
  assert.equal(R.comparison('mom', at('2027-03-31T12:00:00')).a.end, '2027-02-28');
  assert.equal(R.comparison('yoy', at('2028-02-29T12:00:00')).a.end, '2027-02-28');
  assert.equal(R.comparison('qoq', at('2027-06-30T12:00:00')).a.end, '2027-03-31');
});

test('上月 vs 前月是兩個整月', () => {
  assert.deepEqual(R.comparison('lastMonth', at('2027-01-03T12:00:00')), {
    a: { start: '2026-11-01', end: '2026-11-30' }, b: { start: '2026-12-01', end: '2026-12-31' },
  });
});

test('期間名稱', () => {
  assert.equal(R.label('2026-11-01', '2026-11-30'), '2026 年 11 月');
  assert.equal(R.label('2026-11-01', '2026-11-29'), '2026/11/01 – 2026/11/29');
});
