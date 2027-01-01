/**
 * 分析結果快取
 *
 * 兩種檔案分開存放，避免互相覆蓋：
 * - {brand}_{start}_{end}_analysis.json：產生報告時的完整分析（含 AI 洞察），供補產 PPTX／Excel
 * - {brand}_{start}_{end}_metrics.json ：趨勢、比較、上一期對照抓來的數據
 */
const { readArtifactDetails, getArtifactTime, saveArtifact } = require('./artifact-storage');
const { dayEnd } = require('./period-utils');
const { isReliable } = require('./period-comparison');

// 期間還沒結束，或資料不完整時，快取只暫用這麼久
const PROVISIONAL_TTL_MS = 60 * 60 * 1000;

function cacheFileName(brandKey, startDate, endDate, kind) {
  const safeKey = String(brandKey).toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return `${safeKey}_${startDate}_${endDate}_${kind}.json`;
}

/**
 * 快取能不能直接拿來用：
 * - 期間結束後才抓、且資料可靠 → 永久有效
 * - 期間還在進行中就抓的，或資料不可靠 → 只暫用一小時，之後重抓
 */
function isUsable(analysis, endDate, now = Date.now()) {
  if (!analysis?.kpi) return false;
  const capturedAt = Date.parse(analysis.fetchedAt);
  if (capturedAt > dayEnd(endDate).getTime() && isReliable(analysis)) return true;
  return now - capturedAt < PROVISIONAL_TTL_MS;
}

/** 讀出快取；舊版存檔沒有 fetchedAt，以檔案儲存時間補上 */
async function read(outputDir, name) {
  try {
    const file = await readArtifactDetails(outputDir, name);
    if (!file) return null;
    const analysis = JSON.parse(file.content.toString('utf-8'));
    if (!analysis.fetchedAt) analysis.fetchedAt = new Date(await getArtifactTime(outputDir, name)).toISOString();
    return analysis;
  } catch (e) {
    console.error('[Cache] 讀取分析 JSON 失敗:', name, e.message);
    return null;
  }
}

/** 產生報告時存下的分析；不檢查新舊，因為補產的檔案要跟當時的報告一致 */
async function loadReportAnalysis(outputDir, brandKey, startDate, endDate) {
  const analysis = await read(outputDir, cacheFileName(brandKey, startDate, endDate, 'analysis'));
  // 舊存檔可能沒有起訖日
  return analysis ? { startDate, endDate, ...analysis } : null;
}

/** 供趨勢／比較／上一期使用：只回傳仍然有效的快取 */
async function loadUsableAnalysis(outputDir, brandKey, startDate, endDate) {
  for (const kind of ['analysis', 'metrics']) {
    const analysis = await read(outputDir, cacheFileName(brandKey, startDate, endDate, kind));
    if (isUsable(analysis, endDate)) return analysis;
  }
  return null;
}

async function saveAnalysis(outputDir, brandKey, startDate, endDate, analysis, kind, { required = false } = {}) {
  const name = cacheFileName(brandKey, startDate, endDate, kind);
  try {
    await saveArtifact(outputDir, name, JSON.stringify(analysis), 'application/json');
    return true;
  } catch (e) {
    if (required) throw e;
    console.error('[Cache] 寫入快取失敗:', name, e.message);
    return false;
  }
}

module.exports = {
  PROVISIONAL_TTL_MS, cacheFileName, isUsable,
  loadReportAnalysis, loadUsableAnalysis, saveAnalysis,
};
