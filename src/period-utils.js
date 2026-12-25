/**
 * 期間工具：以純字串/UTC 運算，避免 toISOString() 在 UTC+8 造成差一天
 */
const pad = (n) => String(n).padStart(2, '0');
const fmtYMD = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parseYMD = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

/**
 * 取得「上一期」：
 * - 選取範圍剛好是單一整月 → 上個月整月（10月 → 9月）
 * - 其他任意區間 → 緊接在前、天數相同的區間
 */
function getPreviousPeriod(startStr, endStr) {
  const s = parseYMD(startStr);
  const e = parseYMD(endStr);
  const lastOfMonth = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth() + 1, 0));
  const isFullMonth =
    s.getUTCDate() === 1 &&
    s.getUTCFullYear() === e.getUTCFullYear() &&
    s.getUTCMonth() === e.getUTCMonth() &&
    e.getTime() === lastOfMonth.getTime();

  if (isFullMonth) {
    const ps = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() - 1, 1));
    const pe = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), 0));
    return { type: 'month', startDate: fmtYMD(ps), endDate: fmtYMD(pe), label: `${ps.getUTCMonth() + 1}月` };
  }
  const days = Math.round((e - s) / 86400000) + 1;
  const pe = new Date(s.getTime() - 86400000);
  const ps = new Date(pe.getTime() - (days - 1) * 86400000);
  return { type: 'period', startDate: fmtYMD(ps), endDate: fmtYMD(pe), label: '前一期' };
}

// ===== 台灣時區 =====
// 主機可能跑在 UTC（例如 Vercel），因此日期邊界一律明確以 +08:00 計算，
// 否則每月 1 日早上 8 點前的貼文會被算進上個月。
const TIME_ZONE = 'Asia/Taipei';
const dayStart = (ymd) => new Date(`${ymd}T00:00:00+08:00`);
const dayEnd = (ymd) => new Date(`${ymd}T23:59:59+08:00`);
const todayYMD = (now = new Date()) => fmtYMD(new Date(now.getTime() + 8 * 3600000));

/** 單一月份的起訖日，month 為 1–12 */
function monthRange(year, month) {
  return {
    start: fmtYMD(new Date(Date.UTC(year, month - 1, 1))),
    end: fmtYMD(new Date(Date.UTC(year, month, 0))),
  };
}

/** 近 N 個月（含本月），由舊到新 */
function recentMonths(count, now = new Date()) {
  const today = todayYMD(now);
  const [y, m] = today.split('-').map(Number);
  const months = [];
  for (let i = count - 1; i >= 0; i--) {
    const first = new Date(Date.UTC(y, m - 1 - i, 1));
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth() + 1;
    const range = monthRange(year, month);
    months.push({ label: `${year}/${pad(month)}`, ...range, inProgress: range.end >= today });
  }
  return months;
}

module.exports = {
  getPreviousPeriod, fmtYMD, parseYMD,
  TIME_ZONE, dayStart, dayEnd, todayYMD, monthRange, recentMonths,
};
