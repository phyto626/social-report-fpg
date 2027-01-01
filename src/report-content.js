/**
 * 報告內容的唯一來源：HTML 和 PPTX 只負責排版，文字與數字都從這裡拿。
 *
 * 只寫這段期間算得出來、或 AI 真的分析過的內容；沒有就直說沒有，不放範例。
 * 內容都由貼文重新計算，補產舊存檔時不會帶出舊版寫死的文字。
 */
const DateRanges = require('../public/date-ranges');
const CompareSummary = require('../public/compare-summary');
const { comparePreviousReach, progressAtCapture } = require('./period-comparison');
const { findContentPatterns, MIN_GROUP } = require('./content-patterns');
const { buildPlanTemplate } = require('./plan-template');

// 前幾名佔不到三分之一就不算集中，不寫進結論
const NOTABLE_SHARE = 1 / 3;

const BRAND_COLORS = { ecoco: '060E9F', fpg: '0057B7' };

const SECTIONS = {
  kpi: '結論與關鍵數字',
  topPost: '互動率最高的貼文',
  content: '觸及與素材型式',
  posts: '貼文明細',
  insights: '內容特徵',
  comments: '留言洞察',
  plan: '活動方向範本',
};

/** 活動方向是固定範本，要勾選才放；沒有記錄選項的舊存檔也不放 */
function normalizeSections(selected) {
  return Object.fromEntries(Object.keys(SECTIONS).map((key) => [key, selected?.[key] ?? key !== 'plan']));
}

const num = (n) => Math.round(n).toLocaleString('zh-TW');
const percent = (rate) => `${(rate * 100).toFixed(2)}%`;
const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
const sentence = ({ lead, key, tail }) => lead + key + tail;

/** 台灣時間的「月/日」 */
function monthDay(iso) {
  const d = new Date(Date.parse(iso) + 8 * 3600000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** 台灣時間的「年/月/日 時:分」 */
function dateTime(iso) {
  const text = new Date(Date.parse(iso) + 8 * 3600000).toISOString();
  return `${text.slice(0, 10).replace(/-/g, '/')} ${text.slice(11, 16)}`;
}

/** 用內文第一句當貼文名稱；同品牌的 hashtag 幾乎都一樣，認不出是哪一篇 */
function postName(post) {
  const lines = (post.message || '').split('\n').map((line) => line
    .replace(/#[^\s#]+/g, '')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u200d\ufe0f\u20e3]/gu, '')
    .replace(/\s+/g, ' ')
    .trim());
  const name = lines.find((line) => /[\p{L}\p{N}]{2}/u.test(line)) || post.title || '（無文字內容）';
  const chars = [...name];
  return chars.length > 40 ? `${chars.slice(0, 40).join('')}…` : name;
}

const toRow = (post) => ({
  id: post.id,
  name: postName(post),
  picture: post.picture || '',
  url: /^https?:\/\//.test(post.permalink || '') ? post.permalink : '',
  date: monthDay(post.createdTime),
  mediaType: post.mediaType,
  reach: post.reach || null,
  engagement: post.totalEngagement,
  rate: post.reach > 0 ? post.engagementRate : null,
});

// ===== 本期結論 =====

/** 觸及數字下方的「比上一期」 */
function previousReach(comparison) {
  if (!comparison) return null;
  const { type, label, startDate, endDate, previousReach: reach, blockedBy, direction, reachDeltaPct, note } = comparison;
  if (reach === null) return { text: '', direction, delta: '', note };
  const name = type === 'month' ? `${label}觸及` : `前一期觸及（${DateRanges.label(startDate, endDate)}）`;
  const arrow = { up: '▲ ', down: '▼ ' }[direction];
  return {
    text: `${name} ${num(reach)}`,
    direction,
    delta: blockedBy ? '' : arrow ? `${arrow}${Math.abs(reachDeltaPct).toFixed(1)}%` : '持平',
    note,
  };
}

function summarize(analysis, comparison, reach) {
  const { kpi, prevPeriod: prev } = analysis;
  const total = { headline: `發文 ${kpi.totalPosts} 篇，累計觸及 ${num(kpi.totalReach)}`, support: [] };
  if (reach.concentrated) total.support.push(`觸及最高的 ${reach.top.length} 篇佔了 ${Math.round(reach.topShare * 100)}%。`);
  if (!comparison || comparison.blockedBy) return total;

  const base = comparison.type === 'month' ? ` ${comparison.label.replace('月', ' 月')}` : comparison.label;
  const pct = Math.abs(comparison.reachDeltaPct).toFixed(1);
  const change = { up: `比${base}多 ${pct}%`, down: `比${base}少 ${pct}%`, flat: `與${base}持平` }[comparison.direction];
  const compared = { headline: `觸及 ${num(kpi.totalReach)}，${change}`, support: [] };
  // 舊存檔沒有上一期的篇數，說不出原因
  if (prev.totalPosts > 0) {
    const period = (p) => ({
      totalReach: p.totalReach,
      totalPosts: p.totalPosts,
      avgReachPerPost: Math.round(p.totalReach / p.totalPosts),
      avgEngagement: Number((p.overallEngagementRate * 100).toFixed(2)),
    });
    const [, ...reasons] = CompareSummary.describe(period(prev), period(kpi), base).lines.map(sentence);
    compared.support = comparison.direction === 'flat' ? reasons.slice(-1) : reasons;
  }
  return { headline: compared.headline, support: [...compared.support, ...total.support] };
}

/** 讀數字前要先知道的事 */
function dataNotes(analysis, progress) {
  const count = analysis.posts.length;
  const missing = analysis.posts.filter((p) => !p.reach).length;
  const notes = [];
  if (progress === 'in-progress') notes.push('資料抓取時期間還沒結束，數字會再變動。');
  if (missing > 0) notes.push(`${missing} 篇貼文抓不到觸及，累計觸及會偏低、整體互動率會偏高；排名與比較不列入這些貼文。`);
  if (count < 5) notes.push(`本期只有 ${count} 篇貼文，排名與比較僅供參考。`);
  return notes;
}

// ===== 觸及與素材型式 =====

function reachDistribution(rows) {
  const timeline = rows.filter((r) => r.reach).reverse();
  const top = [...timeline].sort((a, b) => b.reach - a.reach).slice(0, timeline.length >= 6 ? 3 : 1);
  // 篇數太少時，前幾名佔比一定很高，沒有意義
  const topShare = timeline.length >= 6 ? sum(top, (r) => r.reach) / sum(timeline, (r) => r.reach) : null;
  return {
    timeline: timeline.map((r) => ({ ...r, rank: top.indexOf(r) + 1 })),
    top,
    topShare,
    concentrated: topShare >= NOTABLE_SHARE,
  };
}

function mediaTypes(rows) {
  const groups = new Map();
  rows.forEach((r) => groups.set(r.mediaType, [...(groups.get(r.mediaType) || []), r]));
  return [...groups].map(([type, list]) => {
    const measured = list.filter((r) => r.reach);
    const reach = sum(measured, (r) => r.reach);
    return {
      type,
      count: list.length,
      avgReach: measured.length ? reach / measured.length : null,
      rate: reach ? sum(measured, (r) => r.engagement) / reach : null,
      enough: measured.length >= MIN_GROUP,
    };
  }).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));
}

function mediaHeading(types, total) {
  if (types.length < 2) return `本期素材都是${types[0]?.type || '同一種'}`;
  const enough = types.filter((t) => t.enough);
  if (enough.length >= 2) return `${enough[0] === types[0] ? '' : `有 ${MIN_GROUP} 篇以上的素材裡，`}${enough[0].type}的互動率最高`;
  const most = [...types].sort((a, b) => b.count - a.count)[0];
  return most.count > total / 2 ? `${total} 篇裡有 ${most.count} 篇是${most.type}` : '素材型式';
}

function mediaNote(types) {
  const thin = types.filter((t) => !t.enough);
  if (types.length < 2) return '本期只有一種素材型式，無法比較。';
  return thin.length ? `${thin.map((t) => t.type).join('、')}${thin.some((t) => t.count >= MIN_GROUP) ? '有觸及數字的' : ''}不到 ${MIN_GROUP} 篇，互動率容易被單篇影響，先不下結論。` : '';
}

// ===== 內容特徵 =====

function contentInsights(analysis, rows) {
  const ai = analysis.aiInsights;
  if (ai?.source === 'gemini' && ai.insights?.length) {
    return {
      kind: 'ai',
      heading: `互動率較高的貼文，常見這 ${Math.min(ai.insights.length, 4)} 個特徵`,
      note: '由 AI 比較互動率前三分之一與其餘貼文後歸納，採用前請先看過參考貼文。',
      items: ai.insights.slice(0, 4).map((item) => ({
        label: item.label || '',
        title: item.title || '',
        isNew: Boolean(item.isNew),
        tips: (item.actionTips || []).slice(0, 3),
        samples: (item.samplePostIds || []).map((id) => rows.find((r) => r.id === id)).filter(Boolean),
      })),
    };
  }
  const { postCount, patterns } = findContentPatterns(analysis.posts);
  if (patterns.length === 0) {
    return { kind: 'none', heading: SECTIONS.insights, note: `比較本期 ${postCount} 篇貼文的寫法，沒有找到差距明顯、篇數也足夠的特徵。`, items: [] };
  }
  return {
    kind: 'compare',
    heading: `有 ${patterns.length} 種寫法，互動率差了兩成以上`,
    note: `比較本期 ${postCount} 篇貼文，數字是單篇互動率的中位數。這是同時出現的現象，不代表原因。`,
    items: patterns,
  };
}

// ===== 留言洞察 =====

const plain = (text) => String(text).replace(/[\s…「」"“”]|\.{3}/g, '');

function commentInsights(analysis) {
  const ci = analysis.commentInsights;
  if (ci?.source === 'gemini' && ci.categories?.length) {
    // AI 可能改寫留言；只引用原文裡真的找得到的句子
    const originals = analysis.posts.flatMap((p) => p.commentsList || []).map((c) => plain(c.message || ''));
    const isOriginal = (quote) => plain(quote).length > 0 && originals.some((text) => text.includes(plain(quote)));
    const [most] = [...ci.categories].sort((a, b) => (b.percentage || 0) - (a.percentage || 0));
    return {
      kind: 'ai',
      heading: most.percentage ? `留言最常談「${most.category}」，約佔 ${most.percentage}%` : SECTIONS.comments,
      note: `由 AI 分類 ${num(ci.sampleSize ?? ci.totalValid)} 則有效留言（原始 ${num(ci.totalRaw)} 則，篩選後 ${num(ci.totalValid)} 則），比例為估計值。`,
      items: ci.categories.map((c) => ({
        name: c.category || '',
        percentage: c.percentage || null,
        quotes: (c.representativeComments || []).filter(isOriginal).slice(0, 2).map((q) => q.trim().replace(/^[「"“]|[」"”]$/g, '')),
        suggestion: c.suggestion || '',
      })),
      summary: ci.summary || '',
    };
  }
  if (ci?.source === 'error' && ci.reason) {
    const note = `本期共 ${num(sum(analysis.posts, p => p.comments || 0))} 則留言，篩選後有 ${num(ci.totalValid)} 則有效留言。AI 分類未完成。`;
    return { kind: 'none', heading: SECTIONS.comments, note, items: [], summary: '' };
  }
  const note = ci?.source === 'insufficient'
    ? `有效留言只有 ${ci.totalValid} 則（原始 ${ci.totalRaw} 則），數量太少，沒有分類。`
    : `本期共有 ${num(sum(analysis.posts, (p) => p.comments || 0))} 則留言（含品牌自己的回覆），內容未經分析。`;
  return { kind: 'none', heading: SECTIONS.comments, note, items: [], summary: '' };
}

// ===== 組合 =====

/** @param {object} [selected] 要放進報告的區塊；省略時用產報當時的選擇 */
function buildReportContent(analysis, selected = analysis.sections) {
  const { kpi } = analysis;
  const brandName = analysis.pageInfo?.name || analysis.brandName || '';
  const brandKey = analysis.brandKey === 'ecoco' || /ecoco/i.test(brandName) ? 'ecoco' : 'fpg';
  const comparison = comparePreviousReach(analysis);
  const progress = progressAtCapture(analysis);
  const period = DateRanges.label(analysis.startDate, analysis.endDate);
  // 由新到舊
  const rows = [...analysis.posts].sort((a, b) => Date.parse(b.createdTime) - Date.parse(a.createdTime)).map(toRow);
  const ranked = [...rows].sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));
  const reach = reachDistribution(rows);
  const topPost = ranked[0]?.rate == null ? null : ranked[0];
  const media = mediaTypes(rows);
  const asOf = progress === 'in-progress' ? `截至 ${monthDay(analysis.fetchedAt || new Date().toISOString())}` : '';
  const timesOverall = topPost && kpi.overallEngagementRate > 0 ? topPost.rate / kpi.overallEngagementRate : 0;

  return {
    brandName,
    brandKey,
    color: BRAND_COLORS[brandKey],
    title: `${period}${/\d$/.test(period) ? ' ' : ''}社群成果報告${asOf && `（${asOf}）`}`,
    period,
    asOf,
    capturedAt: analysis.fetchedAt ? dateTime(analysis.fetchedAt) : '',
    sections: normalizeSections(selected),
    summary: {
      ...summarize(analysis, comparison, reach),
      notes: dataNotes(analysis, progress),
    },
    totals: { reach: kpi.totalReach, previousReach: comparison?.previousReach ?? null, rate: kpi.overallEngagementRate },
    kpis: [
      { label: '累計觸及', value: num(kpi.totalReach), previous: previousReach(comparison) },
      { label: '整體互動率', value: percent(kpi.overallEngagementRate) },
      { label: '平均每篇互動', value: num(kpi.avgEngagement) },
      { label: '貼文篇數', value: num(kpi.totalPosts) },
      { label: '追蹤人數', value: num(kpi.followersCount) },
    ],
    topPost: topPost && {
      ...topPost,
      heading: timesOverall >= 1.5 ? `互動率最高的貼文，是整體的 ${timesOverall.toFixed(1)} 倍` : SECTIONS.topPost,
      message: (analysis.posts.find((p) => p.id === topPost.id).message || '').trim().replace(/\n\s*\n+/g, '\n'),
    },
    reach,
    media: { types: media, heading: mediaHeading(media, rows.length), note: mediaNote(media) },
    posts: ranked,
    insights: contentInsights(analysis, rows),
    comments: commentInsights(analysis),
    plan: {
      note: '依節慶套用的範本，沒有參考本期數據，請修改後再使用。',
      rows: buildPlanTemplate(brandKey, brandName, analysis.endDate),
    },
    definitions: '累計觸及是各篇貼文觸及相加，同一個人看到多篇會重複計算。互動包含心情、留言與分享；互動率是互動除以觸及。',
  };
}

/** AI 沒有結果時，告訴產報的人原因；這些說明只出現在工具畫面，不寫進報告 */
function describeAiGaps(analysis, hasApiKey, errors = {}) {
  const { comments, insights } = normalizeSections(analysis.sections);
  if (!comments && !insights) return [];
  if (!hasApiKey) {
    const fallback = [comments && '留言只列總數', insights && '內容特徵改列貼文比較'].filter(Boolean).join('，');
    return [`這份報告未使用 AI，${fallback}。請設定伺服器的 GEMINI_API_KEY，重新部署後再產生報告。`];
  }
  const gaps = [];
  if (comments && analysis.commentInsights?.source === 'insufficient') gaps.push('有效留言不到 3 則，沒有做留言分類。');
  else if (comments && commentInsights(analysis).kind !== 'ai') gaps.push(`AI 留言分析失敗。${errors.comments || analysis.commentInsights?.reason || 'Gemini 未提供有效的留言分類'}。`);
  if (insights && analysis.aiInsights?.source !== 'gemini' && analysis.posts.length >= 3) {
    gaps.push(`AI 內容特徵分析失敗，報告改列貼文比較。${errors.insights || analysis.aiInsights?.reason || 'Gemini 未提供有效的內容特徵'}。`);
  }
  return gaps;
}

module.exports = { SECTIONS, buildReportContent, normalizeSections, describeAiGaps, num, percent };
