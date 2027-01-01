const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const axios = require('axios');
const FacebookAPI = require('../src/fb-api');
const { cacheFileName } = require('../src/analysis-cache');
const { analyzeInsights } = require('../src/insight-analyzer');

const period = { brand: 'fpg', startDate: '2026-12-01', endDate: '2026-12-31' };
const posts = [1, 2, 3, 4].map(i => ({
  id: 'private-id-' + i, message: '貼文摘要' + i, createdTime: period.startDate + 'T08:00:00Z',
  permalink: 'https://example.org/post/' + i, reach: 100, totalEngagement: i, engagementRate: i / 100,
  comments: 1, commentsList: [{ message: '讀者留言' + i }],
}));
const insight = { label: '示範', title: '拆解補充流程', actionTips: ['標明步驟'], samplePostNumbers: [1], isNew: false };
const reply = value => ({ data: { candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] } });

test('ECOCO 內容洞察只引用高表現貼文，缺乏資料時跳過，無有效引用或欄位時標示失敗', async t => {
  const analyze = (input = posts) => analyzeInsights(input, 'ECOCO', 'ecoco', { geminiApiKey: 'demo' });
  const post = t.mock.method(axios, 'post', async () => reply({ insights: [insight] }));
  assert.equal(await analyze(posts.slice(0, 2)), null);
  assert.equal(post.mock.callCount(), 0);
  for (const override of [{ samplePostNumbers: [3, 0, '1'] }, { label: ' ' }, { actionTips: [123] }, { title: '' }]) {
    post.mock.mockImplementation(async () => reply({ insights: [{ ...insight, ...override }] }));
    assert.equal((await analyze()).source, 'error');
  }
  post.mock.mockImplementation(async () => reply({ insights: [{ ...insight, samplePostNumbers: [2, 2, 3, 1] }] }));
  const result = await analyze();
  assert.deepEqual(result.insights[0].samplePostIds, ['private-id-3', 'private-id-4']);
  const prompt = post.mock.calls.at(-1).arguments[1].contents[0].parts[0].text;
  assert.match(prompt, /ECOCO.*回收/);
  assert.doesNotMatch(prompt, /private-id|example.org|讀者留言/);
  assert.equal(posts[0].id, 'private-id-1');
});

test('單獨重試內容洞察，保留留言與數據，拒絕無效結果、過期及重複重試', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'insight-test-'));
  const original = process.env;
  process.env = { ...original, OUTPUT_DIR: dir, VERCEL: '0', EXPORT_EXCEL: 'false',
    FPG_PAGE_ID: 'demo', FPG_ACCESS_TOKEN: 'demo', GEMINI_API_KEY: 'test' };
  t.after(() => {
    process.env = original;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const facebook = t.mock.method(FacebookAPI.prototype, 'fetchAllData', async (startDate, endDate) => ({
    pageInfo: { followersCount: 123 }, startDate, endDate, posts,
  }));
  const post = t.mock.method(axios, 'post', async (_, body) => {
    if (body.generationConfig.responseSchema.properties.insights) throw Object.assign(new Error(), { code: 'ETIMEDOUT' });
    return reply({ categories: [{ category: '補充方式', percentage: 100, representativeIds: [2] }], summary: '留言摘要' });
  });
  const server = require('../server').listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const generate = async more => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...period, ...more }),
    });
    return res.json();
  };
  const first = await generate();
  assert.equal(first.success, true);
  assert.equal(first.retryCommentsFor, null);
  assert.ok(first.retryInsightsFor);
  assert.match(first.aiGaps[0], /逾時/);
  const file = path.join(dir, cacheFileName(period.brand, period.startDate, period.endDate, 'analysis'));
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const html = () => fs.readFileSync(path.join(dir, decodeURIComponent(first.reportUrl.split('/').pop())), 'utf8');
  const before = read();
  const beforeHtml = html();
  assert.equal(before.commentInsights.source, 'gemini');
  assert.equal(before.aiInsights.source, 'error');
  const retry = { retryInsightsFor: first.retryInsightsFor, selectedSections: { comments: false }, posts: [] };
  assert.equal((await generate({ retryInsightsFor: 'old' })).success, false);
  assert.equal((await generate({ ...retry, retryCommentsFor: first.retryInsightsFor })).success, false);
  assert.equal(post.mock.callCount(), 2);

  post.mock.mockImplementation(async () => reply({ insights: [{ ...insight, samplePostNumbers: [4] }] }));
  assert.match((await generate(retry)).message, /原報告未變更/);
  assert.deepEqual(read(), before);
  assert.equal(html(), beforeHtml);

  post.mock.mockImplementation(async () => {
    fs.writeFileSync(file, JSON.stringify({ ...before, fetchedAt: 'newer' }));
    return reply({ insights: [insight] });
  });
  assert.equal((await generate(retry)).success, false);
  assert.equal(read().fetchedAt, 'newer');
  assert.equal(html(), beforeHtml);
  fs.writeFileSync(file, JSON.stringify(before));

  post.mock.mockImplementation(async () => reply({ insights: [insight] }));
  const repaired = await generate(retry);
  assert.equal(repaired.success, true);
  assert.equal(repaired.retryInsightsFor, null);
  assert.deepEqual(repaired.aiGaps, []);
  const after = read();
  assert.deepEqual(after, { ...before, aiInsights: after.aiInsights });
  assert.deepEqual(after.aiInsights.insights[0].samplePostIds, ['private-id-4']);
  assert.match(html(), /參考貼文：<a href="https:\/\/example.org\/post\/4"/);
  assert.match(html(), /讀者留言2/);
  assert.match(html(), /拆解補充流程/);
  assert.equal((await generate(retry)).success, false);
  assert.equal(facebook.mock.callCount(), 2);
  assert.equal(post.mock.callCount(), 5);
  for (const { arguments: [, body, config] } of post.mock.calls.slice(2)) {
    assert.ok(body.generationConfig.responseSchema.properties.insights);
    assert.doesNotMatch(body.contents[0].parts[0].text, /讀者留言/);
    assert.ok(config.timeout > 135000 && config.timeout <= 210000);
  }
});
