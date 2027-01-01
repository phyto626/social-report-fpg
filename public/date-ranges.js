/**
 * 日期快選與區間說明
 * 一律用「年、月、日」數字運算，不經過 toISOString()，避免台灣時區差一天。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DateRanges = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const ymd = (y, m, d) => new Date(y, m, d); // m 從 0 起算；超出範圍會自動進位
  const lastDay = (y, m) => ymd(y, m + 1, 0).getDate();
  const parse = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return ymd(y, m - 1, d);
  };
  const dayCount = (start, end) => Math.round((parse(end) - parse(start)) / 86400000) + 1;
  const range = (start, end) => ({ start: fmt(start), end: fmt(end) });
  const wholeMonth = (y, m) => range(ymd(y, m, 1), ymd(y, m + 1, 0));

  /** 報告期間快選 */
  function preset(type, today = new Date()) {
    const y = today.getFullYear();
    const m = today.getMonth();
    if (type === 'lastMonth') return wholeMonth(y, m - 1);
    if (type === 'thisMonth') return range(ymd(y, m, 1), today);
    if (type === 'lastQuarter') {
      const q = Math.floor(m / 3) * 3;
      return range(ymd(y, q - 3, 1), ymd(y, q, 0));
    }
    throw new Error('未知的快選：' + type);
  }

  /** 比較模式快選：a 為基準期、b 為比較期。「至今」類的 a 只取到同一天，兩邊才公平 */
  function comparison(type, today = new Date()) {
    const y = today.getFullYear();
    const m = today.getMonth();
    const d = today.getDate();
    if (type === 'lastMonth') return { a: wholeMonth(y, m - 2), b: wholeMonth(y, m - 1) };
    if (type === 'mom') {
      const prev = ymd(y, m - 1, 1);
      const end = Math.min(d, lastDay(prev.getFullYear(), prev.getMonth()));
      return {
        a: range(prev, ymd(prev.getFullYear(), prev.getMonth(), end)),
        b: range(ymd(y, m, 1), today),
      };
    }
    if (type === 'qoq') {
      const q = Math.floor(m / 3) * 3;
      const b = range(ymd(y, q, 1), today);
      const sameLength = ymd(y, q - 3, dayCount(b.start, b.end));
      const quarterEnd = ymd(y, q, 0);
      return { a: range(ymd(y, q - 3, 1), sameLength < quarterEnd ? sameLength : quarterEnd), b };
    }
    if (type === 'yoy') {
      return {
        a: range(ymd(y - 1, m, 1), ymd(y - 1, m, Math.min(d, lastDay(y - 1, m)))),
        b: range(ymd(y, m, 1), today),
      };
    }
    throw new Error('未知的快選：' + type);
  }

  function isWholeMonth(start, end) {
    const s = parse(start);
    const month = wholeMonth(s.getFullYear(), s.getMonth());
    return month.start === start && month.end === end;
  }

  /** 給人看的期間名稱：整月顯示「2026 年 11 月」，其餘顯示起訖日 */
  function label(start, end) {
    if (isWholeMonth(start, end)) {
      const s = parse(start);
      return `${s.getFullYear()} 年 ${s.getMonth() + 1} 月`;
    }
    return `${start.replaceAll('-', '/')} – ${end.replaceAll('-', '/')}`;
  }

  // 與後端 getPreviousPeriod 的規則相同：整月對上月，其他區間對前 N 天。
  function describe(start, end) {
    const days = dayCount(start, end);
    const whole = isWholeMonth(start, end);
    const previous = whole && preset('lastMonth', parse(start));
    const basis = whole ? label(previous.start, previous.end) : `前 ${days} 天`;
    return { days, whole, label: label(start, end), basis };
  }

  return { preset, comparison, isWholeMonth, label, dayCount, describe };
});
