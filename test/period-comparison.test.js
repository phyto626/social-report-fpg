const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const { comparePreviousReach } = require('../src/period-comparison');
const DataAnalyzer = require('../src/data-analyzer');
const ReportGenerator = require('../src/report-generator');
const PptxBuilder = require('../src/pptx-builder');

const NOVEMBER = { type: 'month', label: '11月', startDate: '2026-11-01', endDate: '2026-11-30' };
const BEFORE = { type: 'period', label: '前一期', startDate: '2026-11-06', endDate: '2026-11-30' };

/** 每篇觸及 1000 的分析結果；missing 篇沒有觸及 */
function build({ start = '2026-12-01', end = '2026-12-31', fetchedAt = '2027-01-02T04:00:00Z', posts = 10, missing = 0, prev = {}, period = NOVEMBER } = {}) {
  const list = Array.from({ length: posts }, (_, i) => ({
    id: String(i), title: `貼文 ${i}`, message: `貼文 ${i}`, createdTime: `${start}T04:00:00Z`, mediaType: '圖片', permalink: 'https://example.com',
    reach: i < missing ? 0 : 1000, reactions: 20, comments: 3, shares: 2, totalEngagement: 25, engagementRate: i < missing ? 0 : 0.025, commentsList: [],
  }));
  const data = { pageInfo: { name: '台塑便利家', followersCount: 100 }, posts: list, startDate: start, endDate: end };
  return {
    ...new DataAnalyzer(data, 'fpg').analyze(),
    fetchedAt,
    prevPeriod: { ...period, available: true, reliable: true, missingReachRatio: 0, totalReach: 20000, ...prev },
  };
}
const judge = (options) => {
  const { reachDeltaPct, blockedBy, note } = comparePreviousReach(build(options));
  return { pct: reachDeltaPct, blockedBy, note };
};

test('期間已結束、資料完整：照常計算', () => {
  assert.deepEqual(judge(), { pct: -50, blockedBy: null, note: '' });
});

test('12/25 產出整個 12 月：不拿 25 天去比整個 11 月', () => {
  assert.equal(judge({ fetchedAt: '2026-12-25T04:00:00Z' }).blockedBy, 'in-progress');
  // 台灣 12/31 凌晨 = UTC 12/30，仍是期間最後一天
  assert.equal(judge({ fetchedAt: '2026-12-30T17:00:00Z' }).blockedBy, null);
});

test('本月至今：比的是同樣天數，照常計算並註明最後一天未過完', () => {
  const toDate = { end: '2026-12-25', period: BEFORE };
  assert.deepEqual(judge({ ...toDate, fetchedAt: '2026-12-25T04:00:00Z' }), { pct: -50, blockedBy: null, note: '最後一天未過完，數字略低' });
  // 只有兩天的區間，少半天影響很大
  assert.equal(judge({ end: '2026-12-02', period: BEFORE, fetchedAt: '2026-12-02T02:00:00Z' }).blockedBy, 'in-progress');
});

test('缺觸及的貼文造成的跌幅不算數', () => {
  assert.equal(judge({ missing: 4 }).blockedBy, 'missing-reach');
  assert.equal(judge({ missing: 2 }).blockedBy, 'missing-reach', '本期多缺兩成');
  assert.equal(judge({ prev: { missingReachRatio: 0.25 } }).blockedBy, 'missing-reach', '上一期多缺，漲幅也是假的');
  assert.equal(judge({ missing: 2, prev: { missingReachRatio: 0.2 } }).blockedBy, null, '兩期缺的比例相同');
  assert.equal(judge({ missing: 2, prev: { missingReachRatio: undefined } }).blockedBy, null, '舊存檔沒有這個欄位');
});

test('上一期抓取失敗或不可靠', () => {
  for (const prev of [{ available: false, reliable: false }, { reliable: false }, { totalReach: 0 }]) {
    const result = comparePreviousReach(build({ prev }));
    assert.equal(result.blockedBy, 'previous');
    assert.equal(result.previousReach, null);
  }
  assert.equal(comparePreviousReach({ kpi: {} }), null);
});

test('HTML 與 PPTX 檔案裡的文字和判斷一致', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-'));
  const cases = [
    [build(), ['11月觸及 20,000', '▼'], ['暫不比較', '略低']],
    [build({ fetchedAt: '2026-12-25T04:00:00Z' }), ['11月觸及 20,000', '產生時期間未結束，暫不比較'], ['▼', '50.0%']],
    [build({ missing: 4 }), ['部分貼文缺觸及，暫不比較'], ['▼', '70.0%']],
    [build({ end: '2026-12-25', period: BEFORE, fetchedAt: '2026-12-25T04:00:00Z' }), ['▼', '最後一天未過完，數字略低'], ['暫不比較']],
    [build({ prev: { available: false, reliable: false } }), ['上一期資料不足，無法比較'], ['▼', '20,000']],
  ];
  for (const [i, [analysis, expected, absent]] of cases.entries()) {
    const html = new ReportGenerator(analysis).generate();
    const card = html.match(/<div class="kpi-sub">[\s\S]*?累|<div class="kpi-sub">[\s\S]*?<div class="kpi-card"/)[0];
    const file = path.join(dir, `${i}.pptx`);
    await new PptxBuilder().generate(analysis, file);
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    const slide = (await zip.file('ppt/slides/slide2.xml').async('string'));
    const slideText = [...slide.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join('\n');
    for (const [name, text] of [['HTML', card], ['PPTX', slideText]]) {
      for (const t of expected) assert.ok(text.includes(t), `${name} 案例 ${i} 應包含「${t}」：${text.slice(0, 300)}`);
      for (const t of absent) assert.ok(!text.includes(t), `${name} 案例 ${i} 不該出現「${t}」：${text.slice(0, 300)}`);
    }
  }
});
