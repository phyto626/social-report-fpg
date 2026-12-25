/**
 * 分析結果快取
 *
 * 兩種檔案分開存放，避免互相覆蓋：
 * - {brand}_{start}_{end}_analysis.json：產生報告時的完整分析（含 AI 洞察），供補產 PPTX／Excel
 * - {brand}_{start}_{end}_metrics.json ：趨勢、比較、上一期對照抓來的數據
 */
const { readArtifactDetails, saveArtifact } = require('./artifact-storage');
const { dayEnd } = require('./period-utils');

// 期間還沒結束，或資料不完整時，快取只暫用這麼久
const PROVISIONAL_TTL_MS = 60 * 60 * 1000;

function cacheFileName(brandKey, startDate, endDate, kind) {
  const safeKey = String(brandKey).toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return `${safeKey}_${startDate}_${endDate}_${kind}.json`;
}

/** 有貼文，且缺觸及數的貼文不超過三成，數字才算可靠 */
function isReliable(analysis) {
  const total = analysis.kpi.totalPosts;
  const zero = analysis.dataQuality?.zeroReachCount || 0;
  return total > 0 && analysis.kpi.totalReach > 0 && zero / total <= 0.3;
}

/**
 * 快取能不能直接拿來用：
 * - 期間結束後才抓、且資料可靠 → 永久有效
 * - 期間還在進行中就抓的，或資料不可靠 → 只暫用一小時，之後重抓
 */
function isUsable(analysis, fileTime, endDate, now = Date.now()) {
  if (!analysis?.kpi) return false;
  const capturedAt = analysis.fetchedAt ? Date.parse(analysis.fetchedAt) : fileTime;
  if (capturedAt > dayEnd(endDate).getTime() && isReliable(analysis)) return true;
  return now - capturedAt < PROVISIONAL_TTL_MS;
}

/**
 * 畫面上「比上一期」要顯示什麼。不能公平比較時 reachDeltaPct 為 null，並附上原因：
 * 期間還沒結束、本期有太多貼文缺觸及、上一期資料不足
 */
function summarizeComparison(analysis, endDate, now = Date.now()) {
  const { type, label, reachDeltaPct } = analysis.prevPeriod;
  let blockedBy = null;
  if (now <= dayEnd(endDate).getTime()) blockedBy = 'in-progress';
  else if (!isReliable(analysis)) blockedBy = 'current';
  else if (reachDeltaPct == null) blockedBy = 'previous';
  return { type, label, reachDeltaPct: blockedBy ? null : reachDeltaPct, blockedBy };
}

async function read(outputDir, name) {
  try {
    const file = await readArtifactDetails(outputDir, name);
    return file ? { analysis: JSON.parse(file.content.toString('utf-8')), time: file.time } : null;
  } catch (e) {
    console.error('[Cache] 讀取分析 JSON 失敗:', name, e.message);
    return null;
  }
}

/** 產生報告時存下的分析；不檢查新舊，因為補產的檔案要跟當時的報告一致 */
async function loadReportAnalysis(outputDir, brandKey, startDate, endDate) {
  const file = await read(outputDir, cacheFileName(brandKey, startDate, endDate, 'analysis'));
  return file ? file.analysis : null;
}

/** 供趨勢／比較／上一期使用：只回傳仍然有效的快取 */
async function loadUsableAnalysis(outputDir, brandKey, startDate, endDate) {
  for (const kind of ['analysis', 'metrics']) {
    const file = await read(outputDir, cacheFileName(brandKey, startDate, endDate, kind));
    if (file && isUsable(file.analysis, file.time, endDate)) return file.analysis;
  }
  return null;
}

async function saveAnalysis(outputDir, brandKey, startDate, endDate, analysis, kind) {
  const name = cacheFileName(brandKey, startDate, endDate, kind);
  try {
    await saveArtifact(outputDir, name, JSON.stringify(analysis), 'application/json');
  } catch (e) {
    console.error('[Cache] 寫入快取失敗:', name, e.message);
  }
}

module.exports = {
  PROVISIONAL_TTL_MS, cacheFileName, isReliable, isUsable, summarizeComparison,
  loadReportAnalysis, loadUsableAnalysis, saveAnalysis,
};
