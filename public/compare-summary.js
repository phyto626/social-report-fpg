/**
 * 增減的算法與比較頁的「數據摘要」
 *
 * 只寫算得出來的事實，不給套版建議。
 * - 觸及：百分比
 * - 互動率：百分點（本身已經是百分比，再算百分比會誤讀）
 * - 篇數：差幾篇
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CompareSummary = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const round1 = (n) => Math.round(n * 10) / 10;

  /** @returns {{direction: 'up'|'down'|'flat'|'none', amount: string}} none 代表基準是 0，無法計算 */
  const toDelta = (size, amount) => ({ direction: size > 0 ? 'up' : size < 0 ? 'down' : 'flat', amount });

  const change = {
    percent(now, before) {
      if (before === 0) return now === 0 ? toDelta(0, '') : { direction: 'none', amount: '' };
      const pct = round1(((now - before) / before) * 100);
      return toDelta(pct, `${Math.abs(pct).toFixed(1)}%`);
    },
    points(now, before) {
      const diff = round1(now - before);
      return toDelta(diff, `${Math.abs(diff).toFixed(1)} 個百分點`);
    },
    posts(now, before) {
      return toDelta(now - before, `${Math.abs(now - before)} 篇`);
    },
  };

  const num = (n) => n.toLocaleString('zh-TW');

  /** 觸及 = 篇數 × 單篇觸及，用這個關係拆出差距主要落在哪一邊 */
  function reachDriver(a, b) {
    const total = Math.log(b.totalReach / a.totalReach);
    const byPosts = Math.log(b.totalPosts / a.totalPosts);
    const share = (total - byPosts) / total; // 單篇觸及佔的比重
    const fell = total < 0;
    if (b.totalPosts === a.totalPosts) return '差距都在單篇觸及';
    if (share > 1) return fell ? '發文變多，但單篇觸及掉得更多' : '發文變少，但單篇觸及拉高了';
    if (share < 0) return fell ? '單篇觸及變高，但發文少了更多' : '單篇觸及變低，靠發文量補上';
    if (share >= 0.7) return '差距主要在單篇觸及，不在發文量';
    if (share <= 0.3) return '差距主要在發文量，不在單篇觸及';
    return '發文量和單篇觸及都有影響';
  }

  /**
   * @param {{totalReach, avgEngagement, totalPosts, avgReachPerPost, days, inProgress, isPartialReach}} a 基準期
   * @param {同上} b 比較期
   * @param {string} [base] 基準期在句子裡的名稱；中文與英數之間的空白由呼叫端帶入
   * @returns {{lines: {lead: string, key: string, tail: string}[], notes: string[], canCompareReach: boolean}}
   */
  function describe(a, b, base = '期間 A ') {
    // 有貼文缺觸及時，觸及偏低、互動率虛高，兩者都不能比
    const canCompareReach = !a.isPartialReach && !b.isPartialReach;
    const notes = describeNotes(a, b);
    if (a.totalPosts === 0 && b.totalPosts === 0) {
      return { lines: [{ lead: '', key: '兩段期間都沒有貼文', tail: '。' }], notes, canCompareReach };
    }
    return { lines: canCompareReach ? describeReach(a, b, base) : [describePosts(a, b, base)], notes, canCompareReach };
  }

  function describePosts(a, b, base) {
    const posts = change.posts(b.totalPosts, a.totalPosts);
    const key = posts.direction === 'flat' ? `與${base}持平` : `比${base}${posts.direction === 'up' ? '多' : '少'} ${posts.amount}`;
    return { lead: `發文 ${b.totalPosts} 篇，`, key, tail: '。' };
  }

  function describeReach(a, b, base) {
    const lines = [];
    const reach = change.percent(b.totalReach, a.totalReach);
    const reachLead = `觸及 ${num(b.totalReach)}，`;

    if (reach.direction === 'none') {
      lines.push({ lead: reachLead, key: `${base}沒有觸及，無法計算增減`, tail: '。' });
    } else if (reach.direction === 'flat') {
      lines.push({ lead: reachLead, key: `與${base}持平`, tail: '。' });
    } else {
      lines.push({ lead: reachLead, key: `比${base}${reach.direction === 'up' ? '多' : '少'} ${reach.amount}`, tail: '。' });
      if (b.totalReach > 0) {
        const posts = change.posts(b.totalPosts, a.totalPosts);
        const perPost = change.percent(b.avgReachPerPost, a.avgReachPerPost);
        const than = (d) => (d.direction === 'flat' ? '（持平）' : `（${d.direction === 'up' ? '多' : '少'} ${d.amount}）`);
        lines.push({
          lead: `發文 ${b.totalPosts} 篇${than(posts)}，單篇平均觸及 ${num(b.avgReachPerPost)}${than(perPost)}，`,
          key: reachDriver(a, b),
          tail: '。',
        });
      }
    }

    if (a.totalReach > 0 && b.totalReach > 0) {
      const rate = change.points(b.avgEngagement, a.avgEngagement);
      lines.push({
        lead: `互動率 ${b.avgEngagement}%，`,
        key: rate.direction === 'flat' ? `與${base}持平` : `比${base}${rate.direction === 'up' ? '高' : '低'} ${rate.amount}`,
        tail: '。',
      });
    }
    return lines;
  }

  function describeNotes(a, b) {
    const notes = [];
    if (Math.abs(a.days - b.days) / Math.max(a.days, b.days, 1) > 0.1) {
      notes.push(`兩段期間的天數不同（A ${a.days} 天、B ${b.days} 天），觸及和篇數不能直接比。`);
    }
    [['A', a], ['B', b]].forEach(([name, p]) => {
      if (p.inProgress) notes.push(`期間 ${name} 還沒過完，數字會再變動。`);
      if (p.isPartialReach) notes.push(`期間 ${name} 有部分貼文缺觸及，觸及和互動率暫不比較。`);
    });
    return notes;
  }

  return { change, describe };
});
