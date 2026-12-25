const test = require('node:test');
const assert = require('node:assert/strict');
const { weeklyBreakdown } = require('../src/weekly-breakdown');
const { change, describe } = require('../public/compare-summary');

const post = (createdTime, reach = 1000, totalEngagement = 20) => ({ createdTime, reach, totalEngagement });
const LATER = new Date('2027-03-01T00:00:00Z');

test('11 月第 5 週只有 2 天；沒發文時留空，不畫成 0', () => {
  const weeks = weeklyBreakdown([post('2026-11-02T04:00:00Z')], '2026-11-01', '2026-11-30', LATER);
  assert.deepEqual(weeks.map(w => w.days), [7, 7, 7, 7, 2]);
  assert.deepEqual(weeks.map(w => w.isPartial), [false, false, false, false, true]);
  assert.equal(weeks[4].reach, null);
  assert.equal(weeks[1].reach, 0, '完整的一週沒發文，觸及就是 0');
  assert.equal(weeks[1].engagement, null, '沒有觸及就沒有互動率');
  assert.deepEqual([weeks[0].reach, weeks[0].engagement], [1000, 2]);
});

test('不滿 7 天但有發文時保留數字，並標示不完整', () => {
  const [, , , , last] = weeklyBreakdown([post('2026-11-30T15:00:00Z', 500)], '2026-11-01', '2026-11-30', LATER);
  assert.deepEqual([last.reach, last.posts, last.isPartial], [500, 1, true]);
});

test('每週以台灣時間切分', () => {
  // 台灣 11/8 00:30，屬於第 2 週；UTC 還是 11/7
  const weeks = weeklyBreakdown([post('2026-11-07T16:30:00Z')], '2026-11-01', '2026-11-30', LATER);
  assert.deepEqual(weeks.map(w => w.posts), [0, 1, 0, 0, 0]);
});

test('進行中的期間：天數只算到今天，還沒到的週留空', () => {
  const now = new Date('2026-12-10T04:00:00Z');
  const weeks = weeklyBreakdown([post('2026-12-09T04:00:00Z')], '2026-12-01', '2026-12-31', now);
  assert.deepEqual(weeks.map(w => w.days), [7, 3, 0, 0, 0]);
  assert.deepEqual(weeks.map(w => w.inProgress), [false, true, false, false, false]);
  assert.deepEqual(weeks.map(w => w.reach), [0, 1000, null, null, null]);
});

test('增減的寫法：觸及用百分比、互動率用百分點、篇數用篇', () => {
  assert.deepEqual(change.percent(65700, 113900), { direction: 'down', amount: '42.3%' });
  assert.deepEqual(change.points(2.2, 1.4), { direction: 'up', amount: '0.8 個百分點' });
  assert.deepEqual(change.posts(20, 22), { direction: 'down', amount: '2 篇' });
  assert.equal(change.percent(500, 0).direction, 'none');
  assert.equal(change.percent(0, 0).direction, 'flat');
});

const period = (totalPosts, totalReach, avgEngagement = 1.4, extra = {}) => ({
  totalPosts, totalReach, avgEngagement,
  avgReachPerPost: totalPosts ? Math.round(totalReach / totalPosts) : 0,
  days: 30, inProgress: false, isPartialReach: false, ...extra,
});
const sentences = (a, b) => describe(a, b).lines.map(l => l.lead + l.key + l.tail);

test('摘要只寫事實，不出現重複負號，也不給套版建議', () => {
  assert.deepEqual(sentences(period(22, 113900), period(20, 65700, 2.2)), [
    '觸及 65,700，比期間 A 少 42.3%。',
    '發文 20 篇（少 2 篇），單篇平均觸及 3,285（少 36.5%），差距主要在單篇觸及，不在發文量。',
    '互動率 2.2%，比期間 A 高 0.8 個百分點。',
  ]);
});

test('觸及差距拆成發文量與單篇觸及', () => {
  const driver = (a, b) => describe(a, b).lines[1].key;
  assert.match(driver(period(20, 100000), period(10, 50000)), /主要在發文量/);
  assert.match(driver(period(20, 100000), period(20, 50000)), /差距都在單篇觸及/);
  assert.match(driver(period(20, 100000), period(30, 60000)), /發文變多，但單篇觸及掉得更多/);
  assert.match(driver(period(20, 100000), period(10, 80000)), /單篇觸及變高，但發文少了更多/);
  assert.match(driver(period(20, 100000), period(10, 120000)), /發文變少，但單篇觸及拉高了/);
  assert.match(driver(period(20, 100000), period(40, 120000)), /單篇觸及變低，靠發文量補上/);
  assert.match(driver(period(20, 100000), period(14, 50000)), /都有影響/);
});

test('沒有資料時不硬算', () => {
  assert.deepEqual(sentences(period(0, 0), period(5, 5000)), ['觸及 5,000，期間 A 沒有觸及，無法計算增減。']);
  assert.deepEqual(sentences(period(5, 5000), period(0, 0)), ['觸及 0，比期間 A 少 100.0%。']);
});

test('比較不公平時提醒', () => {
  const { notes } = describe(period(10, 9000, 1, { days: 31 }), period(4, 3000, 1, { days: 10, inProgress: true, isPartialReach: true }));
  assert.equal(notes.length, 3);
  assert.match(notes[0], /A 31 天、B 10 天/);
  assert.deepEqual(describe(period(10, 9000, 1, { days: 31 }), period(10, 9000)).notes, []);
});

test('有貼文缺觸及時，只比篇數，不對觸及和互動率下結論', () => {
  const partial = { isPartialReach: true };
  const { lines, notes, canCompareReach } = describe(period(22, 64000, 2.5, partial), period(20, 39000, 3.6));
  assert.equal(canCompareReach, false);
  assert.deepEqual(lines.map(l => l.lead + l.key), ['發文 20 篇，比期間 A 少 2 篇']);
  assert.match(notes[0], /期間 A 有部分貼文缺觸及，觸及和互動率暫不比較/);
  assert.deepEqual(sentences(period(0, 0), period(0, 0)), ['兩段期間都沒有貼文。']);
});
