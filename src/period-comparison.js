/**
 * 「比上一期」的唯一判斷來源：網頁畫面、HTML 報告、PPTX 都用這裡的結果，
 * 避免各自判斷而出現不公平的漲跌幅。
 */
const { dayStart, dayEnd, todayYMD } = require('./period-utils');

const missingReachRatio = (analysis) => {
  const total = analysis.kpi.totalPosts;
  return total > 0 ? (analysis.dataQuality?.zeroReachCount || 0) / total : 0;
};

/** 有貼文，且缺觸及數的貼文不超過三成，數字才算可靠 */
function isReliable(analysis) {
  return analysis.kpi.totalPosts > 0 && analysis.kpi.totalReach > 0 && missingReachRatio(analysis) <= 0.3;
}

// 最後一天還沒過完時，缺的時間超過整段期間的一成就不比較
const MAX_UNFINISHED = 0.1;
// 兩期「缺觸及的貼文比例」相差超過一成，漲跌多半來自缺資料
const MAX_MISSING_GAP = 0.1;

const BLOCKED_NOTES = {
  'in-progress': '產生時期間未結束，暫不比較',
  'missing-reach': '部分貼文缺觸及，暫不比較',
  previous: '上一期資料不足，無法比較',
};

/** 用「抓資料當下」判斷，之後補產簡報時結果才會跟原報告一致 */
function progressAtCapture(analysis) {
  const capturedAt = analysis.fetchedAt ? Date.parse(analysis.fetchedAt) : Date.now();
  const end = dayEnd(analysis.endDate).getTime();
  if (capturedAt > end) return 'finished';
  if (todayYMD(new Date(capturedAt)) < analysis.endDate) return 'in-progress';
  const unfinished = (end - capturedAt) / (end - dayStart(analysis.startDate).getTime());
  return unfinished > MAX_UNFINISHED ? 'in-progress' : 'last-day';
}

/**
 * @returns {null | {
 *   type: string, label: string, startDate: string, endDate: string,
 *   previousReach: number|null,  上一期觸及；不可靠時為 null
 *   reachDeltaPct: number|null,  不能公平比較時為 null
 *   direction: 'up'|'down'|'flat'|null,
 *   blockedBy: 'in-progress'|'missing-reach'|'previous'|null,
 *   note: string  不能比較的原因，或數字的注意事項
 * }}
 */
function comparePreviousReach(analysis) {
  const prev = analysis.prevPeriod;
  if (!prev) return null;

  const progress = progressAtCapture(analysis);
  const hasPrevious = Boolean(prev.available && prev.reliable && prev.totalReach > 0);
  // 舊的存檔沒有記錄上一期的缺漏比例，略過這項檢查
  const missingGap = prev.missingReachRatio == null ? 0 : Math.abs(missingReachRatio(analysis) - prev.missingReachRatio);

  let blockedBy = null;
  if (!hasPrevious) blockedBy = 'previous';
  else if (progress === 'in-progress') blockedBy = 'in-progress';
  else if (!isReliable(analysis) || missingGap > MAX_MISSING_GAP) blockedBy = 'missing-reach';

  const { type, label, startDate, endDate } = prev;
  const result = { type, label, startDate, endDate, previousReach: hasPrevious ? prev.totalReach : null };
  if (blockedBy) return { ...result, reachDeltaPct: null, direction: null, blockedBy, note: BLOCKED_NOTES[blockedBy] };

  const pct = ((analysis.kpi.totalReach - prev.totalReach) / prev.totalReach) * 100;
  return {
    ...result,
    reachDeltaPct: pct,
    direction: pct > 0.5 ? 'up' : pct < -0.5 ? 'down' : 'flat',
    blockedBy: null,
    note: progress === 'last-day' ? '最後一天未過完，數字略低' : '',
  };
}

module.exports = { isReliable, missingReachRatio, comparePreviousReach, progressAtCapture };
