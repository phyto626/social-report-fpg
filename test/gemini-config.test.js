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
      insights: [{ label: '教學', title: '提供步驟', actionTips: ['說明步驟'], samplePostNumbers: [1], isNew: false }] });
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
  const generate = async (selectedSections) => {
    const res = await fetch(root + '/api/generate', {
      method: 'POST', headers: { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' },
      body: JSON.stringify({ brand: 'fpg', selectedSections, startDate: '2026-03-01', endDate: '2026-03-31' }),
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
  for (const { arguments: [url, body, options] } of post.mock.calls) {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent');
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL');
    const isComment = body.contents[0].parts[0].text.includes('請問如何使用1');
    assert.ok(options.timeout > 0 && options.timeout <= (isComment ? 135000 : 90000));
    const schema = body.generationConfig.responseSchema;
    assert.deepEqual(schema.required, isComment ? ['categories', 'summary'] : ['insights']);
    if (!isComment) assert.equal(schema.properties.insights.items.properties.samplePostNumbers.items.type, 'INTEGER');
    assert.equal(body.tools, undefined);
    assert.equal(options.headers['x-goog-api-key'], key);
  }

  // 快速摘要不耗用額度，自訂章節只傳送該項分析所需的文字。
  const quick = await generate({ comments: false, insights: false });
  assert.deepEqual(quick.steps, ['fetch', 'previous', 'files']);
  assert.deepEqual(quick.gaps, []);
  assert.equal(post.mock.callCount(), 2);
  for (const section of ['comments', 'insights']) {
    const selected = await generate({ comments: false, insights: false, [section]: true });
    assert.deepEqual(selected.steps, ['fetch', 'previous', section, 'files']);
    assert.deepEqual(selected.gaps, []);
    const prompt = post.mock.calls.at(-1).arguments[1].contents[0].parts[0].text;
    assert.equal(prompt.includes('請問如何使用1'), section === 'comments');
    assert.equal(prompt.includes('範例貼文1'), section === 'insights');
  }
  assert.equal(post.mock.callCount(), 4);

  // 已設定但請求遭拒時，不能誤報缺少設定，也不能把憑證寫進日誌。
  const errors = t.mock.method(console, 'error', () => {});
  post.mock.mockImplementation(async () => {
    throw Object.assign(new Error(key), { response: { status: 403, data: { detail: key } } });
  });
  const denied = await generate();
  assert.equal(denied.gaps.length, 2);
  for (const gap of denied.gaps) assert.match(gap, /分析失敗.*權限不足.*403/);
  assert.ok(errors.mock.callCount() >= 2);
  for (const call of errors.mock.calls) assert.ok(!JSON.stringify(call.arguments).includes(key));
});

test('Helium 忽略思考摘要，合併分段 JSON，沒有有效答案時回傳空結果', async t => {
  const { generateJson } = require('../src/gemini-client');
  const parts = [{ thought: true, text: '{"hidden": true}' }, { text: '{"answer":' }, { text: '42}' }];
  t.mock.method(axios, 'post', async () => ({ data: { candidates: [{ content: { parts } }] } }));
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(await generateJson('測試', 'demo'), { answer: 42 });
  parts.pop();
  assert.equal(await generateJson('測試', 'demo'), null);
});

test('Helium 區分金鑰、模型、時間與長度限制，錯誤提示不含原始資料', async t => {
  const { generateJson } = require('../src/gemini-client');
  t.mock.method(console, 'error', () => {});
  const post = t.mock.method(axios, 'post');
  for (const [error, expected] of [
    [{ response: { status: 400, data: { error: { details: [{ reason: 'API_KEY_INVALID' }] } } } }, /金鑰無效/],
    [{ response: { status: 404 } }, /找不到 Gemini Helium/],
    [{ code: 'ECONNABORTED' }, /逾時/],
    [null, /輸出長度/],
  ]) {
    post.mock.mockImplementation(async () => {
      if (error) throw Object.assign(new Error('secret'), error);
      return { data: { candidates: [{ finishReason: 'MAX_TOKENS' }] } };
    });
    const reasons = [];
    assert.equal(await generateJson('secret', 'secret', reason => reasons.push(reason)), null);
    assert.equal(reasons.length, 1);
    assert.match(reasons[0], expected);
    assert.doesNotMatch(reasons[0], /secret/);
  }
});
