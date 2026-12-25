/**
 * 歷史報告整理：把散落的檔案歸成「品牌 × 期間」一組
 */
const { cacheFileName } = require('./analysis-cache');
const { monthRange } = require('./period-utils');

const FILE_TYPES = { '.html': 'html', '.xlsx': 'excel', '.pptx': 'pptx' };

function parseReportName(name) {
  // Web 版：品牌_2026-11-01_to_2026-11-30_…
  const range = name.match(/^(.+)_(\d{4}-\d{2}-\d{2})_to_(\d{4}-\d{2}-\d{2})_/);
  if (range) return { brandName: range[1], startDate: range[2], endDate: range[3] };
  // CLI 版：品牌_2026-11_…
  const month = name.match(/^(.+)_(\d{4})-(\d{2})_/);
  if (month) {
    const { start, end } = monthRange(Number(month[2]), Number(month[3]));
    return { brandName: month[1], startDate: start, endDate: end };
  }
  return null;
}

/**
 * @param {{name: string, url: string, time: number}[]} files
 * @param {{key: string, name: string}[]} brands
 */
function groupReports(files, brands) {
  const names = new Set(files.map(f => f.name));
  const groups = new Map();
  const others = [];

  for (const file of files) {
    const type = FILE_TYPES[file.name.slice(file.name.lastIndexOf('.'))];
    if (!type) continue;
    const meta = parseReportName(file.name);
    if (!meta) {
      others.push({ ...file, type });
      continue;
    }
    const id = `${meta.brandName}|${meta.startDate}|${meta.endDate}`;
    if (!groups.has(id)) {
      const brandKey = brands.find(b => b.name === meta.brandName)?.key || null;
      groups.set(id, {
        ...meta,
        brandKey,
        // 有當時的分析資料，就能補產 Excel／PPTX，不必重抓 Facebook
        canRebuild: Boolean(brandKey) && names.has(cacheFileName(brandKey, meta.startDate, meta.endDate, 'analysis')),
        files: {},
      });
    }
    groups.get(id).files[type] = { name: file.name, url: file.url, time: file.time };
  }

  const list = [...groups.values()].map(group => {
    const { html, excel, pptx } = group.files;
    // 報告重新產生後，舊的附檔數字就對不上了，改為重新補產
    const isOutdated = f => f && html && group.canRebuild && f.time < html.time;
    const files = {
      html: html || null,
      excel: isOutdated(excel) ? null : excel || null,
      pptx: isOutdated(pptx) ? null : pptx || null,
    };
    return { ...group, files, time: Math.max(...[html, excel, pptx].filter(Boolean).map(f => f.time)) };
  });

  list.sort((a, b) => b.endDate.localeCompare(a.endDate) || b.startDate.localeCompare(a.startDate) || b.time - a.time);
  others.sort((a, b) => b.time - a.time);
  return { groups: list, others };
}

module.exports = { groupReports, parseReportName };
