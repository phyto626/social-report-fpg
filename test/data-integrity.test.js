const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dayStart, dayEnd, todayYMD, recentMonths } = require('../src/period-utils');
const { isUsable, cacheFileName, summarizeComparison } = require('../src/analysis-cache');
const { groupReports } = require('../src/report-library');
const { exportToExcel } = require('../src/excel-export');

const analysis = (fetchedAt, { posts = 10, zero = 0, reach = 5000 } = {}) => ({
  fetchedAt, kpi: { totalPosts: posts, totalReach: reach }, dataQuality: { zeroReachCount: zero },
});

test('日期邊界固定為台灣時間，與主機時區無關', () => {
  assert.equal(dayStart('2026-11-01').toISOString(), '2026-10-31T16:00:00.000Z');
  assert.equal(dayEnd('2026-11-30').toISOString(), '2026-11-30T15:59:59.000Z');
  assert.equal(todayYMD(new Date('2026-11-30T16:30:00Z')), '2026-12-01');
});

test('recentMonths 標出尚未結束的月份', () => {
  const months = recentMonths(3, new Date('2027-01-05T04:00:00Z'));
  assert.deepEqual(months.map(m => m.label), ['2026/11', '2026/12', '2027/01']);
  assert.deepEqual(months.map(m => m.inProgress), [false, false, true]);
  assert.equal(months[1].end, '2026-12-31');
});

test('月中抓的當月快取，過一小時就失效', () => {
  const a = analysis('2026-12-05T04:00:00Z');
  assert.equal(isUsable(a, 0, '2026-12-31', Date.parse('2026-12-05T04:30:00Z')), true);
  assert.equal(isUsable(a, 0, '2026-12-31', Date.parse('2027-02-01T04:00:00Z')), false);
});

test('月份結束後抓的快取永久有效；觸及缺漏過多的除外', () => {
  const later = Date.parse('2027-06-01T00:00:00Z');
  assert.equal(isUsable(analysis('2027-01-02T00:00:00Z'), 0, '2026-12-31', later), true);
  assert.equal(isUsable(analysis('2027-01-02T00:00:00Z', { zero: 4 }), 0, '2026-12-31', later), false);
});

test('舊版快取沒有 fetchedAt，改看檔案時間', () => {
  const later = Date.parse('2027-06-01T00:00:00Z');
  assert.equal(isUsable(analysis(undefined), Date.parse('2026-12-05T00:00:00Z'), '2026-12-31', later), false);
  assert.equal(isUsable(analysis(undefined), Date.parse('2027-01-02T00:00:00Z'), '2026-12-31', later), true);
});

test('不同月份的 Excel 檔名不同', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'excel-'));
  const base = { pageInfo: { name: '台塑便利家', followersCount: 1 }, posts: [] };
  const a = await exportToExcel({ ...base, startDate: '2026-10-01', endDate: '2026-10-31' }, dir);
  const b = await exportToExcel({ ...base, startDate: '2026-11-01', endDate: '2026-11-30' }, dir);
  assert.equal(path.basename(a), '台塑便利家_2026-10-01_to_2026-10-31_貼文數據.xlsx');
  assert.notEqual(a, b);
  fs.rmSync(dir, { recursive: true });
});

test('歷史報告依品牌與期間分組', () => {
  const f = (name, time) => ({ name, url: '/x', time });
  const { groups, others } = groupReports([
    f('台塑便利家_2026-10-01_to_2026-10-31_社群成果分析報告.html', 10),
    f('台塑便利家_2026-11-01_to_2026-11-30_社群成果分析報告.html', 20),
    f('台塑便利家_2026-11-01_to_2026-11-30_貼文數據.xlsx', 21),
    f('台塑便利家_2026-11-01_to_2026-11-30_簡報報告.pptx', 5),
    f('台塑便利家_undefined-undefined_貼文數據.xlsx', 30),
    f(cacheFileName('fpg', '2026-11-01', '2026-11-30', 'analysis'), 20),
  ], [{ key: 'fpg', name: '台塑便利家' }]);
  assert.deepEqual(groups.map(g => g.startDate), ['2026-11-01', '2026-10-01']);
  assert.equal(groups[0].canRebuild, true);
  assert.ok(groups[0].files.excel);
  assert.equal(groups[0].files.pptx, null, '比報告舊的簡報要重新補產');
  assert.equal(groups[1].canRebuild, false);
  assert.equal(others.length, 1);
});

test('不能公平比較時，不給增減百分比並說明原因', () => {
  const make = (opts, reachDeltaPct = -60) => ({
    ...analysis('2026-12-01T00:00:00Z', opts), prevPeriod: { type: 'month', label: '10月', reachDeltaPct },
  });
  const after = Date.parse('2026-12-02T00:00:00Z');
  const check = (a, now = after) => {
    const { reachDeltaPct, blockedBy } = summarizeComparison(a, '2026-11-30', now);
    return [reachDeltaPct, blockedBy];
  };
  assert.deepEqual(check(make({})), [-60, null]);
  assert.deepEqual(check(make({}), Date.parse('2026-11-20T00:00:00Z')), [null, 'in-progress']);
  assert.deepEqual(check(make({ posts: 10, zero: 6 })), [null, 'current']);
  assert.deepEqual(check(make({}, null)), [null, 'previous']);
});
