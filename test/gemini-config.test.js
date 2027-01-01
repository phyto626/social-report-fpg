const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const axios = require('axios');
const FacebookAPI = require('../src/fb-api');

test('產報前的 Gemini 設定與實際分析步驟一致，前端及網址不會收到金鑰', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-test-'));
  const original = process.env;
  process.env = { ...original, OUTPUT_DIR: dir, VERCEL: '0', EXPORT_EXCEL: 'false',
    FPG_PAGE_ID: 'demo', FPG_ACCESS_TOKEN: 'demo', GEMINI_API_KEY: '' };
  t.after(() => {
    process.env = original;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  t.mock.method(FacebookAPI.prototype, 'fetchAllData', async (startDate, endDate) => ({
    pageInfo: { followersCount: 123 }, startDate, endDate,
    posts: [1, 2, 3].map(i => ({
      id: String(i), message: '範例貼文' + i, createdTime: startDate + 'T08:00:00Z',
      reach: 100, totalEngagement: i, comments: 1, engagementRate: i / 100,
      commentsList: [{ message: '請問如何使用' + i }],
    })),
  }));
  const key = 'private-test-value';
  const post = t.mock.method(axios, 'post', async () => {
    const text = JSON.stringify({ categories: [{ category: '使用方式', percentage: 100 }],
      insights: [{ title: '提供步驟' }] });
    return { data: { candidates: [{ content: { parts: [{ text }] } }] } };
  });
  const server = require('../server').listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port;
  const config = async () => {
    const res = await fetch(root + '/api/brands');
    const data = await res.json();
    assert.ok(!JSON.stringify(data).includes(key));
    return data.geminiConfigured;
  };
  const generate = async () => {
    const res = await fetch(root + '/api/generate', {
      method: 'POST', headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' },
      body: JSON.stringify({ brand: 'fpg', startDate: '2026-03-01', endDate: '2026-03-31' }),
    });
    const body = await res.text();
    assert.ok(!body.includes(key));
    const events = body.trim().split('\n').map(s => JSON.parse(s));
    assert.equal(events.at(-1).success, true);
    return { steps: events.map(e => e.step).filter(Boolean), gaps: events.at(-1).aiGaps };
  };

  delete process.env.GEMINI_API_KEY;
  assert.equal(await config(), false);
  process.env.GEMINI_API_KEY = '   ';
  assert.equal(await config(), false);
  const missing = await generate();
  assert.deepEqual(missing.steps, ['fetch', 'previous', 'files']);
  assert.match(missing.gaps[0], /GEMINI_API_KEY/);
  assert.equal(post.mock.callCount(), 0);

  process.env.GEMINI_API_KEY = ' ' + key + '\n';
  assert.equal(await config(), true);
  const enabled = await generate();
  assert.deepEqual(enabled.steps, ['fetch', 'previous', 'comments', 'insights', 'files']);
  assert.deepEqual(enabled.gaps, []);
  assert.equal(post.mock.callCount(), 2);
  for (const { arguments: [url, , options] } of post.mock.calls) {
    assert.equal(new URL(url).search, '');
    assert.equal(options.headers['x-goog-api-key'], key);
  }

  // 已設定但請求遭拒時，不能誤報缺少設定，也不能把憑證寫進日誌。
  const errors = t.mock.method(console, 'error', () => {});
  post.mock.mockImplementation(async () => {
    throw Object.assign(new Error(key), { response: { status: 403, data: { detail: key } } });
  });
  const denied = await generate();
  assert.equal(denied.gaps.length, 2);
  for (const gap of denied.gaps) assert.match(gap, /分析失敗/);
  assert.ok(errors.mock.callCount() >= 2);
  for (const call of errors.mock.calls) assert.ok(!JSON.stringify(call.arguments).includes(key));
});
