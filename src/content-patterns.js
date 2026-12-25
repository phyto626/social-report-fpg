/**
 * 內容特徵比較（不靠 AI）
 *
 * 把本期貼文分成「有」和「沒有」某個特徵的兩群，比較互動率。
 * 不先挑出表現好的貼文再找特徵，否則任何特徵看起來都有效。
 */

// 任一邊少於 3 篇、或差距不到兩成，就不下結論
const MIN_GROUP = 3;
const MIN_GAP = 0.2;
const SHORT_LENGTH = 100;

const FEATURES = [
  { label: '提問', yes: '有提問', no: '沒有提問', test: (m) => /[?？]/.test(m) },
  { label: '條列', yes: '有條列', no: '沒有條列', test: (m) => /^\s*(\d{1,2}\s*[.、)）號]|[①-⑩•‧✔✅▪-])/mu.test(m) },
  { label: '優惠贈獎', yes: '提到優惠或贈獎', no: '沒有提到', test: (m) => /優惠|半價|特價|\d\s*折|買.{0,2}送|贈|抽獎|抽出|點數|回饋/.test(m) },
  { label: '邀請互動', yes: '邀請留言或分享', no: '沒有邀請', test: (m) => /留言|分享|告訴(小編|我們)|標記|tag/i.test(m) },
  { label: '長度', yes: `${SHORT_LENGTH} 字以內`, no: `超過 ${SHORT_LENGTH} 字`, test: (m) => [...m.replace(/\s/g, '')].length <= SHORT_LENGTH },
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * @returns {{postCount: number, patterns: {label, title, yes: {label, count, rate}, no: {label, count, rate}}[]}}
 *   patterns 依差距由大到小；rate 是單篇互動率的中位數，避免被一篇爆文帶偏
 */
function findContentPatterns(posts) {
  const measured = posts.filter((p) => p.reach > 0);
  const patterns = FEATURES.map((feature) => {
    const groups = { yes: [], no: [] };
    measured.forEach((p) => groups[feature.test(p.message || '') ? 'yes' : 'no'].push(p.engagementRate));
    if (groups.yes.length < MIN_GROUP || groups.no.length < MIN_GROUP) return null;

    const yes = { label: feature.yes, count: groups.yes.length, rate: median(groups.yes) };
    const no = { label: feature.no, count: groups.no.length, rate: median(groups.no) };
    const lower = Math.min(yes.rate, no.rate);
    const gap = lower > 0 ? Math.abs(yes.rate - no.rate) / lower : Number(yes.rate !== no.rate);
    if (gap < MIN_GAP) return null;
    return { label: feature.label, title: `${yes.label}的貼文，互動率較${yes.rate > no.rate ? '高' : '低'}`, yes, no, gap };
  });
  return {
    postCount: measured.length,
    patterns: patterns.filter(Boolean).sort((a, b) => b.gap - a.gap).slice(0, 4).map(({ gap, ...rest }) => rest),
  };
}

module.exports = { findContentPatterns, MIN_GROUP };
