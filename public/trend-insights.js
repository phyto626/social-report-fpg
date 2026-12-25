/**
 * 趨勢圖的一句話結論
 *
 * 只拿「已經結束、而且資料完整」的月份來比；進行中的月份天數不足，不下結論。
 * 回傳 { state, lead, key, tail, index }：
 * - state：ok｜pending（還在抓）｜blocked（資料不足，lead 說明原因）
 * - lead + key + tail 組成一句話，key 是要強調的部分
 * - index：這句話在講哪個月（對應 months 的位置），供圖上標示
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TrendInsights = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const METRICS = {
    reach: {
      name: '觸及',
      format: (v) => v.toLocaleString('zh-TW'),
      // 觸及是數量，用百分比說明增減
      change: (now, before) => {
        if (before === 0) return null;
        const pct = ((now - before) / before) * 100;
        const abs = Math.abs(pct);
        return { size: pct, flat: abs < 1, text: `${abs >= 10 ? Math.round(abs) : abs.toFixed(1)}%` };
      },
      words: { down: '少', up: '多' },
    },
    engagement: {
      name: '互動率',
      format: (v) => `${v}%`,
      // 互動率本身就是百分比，用「個百分點」避免誤讀
      change: (now, before) => {
        const diff = Math.round((now - before) * 10) / 10;
        return { size: diff, flat: diff === 0, text: ` ${Math.abs(diff).toFixed(1)} 個百分點` };
      },
      words: { down: '低', up: '高' },
    },
  };

  const monthName = (m) => `${Number(m.label.slice(5))} 月`;

  /**
   * @param {{label: string, inProgress: boolean}[]} months 前半上一期、後半本期，由舊到新
   * @param {{status: string, reach?: number, engagement?: number}[]} points 與 months 等長
   * @param {number} count 本期月數
   * @param {'reach'|'engagement'} metric
   */
  function describe(months, points, count, metric) {
    const { name, format, change, words } = METRICS[metric];
    let latest = months.length - 1;
    while (latest > 0 && months[latest].inProgress) latest--;
    const before = latest - 1;
    const blocked = (lead) => ({ state: 'blocked', lead, key: '', tail: '', index: null });

    for (const i of [latest, before]) {
      const status = points[i]?.status;
      if (status === 'pending') return { state: 'pending', lead: '', key: '', tail: '', index: null };
      if (status === 'error') return blocked(`${monthName(months[i])}抓取失敗，暫時無法比較。`);
      if (status !== 'ok') return blocked(`${monthName(months[i])}有貼文缺觸及數，暫不下結論。`);
    }

    const now = points[latest][metric];
    const delta = change(now, points[before][metric]);
    const lead = `${monthName(months[latest])}${name} ${format(now)}，`;
    const than = monthName(months[before]);
    if (!delta) return { state: 'ok', lead, key: `${than}沒有觸及數據可比較`, tail: '。', index: latest };
    if (delta.flat) return { state: 'ok', lead, key: `與 ${than}大致持平`, tail: '。', index: latest };

    const direction = delta.size < 0 ? 'down' : 'up';
    const key = `比 ${than}${words[direction]}${/^\d/.test(delta.text) ? ' ' : ''}${delta.text}`;
    return { state: 'ok', lead, key, tail: `${rank(direction)}。`, index: latest };

    /** 在畫面顯示的完整月份裡，這次變化或這個數字是不是極值 */
    function rank(dir) {
      const shown = [];
      for (let i = count; i <= latest; i++) shown.push(points[i]);
      // 有缺月，或月份太少，就不宣稱「最大」「最高」
      if (shown.length < 4 || shown.some(p => p.status !== 'ok')) return '';
      const values = shown.map(p => p[metric]);
      const steps = values.slice(1).map((v, i) => change(v, values[i])?.size ?? 0);
      const pick = dir === 'down' ? Math.min : Math.max;
      const isUnique = (list, v) => list.filter(x => x === v).length === 1;
      const lastStep = steps[steps.length - 1];
      const span = `近 ${shown.length} 個月`;
      if (lastStep === pick(...steps) && isUnique(steps, lastStep)) return `，是${span}最大${dir === 'down' ? '跌幅' : '漲幅'}`;
      if (now === pick(...values) && isUnique(values, now)) return `，是${span}最${dir === 'down' ? '低' : '高'}`;
      return '';
    }
  }

  return { describe };
});
