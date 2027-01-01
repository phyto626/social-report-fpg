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
const { loadPostImages } = require('./src/post-images');
const { analyzeComments } = require('./src/comment-analyzer');
const { analyzeInsights } = require('./src/insight-analyzer');
const { getPreviousPeriod, monthRange, recentMonths } = require('./src/period-utils');
const { isVercel, isBlobEnabled, saveArtifact, readArtifactDetails, listArtifacts } = require('./src/artifact-storage');
const { loadReportAnalysis, loadUsableAnalysis, saveAnalysis } = require('./src/analysis-cache');
const { isReliable, missingReachRatio, comparePreviousReach } = require('./src/period-comparison');
const { groupReports } = require('./src/report-library');
const { weeklyBreakdown } = require('./src/weekly-breakdown');
const { openProgressStream } = require('./src/progress-stream');
const { normalizeSections, describeAiGaps } = require('./src/report-content');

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

const createFbApi = ({ pageId, accessToken }) => new FacebookAPI({
  pageId,
  accessToken,
  apiVersion: process.env.FB_API_VERSION || 'v21.0',
});

async function fetchAnalysis(brandKey, startDate, endDate, onProgress) {
  const brandConfig = BRANDS[brandKey];
  console.log(`[Meta] ${brandConfig.name} ${startDate}~${endDate} → 從 Meta API 抓取...`);
  const fetchedAt = new Date().toISOString();
  const rawData = await createFbApi(brandConfig).fetchAllData(startDate, endDate, onProgress);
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
async function buildPrevPeriodSummary(brandKey, startDate, endDate, onProgress) {
  const prev = getPreviousPeriod(startDate, endDate);
  try {
    const a = await getPeriodAnalysis(brandKey, prev.startDate, prev.endDate, onProgress);
    const k = a.kpi;
    return {
      ...prev,
      available: true,
      reliable: isReliable(a),
      missingReachRatio: missingReachRatio(a),
      totalReach: k.totalReach,
      totalPosts: k.totalPosts,
      overallEngagementRate: k.overallEngagementRate,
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

// 只回傳設定狀態。金鑰有效性要等 Gemini 實際回應才能確認。
const getGeminiApiKey = () => process.env.GEMINI_API_KEY?.trim();

// 取得可用品牌清單 API
app.get('/api/brands', (req, res) => {
  const available = Object.values(BRANDS)
    .filter(b => b.pageId && b.accessToken)
    .map(b => ({ key: b.key, name: b.name }));
  res.set('Cache-Control', 'no-store').json({ brands: available, geminiConfigured: Boolean(getGeminiApiKey()) });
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
const AI_FIELDS = { comments: 'commentInsights', insights: 'aiInsights' };

function retryVersionFor(analysis, section) {
  if (!analysis?.sections?.[section] || analysis[AI_FIELDS[section]]?.source !== 'error') return null;
  if (section === 'insights' && !(analysis.posts?.length >= 3)) return null;
  return analysis.fetchedAt || null;
}

app.post('/api/generate', async (req, res) => {
  const { startDate, endDate, brand, selectedSections, retryCommentsFor, retryInsightsFor } = req.body || {};

  if (!startDate || !endDate) {
    return res.status(400).json({ success: false, message: '請提供起始與結束日期' });
  }

  if (retryCommentsFor !== undefined && retryInsightsFor !== undefined) {
    return res.status(400).json({ success: false, message: '一次只能重試一個章節。' });
  }

  // 取得品牌設定
  const brandKey = (brand || 'fpg').toLowerCase();
  const brandConfig = BRANDS[brandKey];
  if (!brandConfig || !brandConfig.pageId || !brandConfig.accessToken) {
    return res.status(400).json({ success: false, message: `品牌 "${brand}" 設定不完整或不存在。請檢查 .env 設定。` });
  }

  const geminiApiKey = getGeminiApiKey();
  const stream = openProgressStream(req, res);
  const retrySection = retryCommentsFor !== undefined ? 'comments' : retryInsightsFor !== undefined ? 'insights' : null;
  const retryVersion = retrySection === 'comments' ? retryCommentsFor : retryInsightsFor;
  const retrying = Boolean(retrySection);
  const sections = normalizeSections(selectedSections);
  const steps = retrying ? [retrySection, 'files'] : GENERATE_STEPS.filter(s => !AI_FIELDS[s] || (geminiApiKey && sections[s]));
  // 數字一算好就跟著進度送出，讓使用者不必等 AI 分析跑完
  const ready = {};
  const reportStep = (step, detail = {}) => stream.progress({ steps, step, ...ready, ...detail });

  try {
    let analysisResult;
    if (retrying) {
      // 只接受原存檔的時間戳，不信任前端提供的貼文、留言、章節或 AI 資料。
      if (!geminiApiKey || typeof retryVersion !== 'string' || !retryVersion ||
          ![startDate, endDate].every(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))) {
        return stream.finish({ success: false, message: '請確認報告日期、版本與 Gemini 設定。' }, 400);
      }
      analysisResult = await loadReportAnalysis(outputDir, brandKey, startDate, endDate);
      if (retryVersionFor(analysisResult, retrySection) !== retryVersion) {
        return stream.finish({ success: false, message: '報告已更新或此章節無需重試。請重新開啟報告。' }, 409);
      }
      ready.kpi = analysisResult.kpi;
    } else {
      reportStep('fetch');
      const { analysis } = await fetchAnalysis(
        brandKey, startDate, endDate, detail => reportStep('fetch', detail)
      );
      if (!analysis.posts.length) {
        return stream.finish({ success: false, message: '該期間沒有貼文數據，無法生成報告。' });
      }
      analysisResult = analysis;
      analysisResult.sections = sections;
      analysisResult.commentInsights = null;
      analysisResult.aiInsights = null;
      ready.kpi = analysisResult.kpi;
      reportStep('previous');
      analysisResult.prevPeriod = await buildPrevPeriodSummary(
        brandKey, startDate, endDate, detail => reportStep('previous', detail)
      );
    }
    ready.prevPeriod = comparePreviousReach(analysisResult);

    const aiErrors = {};
    const aiOptions = (section) => ({
      geminiApiKey,
      retrying,
      onFailure: reason => { aiErrors[section] = reason; },
    });
    if (steps.includes('comments')) {
      console.log('[Web API] 正在進行 AI 留言分析...');
      reportStep('comments');
      analysisResult.commentInsights = await analyzeComments(
        analysisResult.posts, brandConfig.name, aiOptions('comments')
      );
    }
    if (steps.includes('insights')) {
      console.log('[Web API] 正在進行 AI 內容特徵分析...');
      reportStep('insights');
      analysisResult.aiInsights = await analyzeInsights(
        analysisResult.posts, brandConfig.name, brandKey, aiOptions('insights')
      );
    }

    if (retrying) {
      const field = AI_FIELDS[retrySection];
      if (analysisResult[field]?.source !== 'gemini') {
        const reason = aiErrors[retrySection] || '未取得有效的分析結果';
        return stream.finish({ success: false, message: `${reason}，原報告未變更。` }, 502);
      }
      // 分析期間有其他人重新產報時，不用舊資料蓋過新報告。
      const latest = await loadReportAnalysis(outputDir, brandKey, startDate, endDate);
      if (retryVersionFor(latest, retrySection) !== retryVersion) {
        return stream.finish({ success: false, message: '報告版本已變更，請重新開啟報告。' }, 409);
      }
      // 另一章節可能已在這段時間補齊，只替換本次重試的結果。
      latest[field] = analysisResult[field];
      analysisResult = latest;
    }
    reportStep('files');
    const html = new ReportGenerator(analysisResult).generate();
    const saved = await saveAnalysis(outputDir, brandKey, startDate, endDate, analysisResult, 'analysis', { required: retrying });
    reportDataCache[`${brandKey}_${startDate}_${endDate}`] = analysisResult;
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
      retryCommentsFor: saved ? retryVersionFor(analysisResult, 'comments') : null,
      retryInsightsFor: saved ? retryVersionFor(analysisResult, 'insights') : null,
      aiGaps: describeAiGaps(analysisResult, Boolean(geminiApiKey), aiErrors),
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
  // 其他 Vercel 執行個體可能剛補完留言，補產簡報時以持久化版本為準。
  if (isBlobEnabled) return loadReportAnalysis(outputDir, brandKey, startDate, endDate);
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

    const fbApi = createFbApi(brandConfig);
    const builder = new PptxBuilder({ loadImages: (posts) => loadPostImages(posts, (id) => fbApi.getPictureUrl(id)) });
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
      let isPartialReach = false;

      for (const [bKey, bCfg] of brandsToFetch) {
        const label = `${bCfg.name} 期間 ${periodName}`;
        const analysis = await getPeriodAnalysis(bKey, start, end,
          detail => stream.progress({ done: doneJobs, jobs: totalJobs, label, ...detail }));
        stream.progress({ done: ++doneJobs, jobs: totalJobs, label });

        totalReach += analysis.kpi.totalReach || 0;
        totalEngagement += analysis.kpi.totalEngagement || 0;
        if (analysis.kpi.totalPosts > 0 && !isReliable(analysis)) isPartialReach = true;
        if (analysis.posts) allPosts = allPosts.concat(analysis.posts.map(p => ({ ...p, brandKey: bKey })));
      }

      const totalPosts = allPosts.length;
      const avgEngagement = totalReach > 0 ? ((totalEngagement / totalReach) * 100) : 0;
      const avgReachPerPost = totalPosts > 0 ? Math.round(totalReach / totalPosts) : 0;
      const weeks = weeklyBreakdown(allPosts, start, end);

      // Top 3 posts by reach
      const topPosts = [...allPosts]
        .sort((a, b) => (b.reach || 0) - (a.reach || 0))
        .slice(0, 3)
        .map(p => ({
          title: (p.title || (p.message || '').substring(0, 40) || '(無文字)'),
          reach: p.reach || 0,
          engagementRate: p.reach > 0 ? parseFloat(((p.totalEngagement || 0) / p.reach * 100).toFixed(1)) : 0,
          permalink: p.permalink || '',
          brandKey: p.brandKey,
        }));

      return {
        totalReach, totalPosts, avgReachPerPost, topPosts, weeks, isPartialReach,
        avgEngagement: parseFloat(avgEngagement.toFixed(1)),
        days: weeks.reduce((n, w) => n + w.days, 0),
        inProgress: weeks.some(w => w.inProgress),
      };
    }

    const [dataA, dataB] = await Promise.all([
      fetchPeriodData('A', startA, endA),
      fetchPeriodData('B', startB, endB),
    ]);

    stream.finish({ success: true, periodA: dataA, periodB: dataB });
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

if (!isVercel && require.main === module) app.listen(PORT, () => {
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
