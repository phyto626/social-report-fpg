const test = require('node:test');
const assert = require('node:assert/strict');
const { describe } = require('../public/trend-insights');

const labels = ['2026/01', '2026/02', '2026/03', '2026/04', '2026/05', '2026/06', '2026/07', '2026/08', '2026/09', '2026/10', '2026/11', '2026/12'];
const months = labels.map(label => ({ label, inProgress: label === '2026/12' }));
const ok = (reach, engagement = 1.5) => ({ status: 'ok', reach, engagement });
const build = (current, key = 'reach') => [
  ...Array(6).fill(ok(50000)),
  ...current.map(v => (typeof v === 'object' ? v : key === 'reach' ? ok(v) : ok(50000, v))),
];
const say = (points, metric = 'reach') => {
  const r = describe(months, points, 6, metric);
  return r.lead + r.key + r.tail;
};

test('講最近一個完整月份，不拿進行中的 12 月下結論', () => {
  const r = describe(months, build([54000, 53900, 52800, 64076, 39789, 100]), 6, 'reach');
  assert.equal(r.lead + r.key + r.tail, '11 月觸及 39,789，比 10 月少 38%，是近 5 個月最大跌幅。');
  assert.equal(r.key, '比 10 月少 38%');
  assert.equal(labels[r.index], '2026/11');
});

test('不是最大變化、但是最低點', () => {
  assert.equal(say(build([90000, 50000, 48000, 45000, 43000, 0])), '11 月觸及 43,000，比 10 月少 4.4%，是近 5 個月最低。');
});

test('既非極值就不多說', () => {
  assert.equal(say(build([90000, 40000, 80000, 60000, 65000, 0])), '11 月觸及 65,000，比 10 月多 8.3%。');
});

test('變化不到 1% 視為持平', () => {
  assert.equal(say(build([1000, 2000, 3000, 50000, 50200, 0])), '11 月觸及 50,200，與 10 月大致持平。');
});

test('互動率用百分點', () => {
  assert.equal(say(build([1.5, 1.5, 1.4, 1.2, 1.8, 0], 'engagement'), 'engagement'), '11 月互動率 1.8%，比 10 月高 0.6 個百分點，是近 5 個月最大漲幅。');
});

test('資料沒到齊就不下結論', () => {
  const cur = [54000, 53900, 52800, 64076, 39789, 100];
  assert.equal(describe(months, build([...cur.slice(0, 4), { status: 'pending' }, 0]), 6, 'reach').state, 'pending');
  assert.equal(say(build([...cur.slice(0, 3), { status: 'error' }, 39789, 0])), '10 月抓取失敗，暫時無法比較。');
  assert.equal(say(build([...cur.slice(0, 4), { status: 'partial', reach: 1, engagement: 1 }, 0])), '11 月有貼文缺觸及數，暫不下結論。');
  // 較早的月份缺資料：仍可比上月，但不宣稱「最大」
  assert.equal(say(build([{ status: 'error' }, 53900, 52800, 64076, 39789, 0])), '11 月觸及 39,789，比 10 月少 38%。');
});

test('上個月沒有觸及時，不算百分比', () => {
  assert.equal(say(build([1, 2, 3, 0, 5000, 0])), '11 月觸及 5,000，10 月沒有觸及數據可比較。');
});
