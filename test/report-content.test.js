const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const DataAnalyzer = require('../src/data-analyzer');
const ReportGenerator = require('../src/report-generator');
const PptxBuilder = require('../src/pptx-builder');
const { loadPostImages, readImage } = require('../src/post-images');
const { buildReportContent, normalizeSections, describeAiGaps } = require('../src/report-content');
const { buildPlanTemplate } = require('../src/plan-template');
const { findContentPatterns } = require('../src/content-patterns');

const post = (id, extra = {}) => {
  const p = { id: String(id), title: '#品牌 #標籤', message: `第 ${id} 篇的內文`, mediaType: '照片', reach: 1000, totalEngagement: 20, comments: 2, commentsList: [], ...extra };
  return { createdTime: `2026-11-${String(id + 1).padStart(2, '0')}T04:00:00Z`, permalink: `https://example.com/${id}`, engagementRate: p.reach ? p.totalEngagement / p.reach : 0, ...p };
};
const analysis = (posts, extra = {}) => ({
  ...new DataAnalyzer({ pageInfo: { name: '台塑便利家', followersCount: 100 }, posts, startDate: '2026-11-01', endDate: '2026-11-30' }, 'fpg').analyze(),
  fetchedAt: '2026-12-02T04:00:00Z', commentInsights: null, aiInsights: null, ...extra,
});
/** 只有檔頭的 PNG，夠用來測試尺寸判斷 */
const png = (w, h) => {
  const buffer = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(buffer);
  buffer.writeUInt32BE(w, 16);
  buffer.writeUInt32BE(h, 20);
  return buffer;
};
const ten = (extra) => Array.from({ length: 10 }, (_, i) => post(i, extra?.(i)));
const html = (a) => new ReportGenerator(a).generate();

async function slides(a) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'content-')), 'a.pptx');
  await new PptxBuilder().generate(a, file);
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const texts = await Promise.all(names.map(async (n) => [...(await zip.file(n).async('string')).matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join('\n')));
  return texts.join('\n');
}

const CATEGORY = { category: '補充方式', emoji: '📍', percentage: 60, representativeComments: ['「哪裡可以補充？」', 'AI 自己編的留言'], suggestion: '整理站點清單' };

test('留言沒有分析成功時，只寫留言數，不放範例', () => {
  const count = '本期共有 20 則留言（含品牌自己的回覆），內容未經分析。';
  for (const commentInsights of [null, { source: 'error', totalRaw: 9, totalValid: 5, summary: '請確認 GEMINI_API_KEY 是否正確' }, { source: 'gemini', categories: [] }]) {
    const { comments } = buildReportContent(analysis(ten(), { commentInsights }));
    assert.deepEqual(comments, { kind: 'none', heading: '留言洞察', note: count, items: [], summary: '' });
    assert.ok(!html(analysis(ten(), { commentInsights })).includes('GEMINI'));
  }
  const few = buildReportContent(analysis(ten(), { commentInsights: { source: 'insufficient', totalRaw: 6, totalValid: 2 } }));
  assert.match(few.comments.note, /有效留言只有 2 則（原始 6 則）/);
});

test('AI 引用的留言要在原文裡找得到才放', () => {
  const posts = ten((i) => (i === 0 ? { commentsList: [{ message: '請問 哪裡可以補充？謝謝' }] } : {}));
  const a = analysis(posts, { commentInsights: { source: 'gemini', totalRaw: 9, totalValid: 7, summary: '多數在問地點', categories: [CATEGORY] } });
  assert.deepEqual(buildReportContent(a).comments.items[0].quotes, ['哪裡可以補充？']);
  assert.ok(!html(a).includes('AI 自己編的留言'));
});

test('內容特徵：兩邊都夠多篇、差距夠大才下結論', () => {
  const ask = (i) => ({ message: i < 4 ? '你家怎麼洗？' : '洗衣小知識', totalEngagement: i < 4 ? 40 : 20 });
  const { patterns } = findContentPatterns(ten(ask));
  assert.deepEqual(patterns.map((p) => p.title), ['有提問的貼文，互動率較高']);
  assert.deepEqual([patterns[0].yes.count, patterns[0].yes.rate, patterns[0].no.count, patterns[0].no.rate], [4, 0.04, 6, 0.02]);

  assert.deepEqual(findContentPatterns(ten((i) => ({ ...ask(i), totalEngagement: 20 }))).patterns, [], '沒有差距');
  assert.deepEqual(findContentPatterns(ten(() => ask(0))).patterns, [], '沒有對照組，不能寫成 0%');
  assert.deepEqual(findContentPatterns(ten((i) => (i < 2 ? ask(0) : ask(9)))).patterns, [], '只有 2 篇');
  assert.equal(findContentPatterns(ten((i) => ({ reach: i < 4 ? 0 : 1000 }))).postCount, 6, '缺觸及的貼文不列入');
});

test('活動方向範本：預設不放，勾選才放，而且從下個月開始', async () => {
  assert.equal(normalizeSections(undefined).plan, false);
  assert.deepEqual(normalizeSections({ kpi: false, plan: true }), { kpi: false, topPost: true, content: true, posts: true, insights: true, comments: true, plan: true });
  assert.deepEqual(buildPlanTemplate('fpg', '台塑便利家', '2026-11-30').map((r) => r.timing.split('（')[0]), ['12 月', '1 月', '2 月', '常態']);

  const chosen = analysis(ten(), { sections: { plan: true, posts: false } });
  for (const [name, off, on] of [['HTML', html(analysis(ten())), html(chosen)], ['PPTX', await slides(analysis(ten())), await slides(chosen)]]) {
    assert.ok(!off.includes('活動方向範本'), `${name} 預設不放`);
    assert.ok(on.includes('活動方向範本') && on.includes('沒有參考本期數據'), `${name} 要標明是範本`);
    assert.ok(!on.includes('依互動率由高到低'), `${name} 沒勾選的明細不放`);
  }
});

test('補產舊存檔：不帶出舊版寫死的內容，也不會出錯', async () => {
  const old = analysis(ten(), {
    insights: [{ emoji: '🔥', label: '舊', title: '舊版套版結論', description: '舊版說明' }],
    activityPlan: [{ timing: '11月', direction: '舊版規劃', material: '', benefit: '' }],
    topicAnalysis: [{ topic: '舊版主題', avgReach: 1, engagementRate: 0.1 }],
    dataQuality: { postCount: 10, zeroReachCount: 0, disclaimers: ['舊版說明'] },
    prevPeriod: { type: 'month', label: '10月', startDate: '2026-10-01', endDate: '2026-10-31', available: true, reliable: true, totalReach: 20000 },
  });
  for (const text of [html(old), await slides(old)]) {
    assert.ok(!/舊版|次月第|鉤子|官網轉單/.test(text));
    assert.ok(text.includes('觸及 10,000，比 10 月少 50.0%'));
  }
});

test('結論：能比較時寫增減與原因，不能比較時只寫本期數字', () => {
  const prev = (extra) => ({ type: 'month', label: '10月', startDate: '2026-10-01', endDate: '2026-10-31', available: true, reliable: true, missingReachRatio: 0, totalReach: 20000, totalPosts: 10, overallEngagementRate: 0.015, ...extra });
  const summary = (extra, posts = ten()) => buildReportContent(analysis(posts, extra)).summary;

  const down = summary({ prevPeriod: prev() });
  assert.equal(down.headline, '觸及 10,000，比 10 月少 50.0%');
  assert.deepEqual(down.support, ['發文 10 篇（持平），單篇平均觸及 1,000（少 50.0%），差距都在單篇觸及。', '互動率 2%，比 10 月高 0.5 個百分點。']);
  assert.deepEqual(summary({ prevPeriod: prev({ totalReach: 10020 }) }).headline, '觸及 10,000，與 10 月持平');

  const early = buildReportContent(analysis(ten(), { prevPeriod: prev(), fetchedAt: '2026-11-20T04:00:00Z' }));
  assert.equal(early.summary.headline, '發文 10 篇，累計觸及 10,000');
  assert.match(early.title, /（截至 11\/20）$/);

  const missing = summary({ prevPeriod: prev() }, ten((i) => ({ reach: i < 4 ? 0 : 1000 })));
  assert.equal(missing.headline, '發文 10 篇，累計觸及 6,000');
  assert.match(missing.notes[0], /4 篇貼文抓不到觸及，累計觸及會偏低、整體互動率會偏高/);
});

test('觸及分布：前三名佔三分之一以上才寫進結論', () => {
  const spread = buildReportContent(analysis(ten()));
  assert.equal(spread.reach.concentrated, false);
  assert.deepEqual(spread.summary.support, []);
  const focused = buildReportContent(analysis(ten((i) => ({ reach: i < 3 ? 5000 : 1000 }))));
  assert.deepEqual(focused.summary.support, ['觸及最高的 3 篇佔了 68%。']);
});

test('貼文名稱用內文第一句，排名把缺觸及的放最後，內容會跳脫 HTML', () => {
  const a = analysis([
    post(0, { reach: 0 }),
    post(1, { message: '#品牌\n🎉🙌🏻 <b>開站</b>  & 好禮\n內文', totalEngagement: 50 }),
    post(2, { message: '#只有標籤', permalink: 'javascript:alert(1)' }),
  ]);
  const { posts } = buildReportContent(a);
  assert.deepEqual(posts.map((p) => [p.name, p.rate]), [['<b>開站</b> & 好禮', 0.05], ['#品牌 #標籤', 0.02], ['第 0 篇的內文', null]]);
  const page = html(a);
  assert.ok(page.includes('&lt;b&gt;開站&lt;/b&gt; &amp; 好禮'));
  assert.ok(!page.includes('<b>開站') && !page.includes('javascript:'));
});

test('PPTX 標題寫出結論，篇數不足或沒有明顯多數時不下結論', () => {
  const heading = (types, extra) => {
    const { media, topPost } = buildReportContent(analysis(types.map((mediaType, i) => post(i, { mediaType, ...extra?.(i) }))));
    return [media.heading, topPost.heading];
  };
  assert.equal(heading(['照片', '照片', '照片'])[0], '本期素材都是照片');
  assert.equal(heading(['照片', '影片', '相簿'])[0], '素材型式');
  assert.equal(heading(['照片', '照片', '照片', '影片'])[0], '4 篇裡有 3 篇是照片');
  const mixed = ['照片', '照片', '照片', '影片', '影片', '影片', '連結'];
  assert.equal(heading(mixed, (i) => ({ totalEngagement: i < 3 ? 30 : 10 }))[0], '照片的互動率最高');
  assert.equal(heading(mixed, (i) => ({ totalEngagement: i === 6 ? 90 : i < 3 ? 30 : 10 }))[0], '有 3 篇以上的素材裡，照片的互動率最高');
  assert.equal(heading(['照片', '照片'])[1], '互動率最高的貼文');
  assert.equal(heading(['照片', '照片', '照片'], (i) => ({ totalEngagement: i ? 10 : 40 }))[1], '互動率最高的貼文，是整體的 2.0 倍');
});

test('PPTX 寫入品牌色與中文字型，並只放抓得到的貼文圖片', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'image-')), 'a.pptx');
  const asked = [];
  const data = `image/png;base64,${png(40, 20).toString('base64')}`;
  const loadImages = async (posts) => {
    asked.push(...posts.map((p) => p.id));
    return new Map([[posts[0].id, { data, w: 40, h: 20 }]]);
  };
  const posts = ten((i) => ({ reach: 1000 + i * 100, totalEngagement: i === 0 ? 90 : 20 }));
  await new PptxBuilder({ loadImages }).generate(analysis(posts), file);
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  assert.deepEqual(asked, ['0', '9', '8', '7'], '只要求互動率最高與觸及前三名的圖片');
  assert.equal(Object.keys(zip.files).filter((n) => /^ppt\/media\/.*\.png$/.test(n)).length, 1);
  assert.deepEqual(Object.keys(zip.files).filter((n) => n.endsWith('/')), []);
  const theme = await zip.file('ppt/theme/theme1.xml').async('string');
  assert.match(theme, /<a:accent1><a:srgbClr val="0057B7"\/>/);
  assert.match(theme, /<a:ea typeface="Noto Sans TC"\/>/);
});

test('貼文圖片網址失效時換新的再試，仍抓不到就略過', async () => {
  const good = png(40, 20);
  const get = async (url) => {
    if (url.includes('expired')) throw new Error('403');
    return { data: url.includes('html') ? Buffer.from('<html></html>') : good };
  };
  const host = 'https://scontent.xx.fbcdn.net';
  const images = await loadPostImages([
    { id: 'ok', picture: `${host}/a.png` },
    { id: 'old', picture: `${host}/expired.png` },
    { id: 'gone', picture: `${host}/expired.png` },
    { id: 'page', picture: `${host}/html` },
    { id: 'elsewhere', picture: 'https://example.com/a.png' },
    { id: 'none', picture: '' },
  ], async (id) => {
    if (id === 'gone') throw new Error('貼文已刪除');
    return id === 'old' ? `${host}/new.png` : '';
  }, get);
  assert.deepEqual([...images.keys()], ['ok', 'old']);
  assert.deepEqual([images.get('ok').w, images.get('ok').h], [40, 20]);
  const jpeg = Buffer.from('ffd8ffe000040000ffc0000b080276044003011100', 'hex');
  assert.deepEqual(readImage(jpeg), { type: 'jpeg', w: 1088, h: 630 });
});

test('PPTX 截短文字時不會超過行數，也不會把表情符號切成一半', () => {
  const { fit } = PptxBuilder;
  assert.equal(fit('一二三四五六', 1, 12), '一二三四五六');
  assert.equal(fit('一二三四五六七', 1, 12), '一二三四五…');
  assert.equal(fit('一\n二\n三', 1, 12, 2), '一…');
  for (let n = 1; n < 12; n++) {
    const text = fit('👇🏻'.repeat(12), n / 6, 12);
    assert.ok(text.isWellFormed(), text);
    assert.equal(text.replace(/👇🏻/gu, ''), '…');
  }
});

test('AI 沒有結果時，產報畫面會說明原因', () => {
  assert.match(describeAiGaps(analysis(ten()), false)[0], /GEMINI_API_KEY/);
  assert.equal(describeAiGaps(analysis(ten(), { commentInsights: { source: 'error' } }), true).length, 2);
  assert.deepEqual(describeAiGaps(analysis(ten(), { sections: { comments: false, insights: false } }), false), []);
  const done = { commentInsights: { source: 'gemini', categories: [CATEGORY] }, aiInsights: { source: 'gemini', insights: [{ title: 'x' }] } };
  assert.deepEqual(describeAiGaps(analysis(ten(), done), true), []);
});
