const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const axios = require('axios');
const FacebookAPI = require('../src/fb-api');
const { cacheFileName } = require('../src/analysis-cache');

const period = { brand: 'fpg', startDate: '2026-12-01', endDate: '2026-12-31' };
const reply = value => ({ data: { candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] } });

test('48 則留言篩出 25 則，失敗後可單獨重試，保留既有內容洞察', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comment-test-'));
  const original = process.env;
  process.env = { ...original, OUTPUT_DIR: dir, VERCEL: '0', EXPORT_EXCEL: 'false',
    FPG_PAGE_ID: 'demo', FPG_ACCESS_TOKEN: 'demo', GEMINI_API_KEY: 'test' };
  t.after(() => {
    process.env = original;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const posts = Array.from({ length: 16 }, (_, i) => ({
    id: String(i), message: '測試貼文' + i, createdTime: period.startDate + 'T08:00:00Z',
    reach: 100, totalEngagement: 4, comments: 3, engagementRate: 0.04,
    commentsList: Array.from({ length: 3 }, (_, j) => {
      const id = i * 3 + j;
      return id < 25 ? { message: '請問補充方式' + id, from: { name: '讀者姓名' } }
        : id < 35 ? { message: '品牌回覆', from: { name: '台塑便利家' } } : { message: '✨✨✨' };
    }),
  }));
  const facebook = t.mock.method(FacebookAPI.prototype, 'fetchAllData', async (startDate, endDate) => ({
    pageInfo: { followersCount: 123 }, startDate, endDate, posts,
  }));
  const post = t.mock.method(axios, 'post', async (_, body) => {
    if (body.generationConfig.responseSchema.properties.categories) throw Object.assign(new Error(), { code: 'ECONNABORTED' });
    return reply({ insights: [{ label: '教學', title: '原本的內容洞察', actionTips: ['示範補充'], samplePostNumbers: [1], isNew: false }] });
  });
  const server = require('../server').listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port;
  const generate = async more => {
    const res = await fetch(root + '/api/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...period, ...more }),
    });
    return res.json();
  };
  const first = await generate();
  assert.equal(first.success, true);
  assert.match(first.aiGaps[0], /逾時/);
  assert.ok(first.retryCommentsFor);
  const file = path.join(dir, cacheFileName(period.brand, period.startDate, period.endDate, 'analysis'));
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const html = () => fs.readFileSync(path.join(dir, decodeURIComponent(first.reportUrl.split('/').pop())), 'utf8');
  const before = read();
  const beforeHtml = html();
  assert.equal(before.commentInsights.totalRaw, 48);
  assert.equal(before.commentInsights.totalValid, 25);
  assert.match(beforeHtml, /25 則有效留言/);
  const retry = { retryCommentsFor: first.retryCommentsFor, selectedSections: { insights: false } };
  const stale = await generate({ retryCommentsFor: 'older' });
  assert.equal(stale.success, false);
  assert.equal(post.mock.callCount(), 2);
  assert.equal((await generate(retry)).success, false);
  assert.deepEqual(read(), before);
  assert.equal(html(), beforeHtml);

  const ok = reply({
    categories: [{ category: '補充方式', percentage: 100, representativeIds: [1, 25, 26], suggestion: '示範操作步驟' }],
    summary: '讀者想了解操作步驟。',
  });
  post.mock.mockImplementation(async () => {
    fs.writeFileSync(file, JSON.stringify({ ...before, fetchedAt: 'newer' }));
    return ok;
  });
  assert.equal((await generate(retry)).success, false);
  assert.equal(read().fetchedAt, 'newer');
  assert.equal(html(), beforeHtml);
  fs.writeFileSync(file, JSON.stringify(before));

  post.mock.mockImplementation(async () => ok);
  const repaired = await generate(retry);
  assert.equal(repaired.success, true);
  assert.equal(repaired.retryCommentsFor, null);
  assert.deepEqual(repaired.aiGaps, []);
  const after = read();
  assert.deepEqual(after, { ...before, commentInsights: after.commentInsights });
  assert.equal(after.commentInsights.source, 'gemini');
  assert.deepEqual(after.commentInsights.categories[0].representativeComments, ['請問補充方式0', '請問補充方式24']);
  assert.match(html(), /由 AI 分類 25 則有效留言/);
  assert.match(html(), /原本的內容洞察/);
  assert.match(html(), /<blockquote>「請問補充方式24」/);
  const prompt = post.mock.calls.at(-1).arguments[1].contents[0].parts[0].text;
  assert.doesNotMatch(prompt, /品牌回覆|讀者姓名|✨|測試貼文/);
  assert.equal((await generate(retry)).success, false);
  assert.equal(facebook.mock.callCount(), 2);
  assert.equal(post.mock.callCount(), 5);
});
