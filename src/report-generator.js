/**
 * HTML 報告：只負責排版，文字與數字來自 report-content.js
 *
 * 外觀規則：每個品牌一個主色，只用在封面、重點長條與連結；
 * 字級固定 12／14／16／20／24／32 六種，間距都是 4 的倍數。
 */
const { SECTIONS, buildReportContent, num, percent } = require('./report-content');

const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const list = (items, render) => items.map(render).join('');
const postLink = (row) => (row.url
  ? `<a href="${escapeHtml(row.url)}" target="_blank" rel="noopener">${escapeHtml(row.name)}</a>`
  : escapeHtml(row.name));

class ReportGenerator {
  /** @param {object} [selectedSections] 要放進報告的區塊；省略時用產報當時的選擇 */
  constructor(analysis, selectedSections) {
    this.content = buildReportContent(analysis, selectedSections);
  }

  generate() {
    const { brandName, title, color, sections } = this.content;
    const body = {
      kpi: () => this.kpi(),
      topPost: () => this.topPost(),
      content: () => this.distribution() + this.media(),
      posts: () => this.posts(),
      insights: () => this.insights(),
      comments: () => this.comments(),
      plan: () => this.plan(),
    };
    const shown = Object.keys(SECTIONS).filter((key) => sections[key]);
    return `<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(brandName)} ${escapeHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700&family=Noto+Sans+TC:wght@400;500;700&display=swap" rel="stylesheet">
  <style>:root { --brand: #${color}; }${STYLES}</style>
</head>
<body>
  ${this.cover()}
  <main class="wrap">
    ${this.toc(shown)}
    ${list(shown, (key) => `
    <section id="sec-${key}" aria-labelledby="title-${key}">
      <h2 id="title-${key}">${SECTIONS[key]}</h2>
      ${body[key]()}
    </section>`)}
  </main>
  ${this.footer()}
</body>
</html>`;
  }

  cover() {
    const { brandName, title, sections, summary } = this.content;
    const conclusion = `
      <h1 class="cover-meta"><strong>${escapeHtml(brandName)}</strong><span>${escapeHtml(title)}</span></h1>
      <p class="headline">${escapeHtml(summary.headline)}</p>
      <ul class="support">${list(summary.support, (s) => `<li>${escapeHtml(s)}</li>`)}</ul>`;
    // 沒勾選「結論與關鍵數字」時，封面只放名稱
    const plain = `<p class="cover-meta"><strong>${escapeHtml(brandName)}</strong></p><h1 class="headline">${escapeHtml(title)}</h1>`;
    return `<header class="cover"><div class="wrap">${sections.kpi ? conclusion : plain}</div></header>`;
  }

  toc(shown) {
    return `<nav class="toc" aria-label="報告目錄">${list(shown, (key) => `<a href="#sec-${key}">${SECTIONS[key]}</a>`)}</nav>`;
  }

  kpi() {
    const { kpis, summary } = this.content;
    const previous = (p) => p && `
          <div class="kpi-sub">${escapeHtml(p.text)}${p.delta ? ` <span class="delta ${p.direction}">${p.delta}</span>` : ''}${p.note ? `<div>${escapeHtml(p.note)}</div>` : ''}</div>`;
    return `
      <div class="kpi-grid">${list(kpis, (k) => `
        <div class="kpi-card">
          <div class="kpi-label">${k.label}</div>
          <div class="kpi-value">${k.value}</div>${previous(k.previous) || ''}
        </div>`)}
      </div>
      ${summary.notes.length ? `<ul class="notes">${list(summary.notes, (n) => `<li>${escapeHtml(n)}</li>`)}</ul>` : ''}`;
  }

  topPost() {
    const post = this.content.topPost;
    if (!post) return '<p class="empty">本期貼文都抓不到觸及，無法計算互動率。</p>';
    const stats = [['互動率', percent(post.rate)], ['觸及', num(post.reach)], ['互動', num(post.engagement)], ['素材', post.mediaType]];
    return `
      <div class="top-post">
        <div>
          <h3>${postLink(post)}</h3>
          <p class="meta">${post.date} 發布</p>
          <p class="excerpt">${escapeHtml(post.message.trim())}</p>
        </div>
        <dl>${list(stats, ([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`)}</dl>
      </div>`;
  }

  distribution() {
    const { timeline, top, topShare } = this.content.reach;
    if (timeline.length === 0) return '<p class="empty">本期貼文都抓不到觸及。</p>';
    const max = top[0].reach;
    // 日期最多標六個，避免擠在一起
    const step = Math.ceil(timeline.length / 6);
    return `
      <div class="reach">
        <div>
          <h3>每篇貼文的觸及<span class="meta">依發布日期排列</span></h3>
          <div class="chart" role="img" aria-label="每篇貼文的觸及長條圖，最高 ${num(max)}，明細見貼文明細表">${list(timeline.map((r, i) => ({ ...r, i })), (r) => `
            <div class="bar${r.rank ? ' is-top' : ''}" title="${escapeHtml(`${r.date} ${r.name}：觸及 ${num(r.reach)}`)}">
              <div class="bar-track"><i style="height:${((r.reach / max) * 100).toFixed(1)}%">${r.rank ? `<b>${r.rank}</b>` : ''}</i></div>
              <span>${r.i % step === 0 ? r.date : ''}</span>
            </div>`)}
          </div>
        </div>
        <div>
          <h3>觸及最高${top.length > 1 ? `的 ${top.length} 篇` : ''}${topShare ? `<span class="meta">佔累計觸及 ${Math.round(topShare * 100)}%</span>` : ''}</h3>
          <ol class="top-reach">${list(top, (r) => `
            <li><div>${postLink(r)}<span class="meta">${r.date}・${escapeHtml(r.mediaType)}</span></div><span class="num">${num(r.reach)}</span></li>`)}
          </ol>
        </div>
      </div>`;
  }

  media() {
    const { types, note } = this.content.media;
    return `
      <h3 class="spaced">素材型式</h3>
      <table class="media">
        <thead><tr><th>型式</th><th class="num">篇數</th><th class="num">平均觸及</th><th class="num">互動率</th></tr></thead>
        <tbody>${list(types, (t) => `
          <tr><td>${escapeHtml(t.type)}</td><td class="num">${t.count}</td><td class="num">${t.avgReach === null ? '—' : num(t.avgReach)}</td><td class="num">${t.rate === null ? '—' : percent(t.rate)}</td></tr>`)}
        </tbody>
      </table>
      ${note ? `<p class="meta after">${escapeHtml(note)}</p>` : ''}`;
  }

  posts() {
    const { posts } = this.content;
    const max = posts[0]?.rate || 1;
    return `
      <p class="lead">依互動率由高到低，共 ${posts.length} 篇。</p>
      <table class="posts">
        <thead><tr><th class="num">#</th><th>貼文</th><th class="num">觸及</th><th class="num">互動</th><th class="num">互動率</th><th class="rate-bar"></th></tr></thead>
        <tbody>${list(posts.map((p, i) => ({ ...p, i })), (p) => `
          <tr>
            <td class="num">${p.i + 1}</td>
            <td>${postLink(p)}<span class="meta">${p.date}・${escapeHtml(p.mediaType)}</span></td>
            <td class="num">${p.reach === null ? '—' : num(p.reach)}</td>
            <td class="num">${num(p.engagement)}</td>
            <td class="num">${p.rate === null ? '—' : percent(p.rate)}</td>
            <td class="rate-bar"><i style="width:${(((p.rate || 0) / max) * 100).toFixed(1)}%"></i></td>
          </tr>`)}
        </tbody>
      </table>`;
  }

  insights() {
    const { kind, note, items } = this.content.insights;
    if (kind === 'none') return `<p class="empty">${escapeHtml(note)}</p>`;
    const max = kind === 'compare' ? Math.max(...items.flatMap((i) => [i.yes.rate, i.no.rate])) : 0;
    const group = (g, wins) => `
            <div class="group${wins ? ' wins' : ''}"><span>${escapeHtml(g.label)}<span class="meta">${g.count} 篇</span></span><span class="num">${percent(g.rate)}</span><i><i style="width:${((g.rate / max) * 100).toFixed(1)}%"></i></i></div>`;
    const render = {
      compare: (item) => `
          <h3>${escapeHtml(item.title)}</h3>${group(item.yes, item.yes.rate > item.no.rate)}${group(item.no, item.no.rate > item.yes.rate)}`,
      ai: (item) => `
          <p class="meta">${escapeHtml(item.label)}${item.isNew ? '・本期較突出' : ''}</p>
          <h3>${escapeHtml(item.title)}</h3>
          <ul class="tips">${list(item.tips, (t) => `<li>${escapeHtml(t)}</li>`)}</ul>
          ${item.samples.length ? `<p class="samples">參考貼文：${item.samples.map(postLink).join('、')}</p>` : ''}`,
    }[kind];
    return `
      <p class="lead">${escapeHtml(note)}</p>
      <div class="cards">${list(items, (item) => `<article>${render(item)}</article>`)}</div>`;
  }

  comments() {
    const { kind, note, items, summary } = this.content.comments;
    if (kind === 'none') return `<p class="empty">${escapeHtml(note)}</p>`;
    return `
      ${summary ? `<p class="comment-summary">${escapeHtml(summary)}</p>` : ''}
      <p class="lead">${escapeHtml(note)}</p>
      <div class="cards">${list(items, (item) => `
        <article>
          <h3>${escapeHtml(item.name)}${item.percentage ? `<span class="meta">約 ${escapeHtml(item.percentage)}%</span>` : ''}</h3>
          ${list(item.quotes, (q) => `<blockquote>「${escapeHtml(q)}」</blockquote>`)}
          ${item.suggestion ? `<p class="suggestion"><strong>貼文方向</strong>${escapeHtml(item.suggestion)}</p>` : ''}
        </article>`)}
      </div>`;
  }

  plan() {
    const { note, rows } = this.content.plan;
    return `
      <p class="lead">${escapeHtml(note)}</p>
      <table class="plan">
        <thead><tr><th>時間</th><th>方向</th><th>素材</th><th>切入點</th></tr></thead>
        <tbody>${list(rows, (r) => `
          <tr><td data-label="時間">${escapeHtml(r.timing)}</td><td data-label="方向">${escapeHtml(r.direction)}</td><td data-label="素材">${escapeHtml(r.material)}</td><td data-label="切入點">${escapeHtml(r.benefit)}</td></tr>`)}
        </tbody>
      </table>`;
  }

  footer() {
    const { capturedAt, definitions } = this.content;
    return `<footer class="wrap"><p>${escapeHtml(definitions)}</p><p>資料來源：Meta Graph API${capturedAt ? `，抓取時間 ${capturedAt}` : ''}</p></footer>`;
  }
}

const STYLES = `
  :root { --ink: #171717; --sub: #525252; --muted: #6b6b6b; --line: #e5e5e5; --bar: #c8c8cc; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html { scroll-behavior: smooth; -webkit-text-size-adjust: 100%; }
  body { font: 400 14px/1.7 'Inter', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif; color: var(--ink); background: #fff; line-break: strict; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .wrap { max-width: 1040px; margin: 0 auto; padding: 0 32px; }
  ul, ol { list-style: none; }
  a { color: inherit; text-decoration: underline; text-decoration-color: #b3b3b3; text-underline-offset: 4px; }
  a:hover { color: var(--brand); text-decoration-color: currentColor; }
  a:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; border-radius: 4px; }
  .num, .kpi-value, dd { font-variant-numeric: tabular-nums; }
  .meta { font-size: 12px; font-weight: 400; color: var(--muted); }
  h3 { font-size: 16px; font-weight: 700; line-height: 1.5; }
  h3 .meta { margin-left: 8px; }
  h3.spaced { margin-top: 48px; }

  .cover { background: var(--brand); color: #fff; }
  .cover .wrap { padding-top: 48px; padding-bottom: 56px; }
  .cover-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 16px; font-weight: 400; }
  .headline { max-width: 26em; margin-top: 48px; font-size: 32px; font-weight: 700; line-height: 1.4; text-wrap: balance; font-variant-numeric: tabular-nums; }
  .support { margin-top: 16px; font-size: 16px; }

  .toc { display: flex; flex-wrap: wrap; gap: 0 24px; padding: 12px 0; border-bottom: 1px solid var(--line); }
  .toc a { padding: 8px 0; color: var(--sub); text-decoration: none; }
  .toc a:hover { color: var(--brand); text-decoration: underline; }

  section { padding-top: 64px; }
  h2 { margin-bottom: 20px; font-size: 20px; font-weight: 700; line-height: 1.4; }
  .lead, .empty { color: var(--sub); max-width: 48em; }
  .lead { margin: -12px 0 20px; }
  .after { margin-top: 12px; }

  .kpi-grid { display: grid; grid-template-columns: 2fr repeat(4, 1fr); border-block: 1px solid var(--line); }
  .kpi-card { padding: 20px 0 20px 20px; border-left: 1px solid var(--line); }
  .kpi-card:first-child { padding-left: 0; border-left: 0; }
  .kpi-label { color: var(--sub); }
  .kpi-value { margin-top: 4px; font-size: 24px; font-weight: 700; line-height: 1.4; }
  .kpi-card:first-child .kpi-value { color: var(--brand); }
  .kpi-sub { margin-top: 4px; padding-right: 20px; font-size: 12px; color: var(--muted); }
  .delta { font-weight: 700; white-space: nowrap; }
  .delta.up { color: #15803d; }
  .delta.down { color: #b91c1c; }
  .notes { margin-top: 16px; color: #92400e; }

  .top-post { display: grid; grid-template-columns: 1fr 320px; gap: 48px; }
  .excerpt { margin-top: 12px; color: var(--sub); white-space: pre-line; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 6; }
  .top-post dl { align-self: start; border-top: 1px solid var(--line); }
  .top-post dl div { display: flex; justify-content: space-between; align-items: baseline; padding: 8px 0; border-bottom: 1px solid var(--line); }
  dt { color: var(--sub); }
  dd { font-weight: 700; }
  .top-post dl div:first-child dd { font-size: 24px; line-height: 1.4; color: var(--brand); }

  .reach { display: grid; grid-template-columns: 1fr 320px; gap: 48px; }
  .chart { display: flex; gap: 4px; margin-top: 16px; }
  .bar { flex: 1 1 0; min-width: 0; max-width: 48px; }
  .bar-track { display: flex; align-items: flex-end; height: 200px; padding-top: 24px; border-bottom: 1px solid #a3a3a3; }
  .bar-track i { position: relative; display: block; width: 100%; min-height: 2px; background: var(--bar); border-radius: 4px 4px 0 0; }
  .is-top .bar-track i { background: var(--brand); }
  .bar b { position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%); font-size: 12px; font-style: normal; color: var(--brand); }
  .bar > span { display: flex; justify-content: center; height: 24px; margin-top: 4px; font-size: 12px; color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .top-reach { margin-top: 12px; counter-reset: rank; border-top: 1px solid var(--line); }
  .top-reach li { display: flex; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--line); counter-increment: rank; }
  .top-reach li::before { content: counter(rank); width: 8px; font-variant-numeric: tabular-nums; font-weight: 700; color: var(--brand); }
  .top-reach li > div { flex: 1; min-width: 0; }
  .top-reach .num { font-weight: 700; }
  .top-reach .meta, .posts .meta { display: block; }

  table { width: 100%; border-collapse: collapse; }
  th { padding: 8px 12px; font-size: 12px; font-weight: 500; color: var(--muted); text-align: left; border-bottom: 1px solid #a3a3a3; white-space: nowrap; }
  td { padding: 12px; vertical-align: top; border-bottom: 1px solid var(--line); }
  th:first-child, td:first-child { padding-left: 0; }
  th:last-child, td:last-child { padding-right: 0; }
  th.num, td.num { text-align: right; white-space: nowrap; }
  .media { margin-top: 12px; }
  .posts th:first-child, .posts td:first-child { width: 24px; color: var(--muted); }
  .posts td.num:nth-child(5) { font-weight: 700; }
  .rate-bar { width: 160px; }
  .posts td.rate-bar { padding-top: 20px; }
  .rate-bar i { display: block; height: 8px; min-width: 2px; background: var(--bar); border-radius: 0 4px 4px 0; }
  .posts tbody tr:first-child .rate-bar i { background: var(--brand); }
  .plan td:first-child { font-weight: 700; }
  .plan td:nth-child(2), .plan td:nth-child(3) { min-width: 128px; }

  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 0 48px; }
  .cards article { padding: 20px 0 24px; border-top: 1px solid var(--line); }
  .group { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; margin-top: 12px; color: var(--sub); }
  .group .meta { margin-left: 8px; }
  .group > i { grid-column: 1 / -1; height: 8px; }
  .group > i > i { display: block; height: 100%; min-width: 2px; background: var(--bar); border-radius: 0 4px 4px 0; }
  .group.wins { color: var(--ink); }
  .group.wins .num { font-weight: 700; }
  .group.wins > i > i { background: var(--brand); }
  .tips { margin-top: 8px; padding-left: 16px; list-style: disc; color: var(--sub); }
  .samples { margin-top: 12px; font-size: 12px; color: var(--muted); }
  .comment-summary { max-width: 48em; margin-bottom: 24px; font-size: 16px; }
  .comment-summary + .lead { margin-top: 0; }
  blockquote { margin-top: 8px; color: var(--sub); }
  .suggestion { margin-top: 12px; }
  .suggestion strong { display: block; font-size: 12px; font-weight: 500; color: var(--muted); }

  footer.wrap { margin-top: 64px; padding-bottom: 48px; font-size: 12px; color: var(--muted); }

  @media (max-width: 767px) {
    .wrap { padding: 0 20px; }
    .cover .wrap { padding-top: 32px; padding-bottom: 40px; }
    .headline { margin-top: 32px; font-size: 24px; }
    .toc { gap: 0 20px; }
    .toc a { padding: 12px 0; min-width: 44px; }
    section { padding-top: 48px; }
    .kpi-grid { grid-template-columns: 1fr 1fr; }
    .kpi-card, .kpi-card:first-child { padding: 16px 0; border-left: 0; }
    .kpi-card:first-child { grid-column: 1 / -1; }
    .kpi-card:nth-child(n + 2) { border-top: 1px solid var(--line); }
    .top-post, .reach, .cards { grid-template-columns: 1fr; }
    .top-post { gap: 24px; }
    .reach { gap: 32px; }
    .chart { gap: 2px; }
    .bar-track { height: 160px; }
    .rate-bar { display: none; }
    th, td { padding-left: 8px; padding-right: 8px; }
    .posts td.num:nth-child(5) { padding-right: 0; }
    .posts th:nth-child(5) { padding-right: 0; }
    .plan thead { display: none; }
    .plan tr { display: block; padding: 16px 0; border-bottom: 1px solid var(--line); }
    .plan td { display: flex; gap: 12px; padding: 4px 0; border: 0; }
    .plan td::before { content: attr(data-label); flex: 0 0 48px; font-weight: 400; color: var(--muted); }
  }

  @media print {
    @page { size: A4; margin: 12mm 0; }
    @page :first { margin-top: 0; }
    .toc { display: none; }
    .wrap { max-width: none; padding: 0 14mm; }
    section { padding-top: 32px; }
    h2, h3, .lead { break-after: avoid; }
    tr, article, .top-post, .reach, .kpi-grid { break-inside: avoid; }
    thead { display: table-header-group; }
    a { text-decoration: none; }
  }
`;

module.exports = ReportGenerator;
