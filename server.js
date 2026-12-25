require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');

const FacebookAPI = require('./src/fb-api');
const DataAnalyzer = require('./src/data-analyzer');
const ReportGenerator = require('./src/report-generator');
const { exportToExcel } = require('./src/excel-export');
const PptxBuilder = require('./src/pptx-builder');
const { analyzeComments } = require('./src/comment-analyzer');
const { analyzeInsights } = require('./src/insight-analyzer');
const { getPreviousPeriod, dayStart, dayEnd, monthRange, recentMonths } = require('./src/period-utils');
const { isVercel, isBlobEnabled, saveArtifact, readArtifactDetails, listArtifacts } = require('./src/artifact-storage');
const { isReliable, loadReportAnalysis, loadUsableAnalysis, saveAnalysis, summarizeComparison } = require('./src/analysis-cache');
const { groupReports } = require('./src/report-library');
const { openProgressStream } = require('./src/progress-stream');

const app = express();
const PORT = process.env.PORT || 3000;

// 解析 JSON requests
app.use(express.json());

// 確保 output 目錄存在
const outputDir = path.resolve(isVercel ? path.join(os.tmpdir(), 'social-report-output') : (process.env.OUTPUT_DIR || './output'));
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

// 供靜態讀取報告與前端檔案用
app.get('/api/output/:filename', async (req, res, next) => {
  try {
    const name = path.basename(req.params.filename);
    const artifact = await readArtifactDetails(outputDir, name);
    if (!artifact) return res.sendStatus(404);
    // Excel／PPTX 直接下載，並保留中文檔名；HTML 報告則在瀏覽器開啟
    if (/\.(xlsx|pptx)$/.test(name)) res.attachment(name);
    res.set('Content-Type', artifact.contentType);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-store');
    return res.send(artifact.content);
  } catch (error) {
    return next(error);
  }
});
app.use('/output', express.static(outputDir));
app.use(express.static(path.join(__dirname, 'public')));

// 同一品牌、同一期間若已在抓取中，後來的請求共用同一個結果，避免重複呼叫 Meta API
const inFlightFetches = new Map();

/**
 * 取得某品牌某期間的分析（優先讀有效快取，否則呼叫 Meta API 並寫入快取）
 */
async function getPeriodAnalysis(brandKey, startDate, endDate, onProgress) {
  const cached = await loadUsableAnalysis(outputDir, brandKey, startDate, endDate);
  if (cached) return cached;

  const key = `${brandKey}_${startDate}_${endDate}`;
  if (!inFlightFetches.has(key)) {
    const job = fetchAnalysis(brandKey, startDate, endDate, onProgress)
      .then(async ({ analysis }) => {
        await saveAnalysis(outputDir, brandKey, startDate, endDate, analysis, 'metrics');
        return analysis;
      })
      .finally(() => inFlightFetches.delete(key));
    inFlightFetches.set(key, job);
  }
  return inFlightFetches.get(key);
}

async function fetchAnalysis(brandKey, startDate, endDate, onProgress) {
  const brandConfig = BRANDS[brandKey];
  console.log(`[Meta] ${brandConfig.name} ${startDate}~${endDate} → 從 Meta API 抓取...`);
  const fetchedAt = new Date().toISOString();
  const fbApi = new FacebookAPI({
    pageId: brandConfig.pageId,
    accessToken: brandConfig.accessToken,
    apiVersion: process.env.FB_API_VERSION || 'v21.0',
  });
  const rawData = await fbApi.fetchAllData(startDate, endDate, onProgress);
  if (rawData.pageInfo) rawData.pageInfo.name = brandConfig.name;
  const analysis = { ...new DataAnalyzer(rawData, brandKey).analyze(), fetchedAt };
  return { rawData, analysis };
}

/**
 * 把 Meta API 錯誤轉成看得懂的訊息；fatal 代表重試或換月份都不會成功
 */
function describeError(err) {
  if (/API 錯誤 \[190\]/.test(err.message)) {
    return { message: 'Token 無效或已過期，請至 Meta Developer 重新產生。', fatal: true };
  }
  return { message: err.message.split('\n')[0], fatal: false };
}

/**
 * 取得「上一期」觸及摘要（優先讀快取；沒有才呼叫 Meta API）
 * 失敗不影響主報告，回傳 available:false
 */
async function buildPrevPeriodSummary(brandKey, startDate, endDate, currKpi, onProgress) {
  const prev = getPreviousPeriod(startDate, endDate);
  try {
    const a = await getPeriodAnalysis(brandKey, prev.startDate, prev.endDate, onProgress);
    const k = a.kpi;
    const reliable = isReliable(a);
    return {
      ...prev,
      available: true,
      reliable,
      totalReach: k.totalReach,
      totalPosts: k.totalPosts,
      overallEngagementRate: k.overallEngagementRate,
      reachDeltaPct: reliable ? ((currKpi.totalReach - k.totalReach) / k.totalReach) * 100 : null,
    };
  } catch (err) {
    console.error('[Prev] 取得上一期失敗:', err.message);
    return { ...prev, available: false, reliable: false, error: err.message };
  }
}

// ===== 品牌設定對照 =====
const BRANDS = {
  fpg: {
    key: 'fpg',
    name: '台塑便利家',
    pageId: process.env.FPG_PAGE_ID || process.env.FB_PAGE_ID,
    accessToken: process.env.FPG_ACCESS_TOKEN || process.env.FB_PAGE_ACCESS_TOKEN,
  },
  ecoco: {
    key: 'ecoco',
    name: 'ECOCO',
    pageId: process.env.ECOCO_PAGE_ID || process.env.FB_PAGE_ID,
    accessToken: process.env.ECOCO_ACCESS_TOKEN || process.env.FB_PAGE_ACCESS_TOKEN,
  },
};

// 取得可用品牌清單 API
app.get('/api/brands', (req, res) => {
  const available = Object.values(BRANDS)
    .filter(b => b.pageId && b.accessToken)
    .map(b => ({ key: b.key, name: b.name }));
  res.json({ brands: available });
});

// 取得歷史報告 API：依「品牌 × 期間」分組
app.get('/api/reports', async (req, res) => {
  try {
    res.json(groupReports(await listArtifacts(outputDir), Object.values(BRANDS)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Cache for generated reports data so PPTX can access full data without re-fetching
const reportDataCache = {};

// 步驟代號，顯示名稱與圖示由前端決定
const GENERATE_STEPS = ['fetch', 'previous', 'comments', 'insights', 'files'];
const AI_STEPS = ['comments', 'insights'];

app.post('/api/generate', async (req, res) => {
  const { startDate, endDate, brand, selectedSections } = req.body || {};

  if (!startDate || !endDate) {
    return res.status(400).json({ success: false, message: '請提供起始與結束日期' });
  }

  // 取得品牌設定
  const brandKey = (brand || 'fpg').toLowerCase();
  const brandConfig = BRANDS[brandKey];
  if (!brandConfig || !brandConfig.pageId || !brandConfig.accessToken) {
    return res.status(400).json({ success: false, message: `品牌 "${brand}" 設定不完整或不存在。請檢查 .env 設定。` });
  }

  const geminiApiKey = process.env.GEMINI_API_KEY;
  const stream = openProgressStream(req, res);
  const steps = GENERATE_STEPS.filter(s => geminiApiKey || !AI_STEPS.includes(s));
  // 數字一算好就跟著進度送出，讓使用者不必等 AI 分析跑完
  const ready = {};
  const reportStep = (step, detail = {}) => stream.progress({ steps, step, ...ready, ...detail });

  try {
    console.log(`[Web API] 品牌：${brandConfig.name} | 開始抓取 ${startDate} ~ ${endDate} 數據...`);

    reportStep('fetch');
    const { rawData, analysis: analysisResult } = await fetchAnalysis(
      brandKey, startDate, endDate, detail => reportStep('fetch', detail)
    );

    if (rawData.posts.length === 0) {
      return stream.finish({ success: false, message: '該期間沒有貼文數據，無法生成報告。' });
    }

    // 上一期觸及（選整月 → 上個月；其他區間 → 前一個等長區間）
    ready.kpi = analysisResult.kpi;
    reportStep('previous');
    analysisResult.prevPeriod = await buildPrevPeriodSummary(
      brandKey, startDate, endDate, analysisResult.kpi, detail => reportStep('previous', detail)
    );
    ready.prevPeriod = summarizeComparison(analysisResult, endDate);

    if (geminiApiKey) {
      // AI 留言分析（Gemini）
      console.log('[Web API] 正在進行 AI 留言分析...');
      reportStep('comments');
      analysisResult.commentInsights = await analyzeComments(
        analysisResult.posts, brandConfig.name, { geminiApiKey }
      );

      // AI 內容特徵分析（Gemini）
      console.log('[Web API] 正在進行 AI 內容特徵分析...');
      reportStep('insights');
      analysisResult.aiInsights = await analyzeInsights(
        analysisResult.posts, brandConfig.name, brandKey, { geminiApiKey }
      );
    } else {
      console.log('[Web API] 未設定 GEMINI_API_KEY，跳過 AI 分析。');
      analysisResult.commentInsights = null;
      analysisResult.aiInsights = null;
    }

    reportStep('files');
    // 保留完整分析結果，供後續產出簡報、補產檔案
    reportDataCache[`${brandKey}_${startDate}_${endDate}`] = analysisResult;
    await saveAnalysis(outputDir, brandKey, startDate, endDate, analysisResult, 'analysis');

    const html = new ReportGenerator(analysisResult, selectedSections).generate();
    const reportFileName = `${brandConfig.name}_${startDate}_to_${endDate}_社群成果分析報告.html`;
    const reportUrl = await saveArtifact(outputDir, reportFileName, html, 'text/html; charset=utf-8');
    const excelUrl = process.env.EXPORT_EXCEL !== 'false' ? await createExcel(analysisResult) : null;

    console.log(`[Web API] 報告生成成功：${reportFileName}`);

    stream.finish({
      success: true,
      reportUrl,
      excelUrl,
      kpi: analysisResult.kpi,
      prevPeriod: ready.prevPeriod,
      brandName: brandConfig.name,
    });
  } catch (err) {
    console.error('[Web API] 發生錯誤:', err);
    stream.finish({ success: false, message: describeError(err).message }, 500);
  }
});

/** 由分析結果輸出 Excel，回傳下載網址 */
async function createExcel(analysis) {
  const excelPath = await exportToExcel(analysis, outputDir, analysis.prevPeriod);
  return saveArtifact(
    outputDir,
    path.basename(excelPath),
    await fs.promises.readFile(excelPath),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
}

/** 取得先前產生報告時的分析資料（記憶體 → 快取檔） */
async function getReportAnalysis(brandKey, startDate, endDate) {
  const cacheKey = `${brandKey}_${startDate}_${endDate}`;
  if (!reportDataCache[cacheKey]) {
    const analysis = await loadReportAnalysis(outputDir, brandKey, startDate, endDate);
    if (analysis) reportDataCache[cacheKey] = analysis;
  }
  return reportDataCache[cacheKey] || null;
}

const MISSING_ANALYSIS_MESSAGE = '查無此期間的分析資料，請先重新產生一次報告。';

// 由既有分析資料補產 Excel，不重新抓取 Facebook
app.post('/api/generate-excel', async (req, res) => {
  try {
    const { startDate, endDate, brand } = req.body;
    if (!startDate || !endDate || !brand) {
      return res.status(400).json({ success: false, message: '參數不齊全' });
    }
    const brandKey = brand.toLowerCase();
    if (!BRANDS[brandKey]) {
      return res.status(400).json({ success: false, message: '無效的品牌' });
    }
    const analysis = await getReportAnalysis(brandKey, startDate, endDate);
    if (!analysis) {
      return res.status(400).json({ success: false, message: MISSING_ANALYSIS_MESSAGE });
    }
    res.json({ success: true, excelUrl: await createExcel(analysis) });
  } catch (err) {
    console.error('[Excel API] 發生錯誤:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/generate-pptx', async (req, res) => {
  try {
    const { startDate, endDate, brand } = req.body;
    if (!startDate || !endDate || !brand) {
      return res.status(400).json({ success: false, message: '參數不齊全' });
    }

    const brandKey = brand.toLowerCase();
    const brandConfig = BRANDS[brandKey];
    if (!brandConfig) {
      return res.status(400).json({ success: false, message: '無效的品牌' });
    }

    const analysisResult = await getReportAnalysis(brandKey, startDate, endDate);
    if (!analysisResult) {
      return res.status(400).json({ success: false, message: MISSING_ANALYSIS_MESSAGE });
    }

    const pptxName = `${brandConfig.name}_${startDate}_to_${endDate}_簡報報告.pptx`;
    const outputPath = path.join(outputDir, pptxName);

    const builder = new PptxBuilder();
    await builder.generate(analysisResult, outputPath);
    const pptxUrl = await saveArtifact(outputDir, pptxName, await fs.promises.readFile(outputPath), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');

    res.json({
      success: true,
      pptxUrl
    });

  } catch (err) {
    console.error('[PPTX API] 發生錯誤:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ===== 趨勢總覽 API =====
// 先一次回傳所有已有快取的月份，缺的標為 pending，再由前端逐月呼叫 /api/trends/month 補齊。
// 這樣畫面可以邊抓邊顯示，也不會因單一請求過久而逾時。

function toTrendPoint(analysis) {
  const { totalReach, totalEngagement, totalPosts } = analysis.kpi;
  return {
    // partial：超過三成貼文拿不到觸及數，數字可能偏低
    status: totalPosts === 0 || isReliable(analysis) ? 'ok' : 'partial',
    reach: totalReach || 0,
    engagement: totalReach > 0 ? parseFloat(((totalEngagement / totalReach) * 100).toFixed(1)) : 0,
  };
}

app.get('/api/trends', async (req, res) => {
  try {
    const monthCount = [3, 6, 12].includes(Number(req.query.months)) ? Number(req.query.months) : 6;
    // 前半段是上一期、後半段是本期，由舊到新
    const months = recentMonths(monthCount * 2);

    const brands = {};
    await Promise.all(Object.values(BRANDS).map(async (b) => {
      const configured = Boolean(b.pageId && b.accessToken);
      const points = configured
        ? await Promise.all(months.map(async (m) => {
          const cached = await loadUsableAnalysis(outputDir, b.key, m.start, m.end);
          return cached ? toTrendPoint(cached) : { status: 'pending' };
        }))
        : [];
      brands[b.key] = { name: b.name, configured, points };
    }));

    res.json({ success: true, monthCount, months, brands });
  } catch (err) {
    console.error('[Trends API] 錯誤:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/trends/month', async (req, res) => {
  const brandKey = String(req.query.brand || '').toLowerCase();
  const brandConfig = Object.hasOwn(BRANDS, brandKey) ? BRANDS[brandKey] : null;
  const match = String(req.query.month || '').match(/^(\d{4})\/(0[1-9]|1[0-2])$/);
  if (!brandConfig || !brandConfig.pageId || !brandConfig.accessToken || !match) {
    return res.status(400).json({ success: false, message: '品牌或月份不正確' });
  }
  const { start, end } = monthRange(Number(match[1]), Number(match[2]));
  try {
    const analysis = await getPeriodAnalysis(brandKey, start, end);
    res.json({ success: true, point: toTrendPoint(analysis) });
  } catch (err) {
    console.error(`[Trends] ${brandConfig.name} ${req.query.month} API 錯誤:`, err.message);
    res.status(502).json({ success: false, ...describeError(err) });
  }
});

// ===== 比較模式 API =====

/**
 * 將貼文依週分組，回傳每週的觸及與互動率
 */
function groupPostsByWeek(posts, startStr, endStr) {
  const start = dayStart(startStr);
  const end = dayEnd(endStr);
  const totalDays = Math.ceil((end - start) / 86400000);
  const weekCount = Math.ceil(totalDays / 7);

  const weeks = [];
  for (let w = 0; w < weekCount; w++) {
    weeks.push({ reach: 0, engagement: 0, posts: 0 });
  }

  posts.forEach(p => {
    const d = new Date(p.createdTime);
    const dayOffset = Math.floor((d - start) / 86400000);
    const weekIdx = Math.min(Math.floor(dayOffset / 7), weekCount - 1);
    if (weekIdx >= 0 && weekIdx < weekCount) {
      weeks[weekIdx].reach += p.reach || 0;
      weeks[weekIdx].engagement += p.totalEngagement || 0;
      weeks[weekIdx].posts++;
    }
  });

  return {
    labels: weeks.map((_, i) => `第${i + 1}週`),
    reach: weeks.map(w => w.reach),
    engagement: weeks.map(w => w.reach > 0 ? parseFloat(((w.engagement / w.reach) * 100).toFixed(1)) : 0),
  };
}

function padArray(arr, len) {
  const result = [...arr];
  while (result.length < len) result.push(0);
  return result.slice(0, len);
}

app.get('/api/trends/compare', async (req, res) => {
  let stream;
  try {
    const { startA, endA, startB, endB, brand } = req.query;
    if (!startA || !endA || !startB || !endB) {
      return res.status(400).json({ success: false, message: '請提供完整的兩個期間日期 (startA, endA, startB, endB)' });
    }

    const brandFilter = (brand || 'all').toLowerCase();
    const brandsToFetch = brandFilter === 'all'
      ? Object.entries(BRANDS).filter(([, b]) => b.pageId && b.accessToken)
      : Object.entries(BRANDS).filter(([k, b]) => k === brandFilter && b.pageId && b.accessToken);

    if (brandsToFetch.length === 0) {
      return res.status(400).json({ success: false, message: '無可用品牌或指定品牌未設定' });
    }

    stream = openProgressStream(req, res);
    const totalJobs = brandsToFetch.length * 2;
    let doneJobs = 0;

    async function fetchPeriodData(periodName, start, end) {
      let allPosts = [];
      let totalReach = 0;
      let totalEngagement = 0;

      for (const [bKey, bCfg] of brandsToFetch) {
        const label = `${bCfg.name} 期間 ${periodName}`;
        const analysis = await getPeriodAnalysis(bKey, start, end,
          detail => stream.progress({ done: doneJobs, jobs: totalJobs, label, ...detail }));
        stream.progress({ done: ++doneJobs, jobs: totalJobs, label });

        totalReach += analysis.kpi.totalReach || 0;
        totalEngagement += analysis.kpi.totalEngagement || 0;
        if (analysis.posts) allPosts = allPosts.concat(analysis.posts);
      }

      const totalPosts = allPosts.length;
      const avgEngagement = totalReach > 0 ? ((totalEngagement / totalReach) * 100) : 0;
      const avgReachPerPost = totalPosts > 0 ? Math.round(totalReach / totalPosts) : 0;
      const weekly = groupPostsByWeek(allPosts, start, end);

      // Top 3 posts by reach
      const topPosts = [...allPosts]
        .sort((a, b) => (b.reach || 0) - (a.reach || 0))
        .slice(0, 3)
        .map(p => ({
          title: (p.title || (p.message || '').substring(0, 40) || '(無文字)'),
          reach: p.reach || 0,
          engagementRate: p.reach > 0 ? parseFloat(((p.totalEngagement || 0) / p.reach * 100).toFixed(1)) : 0,
          permalink: p.permalink || '',
        }));

      return { totalReach, totalEngagement, totalPosts, avgEngagement: parseFloat(avgEngagement.toFixed(1)), avgReachPerPost, topPosts, weekly };
    }

    const [dataA, dataB] = await Promise.all([
      fetchPeriodData('A', startA, endA),
      fetchPeriodData('B', startB, endB),
    ]);

    function calcDeltaObj(curr, prev) {
      if (prev === 0) return { value: curr > 0 ? 999 : 0, direction: curr > 0 ? 'up' : 'flat' };
      const pct = ((curr - prev) / Math.abs(prev)) * 100;
      return { value: parseFloat(pct.toFixed(1)), direction: pct > 0.5 ? 'up' : pct < -0.5 ? 'down' : 'flat' };
    }

    const maxWeeks = Math.max(dataA.weekly.labels.length, dataB.weekly.labels.length);
    const weekLabels = [];
    for (let i = 0; i < maxWeeks; i++) weekLabels.push(`第${i + 1}週`);

    stream.finish({
      success: true,
      periodA: {
        label: `${startA} — ${endA}`,
        totalReach: dataA.totalReach,
        avgEngagement: dataA.avgEngagement,
        totalPosts: dataA.totalPosts,
        avgReachPerPost: dataA.avgReachPerPost,
        topPosts: dataA.topPosts,
      },
      periodB: {
        label: `${startB} — ${endB}`,
        totalReach: dataB.totalReach,
        avgEngagement: dataB.avgEngagement,
        totalPosts: dataB.totalPosts,
        avgReachPerPost: dataB.avgReachPerPost,
        topPosts: dataB.topPosts,
      },
      delta: {
        reach: calcDeltaObj(dataB.totalReach, dataA.totalReach),
        engagement: calcDeltaObj(dataB.avgEngagement, dataA.avgEngagement),
        posts: calcDeltaObj(dataB.totalPosts, dataA.totalPosts),
        avgReachPerPost: calcDeltaObj(dataB.avgReachPerPost, dataA.avgReachPerPost),
      },
      weeklyBreakdown: {
        labels: weekLabels,
        periodA: { reach: padArray(dataA.weekly.reach, maxWeeks), engagement: padArray(dataA.weekly.engagement, maxWeeks) },
        periodB: { reach: padArray(dataB.weekly.reach, maxWeeks), engagement: padArray(dataB.weekly.engagement, maxWeeks) },
      },
    });
  } catch (err) {
    console.error('[Compare API] 錯誤:', err.message);
    const body = { success: false, message: describeError(err).message };
    if (stream) stream.finish(body, 500);
    else res.status(500).json(body);
  }
});

if (isVercel && !isBlobEnabled) {
  console.error('[Setup] Vercel Blob 未連結，請連接私有 Blob 儲存空間。');
}

if (!isVercel) app.listen(PORT, () => {
  console.log('='.repeat(50));
  console.log(`🌐 Web Server 啟動成功！`);
  console.log(`🚀 請在瀏覽器開啟: http://localhost:${PORT}`);
  console.log('='.repeat(50));
  // 顯示已偵測到的品牌
  Object.values(BRANDS).forEach(b => {
    const status = (b.pageId && b.accessToken) ? '✅ 已設定' : '❌ 未設定';
    console.log(`  ${status} ${b.name}`);
  });
  console.log('='.repeat(50));
});

module.exports = app;
