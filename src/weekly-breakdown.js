/**
 * 比較模式的每週數據：從期間第一天起算，每 7 天一週
 *
 * 不滿 7 天的週（月底那幾天、或今天還沒過完）會標明天數，
 * 而且沒有貼文時回傳 null，圖上留空，不畫成「暴跌到 0」。
 */
const { parseYMD, fmtYMD, dayStart, todayYMD } = require('./period-utils');

const DAY_MS = 86400000;

/**
 * @returns {{
 *   days: number,             到今天為止實際經過的天數
 *   isPartial: boolean,       不滿 7 天，或今天還沒過完
 *   inProgress: boolean,      包含今天
 *   posts: number,
 *   reach: number|null,
 *   engagement: number|null,  互動率（%）；沒有觸及就沒有互動率
 * }[]}
 */
function weeklyBreakdown(posts, startDate, endDate, now = new Date()) {
  const today = todayYMD(now);
  const first = parseYMD(startDate).getTime();
  const last = parseYMD(endDate).getTime();
  const lastPassed = Math.min(last, parseYMD(today).getTime());

  const weeks = [];
  for (let from = first; from <= last; from += 7 * DAY_MS) {
    const to = Math.min(from + 6 * DAY_MS, last);
    const days = Math.max(0, Math.round((Math.min(to, lastPassed) - from) / DAY_MS) + 1);
    const inProgress = fmtYMD(new Date(from)) <= today && today <= fmtYMD(new Date(to));
    weeks.push({ days, inProgress, isPartial: days < 7 || inProgress, posts: 0, reach: 0, interactions: 0 });
  }

  const start = dayStart(startDate).getTime();
  for (const post of posts) {
    const week = weeks[Math.floor((new Date(post.createdTime).getTime() - start) / (7 * DAY_MS))];
    if (!week) continue;
    week.posts++;
    week.reach += post.reach || 0;
    week.interactions += post.totalEngagement || 0;
  }

  return weeks.map(({ interactions, ...week }) => ({
    ...week,
    reach: week.isPartial && week.posts === 0 ? null : week.reach,
    engagement: week.reach > 0 ? Math.round((interactions / week.reach) * 1000) / 10 : null,
  }));
}

module.exports = { weeklyBreakdown };
