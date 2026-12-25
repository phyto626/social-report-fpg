// 模擬線上環境：Vercel Blob 的 get() 拿不到時間時會回傳「現在」，只有 head() 的上傳時間可信
process.env.VERCEL = '1';
process.env.BLOB_READ_WRITE_TOKEN = 'test-token';

const test = require('node:test');
const assert = require('node:assert/strict');

const store = new Map(); // 路徑 → { body, uploadedAt }
let headCalls = 0;
const blobPath = require.resolve('@vercel/blob');
require.cache[blobPath] = {
  id: blobPath, filename: blobPath, loaded: true,
  exports: {
    get: async (name) => {
      const file = store.get(name);
      return file ? {
        statusCode: 200, stream: new Response(file.body).body,
        blob: { contentType: 'application/json', uploadedAt: new Date() },
      } : null;
    },
    head: async (name) => { headCalls++; return { uploadedAt: store.get(name).uploadedAt }; },
    put: async (name, body) => { store.set(name, { body, uploadedAt: new Date() }); },
  },
};
const { loadUsableAnalysis, loadReportAnalysis, saveAnalysis } = require('../src/analysis-cache');
const { todayYMD, monthRange } = require('../src/period-utils');

const [year, month] = todayYMD().split('-').map(Number);
const { start, end } = monthRange(year, month);
const analysis = (extra = {}) => ({ kpi: { totalPosts: 5, totalReach: 5000 }, dataQuality: { zeroReachCount: 0 }, ...extra });
const put = (kind, body, uploadedAt) => store.set(`artifacts/fpg_${start}_${end}_${kind}.json`, { body: JSON.stringify(body), uploadedAt });
const hoursAgo = (h) => new Date(Date.now() - h * 3600000);

test('舊版存的當月快取：以真正的上傳時間判斷，過期就重抓', async () => {
  put('analysis', analysis(), hoursAgo(5));
  assert.equal(await loadUsableAnalysis('', 'fpg', start, end), null);
  put('analysis', analysis(), hoursAgo(0.5));
  assert.ok(await loadUsableAnalysis('', 'fpg', start, end), '一小時內仍可暫用');
});

test('補產簡報時，舊存檔帶回真正的抓取時間', async () => {
  const uploadedAt = hoursAgo(30);
  put('analysis', analysis(), uploadedAt);
  const loaded = await loadReportAnalysis('', 'fpg', start, end);
  assert.equal(loaded.fetchedAt, uploadedAt.toISOString());
});

test('新版快取已記錄抓取時間，不必多查一次', async () => {
  store.clear();
  headCalls = 0;
  await saveAnalysis('', 'fpg', start, end, analysis({ fetchedAt: new Date().toISOString() }), 'metrics');
  assert.ok(await loadUsableAnalysis('', 'fpg', start, end));
  assert.equal(headCalls, 0);
});
