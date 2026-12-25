/**
 * PPTX 簡報：只負責排版，文字與數字來自 report-content.js，和 HTML 報告一致
 *
 * 投影片是固定大小，放不下的文字一律先截短（fit），不讓它疊到別的內容或超出頁面。
 */
const PptxGenJS = require('pptxgenjs');
const { buildReportContent, num, percent } = require('./report-content');

const FONT = 'Microsoft JhengHei';
const INK = '171717';
const SUB = '525252';
const MUTED = '6B6B6B';
const LINE = 'E5E5E5';
const BAR = 'C8C8CC';
const WARN = '92400E';
const DELTA_COLORS = { up: '15803D', down: 'B91C1C', flat: MUTED };

// 版面單位是英吋，整頁 10 x 5.625
const LEFT = 0.6;
const WIDTH = 8.8;
const BODY_TOP = 1.4;
const MAX_POSTS = 8;

const characters = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' });

/** 估算文字寬度後截短；中文算一個字寬，英數約 0.56。以完整字元為單位，才不會把表情符號切成一半 */
function fit(text, width, size, lines = 1) {
  const perLine = Math.floor((width * 72) / size) - (lines > 1 ? 1 : 0);
  let line = 1;
  let used = 0;
  const out = [];
  for (const { segment: char } of characters.segment(String(text).trim())) {
    const w = char === '\n' ? 0 : /[\u0000-\u00ff]/.test(char) ? 0.56 : 1;
    if (char === '\n' || used + w > perLine) {
      line += 1;
      used = 0;
      if (line > lines) return `${out.slice(0, -1).join('').trimEnd()}…`;
    }
    used += w;
    out.push(char);
  }
  return out.join('');
}

class PptxBuilder {
  /** @param {object} [selectedSections] 要放進簡報的區塊；省略時用產報當時的選擇 */
  async generate(analysis, outputPath, selectedSections) {
    this.content = buildReportContent(analysis, selectedSections);
    this.pres = new PptxGenJS();
    this.pres.layout = 'LAYOUT_16x9';
    this.pres.theme = { headFontFace: FONT, bodyFontFace: FONT };

    const { sections, topPost, reach, insights, comments } = this.content;
    this.cover();
    if (sections.kpi) this.summary();
    if (sections.topPost && topPost) this.topPost();
    if (sections.content) {
      if (reach.timeline.length) this.distribution();
      this.media();
    }
    if (sections.posts) this.posts();
    if (sections.insights && insights.items.length) this.insights();
    if (sections.comments && comments.items.length) this.comments();
    if (sections.plan) this.plan();

    await this.pres.writeFile({ fileName: outputPath });
    return outputPath;
  }

  // ===== 共用元件 =====

  text(slide, text, x, y, w, h, options = {}) {
    slide.addText(text, { x, y, w, h, margin: 0, fontFace: FONT, fontSize: 14, color: INK, valign: 'top', ...options });
  }

  rule(slide, x, y, w, color = LINE) {
    slide.addShape('line', { x, y, w, h: 0, line: { color, width: 0.75 } });
  }

  slide(title, note = '') {
    const slide = this.pres.addSlide();
    this.text(slide, fit(title, WIDTH, 24), LEFT, 0.5, WIDTH, 0.45, { fontSize: 24, bold: true, valign: 'middle' });
    if (note) this.text(slide, fit(note, WIDTH, 12), LEFT, 1.02, WIDTH, 0.25, { fontSize: 12, color: MUTED });
    this.text(slide, `${this.content.brandName}　${this.content.title}`, LEFT, 5.2, 7, 0.2, { fontSize: 10, color: MUTED, valign: 'middle' });
    slide.slideNumber = { x: 8.8, y: 5.2, w: 0.6, h: 0.2, margin: 0, align: 'right', fontFace: FONT, fontSize: 10, color: MUTED };
    return slide;
  }

  /** @param {{label, w, align?, bold?, lines?}[]} columns */
  table(slide, columns, rows, y, rowH) {
    const edge = (color, pt = 0.75) => [{ type: 'none' }, { type: 'none' }, { type: 'solid', color, pt }, { type: 'none' }];
    // 最左與最右的文字對齊頁面邊線
    const margin = (column) => [0.02, column === columns.at(-1) ? 0 : 0.08, 0.02, column === columns[0] ? 0 : 0.08];
    const cell = (text, column, options) => ({
      text: fit(text, column.w - 0.16, 12, column.lines),
      options: { align: column.align || 'left', fontFace: FONT, fontSize: 12, valign: 'middle', margin: margin(column), ...options },
    });
    slide.addTable([
      columns.map((c) => cell(c.label, c, { color: MUTED, border: edge('A3A3A3') })),
      ...rows.map((row) => row.map((text, i) => cell(text, columns[i], { color: INK, bold: Boolean(columns[i].bold), border: edge(LINE) }))),
    ], { x: LEFT, y, w: WIDTH, colW: columns.map((c) => c.w), rowH: [0.32, ...rows.map(() => rowH)] });
  }

  // ===== 各頁 =====

  cover() {
    const { brandName, title, color, capturedAt } = this.content;
    const slide = this.pres.addSlide();
    slide.background = { color };
    this.text(slide, brandName, LEFT, 0.6, WIDTH, 0.3, { bold: true, color: 'FFFFFF' });
    this.text(slide, title.replace('（', '\n（'), LEFT, 2.1, WIDTH, 1.2, { fontSize: 32, bold: true, color: 'FFFFFF', valign: 'middle' });
    if (capturedAt) this.text(slide, `資料抓取時間 ${capturedAt}`, LEFT, 4.8, WIDTH, 0.25, { fontSize: 12, color: 'FFFFFF' });
  }

  summary() {
    const { summary, kpis, color, definitions } = this.content;
    const slide = this.slide(summary.headline);
    this.text(slide, summary.support.map((s) => fit(s, WIDTH, 14, 2)).join('\n'), LEFT, 1.15, WIDTH, 1.2, { color: SUB, lineSpacingMultiple: 1.3 });

    const y = 2.55;
    const widths = [2.8, 1.5, 1.5, 1.5, 1.5];
    this.rule(slide, LEFT, y, WIDTH);
    this.rule(slide, LEFT, y + 1.6, WIDTH);
    let x = LEFT;
    kpis.forEach((kpi, i) => {
      const w = widths[i] - 0.1;
      this.text(slide, kpi.label, x, y + 0.2, w, 0.25, { fontSize: 12, color: SUB });
      this.text(slide, kpi.value, x, y + 0.45, w, 0.45, { fontSize: 24, bold: true, color: i === 0 ? color : INK, valign: 'middle' });
      if (kpi.previous) this.previousReach(slide, kpi.previous, x, y + 0.95, w);
      x += widths[i];
    });

    this.text(slide, summary.notes.map((n) => fit(n, WIDTH, 12, 2)).join('\n'), LEFT, 4.27, WIDTH, 0.6, { fontSize: 12, color: WARN });
    this.text(slide, fit(definitions, WIDTH, 10), LEFT, 4.92, WIDTH, 0.2, { fontSize: 10, color: MUTED });
  }

  previousReach(slide, previous, x, y, w) {
    const runs = [];
    if (previous.text) runs.push({ text: previous.text, options: { color: MUTED } });
    if (previous.delta) runs.push({ text: ` ${previous.delta}`, options: { color: DELTA_COLORS[previous.direction], bold: true } });
    if (previous.note) {
      if (runs.length) runs[runs.length - 1].options.breakLine = true;
      runs.push({ text: previous.note, options: { color: MUTED } });
    }
    this.text(slide, runs, x, y, w, 0.6, { fontSize: 12 });
  }

  topPost() {
    const { topPost: post, color } = this.content;
    const slide = this.slide('互動率最高的貼文');
    this.text(slide, [
      { text: fit(post.name, 5.2, 14, 2), options: { bold: true, breakLine: true } },
      { text: `${post.date} 發布`, options: { fontSize: 12, color: MUTED } },
    ], LEFT, BODY_TOP, 5.2, 0.8);
    this.text(slide, fit(post.message, 5.2, 12, 10), LEFT, 2.25, 5.2, 2.75, { fontSize: 12, color: SUB, lineSpacingMultiple: 1.25 });

    const stats = [['互動率', percent(post.rate)], ['觸及', num(post.reach)], ['互動', num(post.engagement)], ['素材', post.mediaType]];
    const x = 6.4;
    let y = BODY_TOP;
    stats.forEach(([label, value], i) => {
      const h = i === 0 ? 0.7 : 0.5;
      this.rule(slide, x, y, 3);
      this.text(slide, label, x, y, 1.2, h, { fontSize: 12, color: SUB, valign: 'middle' });
      this.text(slide, value, x + 1.2, y, 1.8, h, { fontSize: i === 0 ? 24 : 14, bold: true, color: i === 0 ? color : INK, align: 'right', valign: 'middle' });
      y += h;
    });
    this.rule(slide, x, y, 3);
  }

  distribution() {
    const { color, reach: { timeline, top, topShare, concentrated } } = this.content;
    const heading = concentrated ? `觸及最高的 ${top.length} 篇佔了 ${Math.round(topShare * 100)}%` : '每篇貼文的觸及';
    const slide = this.slide(heading, '每篇貼文的觸及，依發布日期排列');
    // 日期用文字框自己標，最多六個；圖表內建的「標籤間隔」有些簡報軟體不支援
    const chart = { x: LEFT, y: BODY_TOP + 0.1, w: 5.4, h: 3.1 };
    slide.addChart('bar', [{ name: '觸及', labels: timeline.map((r) => r.date), values: timeline.map((r) => r.reach) }], {
      ...chart,
      layout: { x: 0, y: 0, w: 1, h: 1 },
      chartColors: timeline.map((r) => (r.rank ? color : BAR)),
      barGapWidthPct: timeline.length < 6 ? 150 : 25,
      valAxisHidden: true, valAxisMinVal: 0, valAxisMaxVal: top[0].reach, valGridLine: { style: 'none' },
      catAxisHidden: true, catGridLine: { style: 'none' },
      showLegend: false, showTitle: false,
    });
    this.rule(slide, chart.x, chart.y + chart.h, chart.w, 'A3A3A3');
    const step = Math.ceil(timeline.length / 6);
    timeline.forEach((r, i) => {
      if (i % step) return;
      const center = chart.x + ((i + 0.5) * chart.w) / timeline.length;
      this.text(slide, r.date, center - 0.3, chart.y + chart.h + 0.08, 0.6, 0.22, { fontSize: 12, color: MUTED, align: 'center' });
    });
    const x = 6.4;
    top.forEach((r, i) => {
      const y = BODY_TOP + i * 1.0;
      this.rule(slide, x, y, 3);
      this.text(slide, String(i + 1), x, y + 0.14, 0.25, 0.25, { fontSize: 12, bold: true, color });
      this.text(slide, [
        { text: fit(r.name, 1.85, 12, 2), options: { breakLine: true } },
        { text: `${r.date}・${r.mediaType}`, options: { color: MUTED } },
      ], x + 0.25, y + 0.14, 1.9, 0.72, { fontSize: 12 });
      this.text(slide, num(r.reach), x + 2.15, y + 0.14, 0.85, 0.25, { fontSize: 12, bold: true, align: 'right' });
    });
    this.rule(slide, x, BODY_TOP + top.length, 3);
  }

  media() {
    const { types, note } = this.content.media;
    const slide = this.slide('素材型式', note);
    this.table(slide, [
      { label: '型式', w: 3.4 },
      { label: '篇數', w: 1.6, align: 'right' },
      { label: '平均觸及', w: 1.9, align: 'right' },
      { label: '互動率', w: 1.9, align: 'right', bold: true },
    ], types.map((t) => [t.type, String(t.count), t.avgReach === null ? '—' : num(t.avgReach), t.rate === null ? '—' : percent(t.rate)]), BODY_TOP, 0.48);
  }

  posts() {
    const { posts } = this.content;
    const shown = posts.slice(0, MAX_POSTS);
    const all = shown.length === posts.length;
    const slide = this.slide(all ? '貼文明細' : `互動率前 ${MAX_POSTS} 名的貼文`, all ? '依互動率由高到低' : `本期共 ${posts.length} 篇，完整明細在 HTML 報告與 Excel`);
    this.table(slide, [
      { label: '#', w: 0.4 },
      { label: '貼文', w: 4.3 },
      { label: '日期', w: 0.7 },
      { label: '素材', w: 0.7 },
      { label: '觸及', w: 0.95, align: 'right' },
      { label: '互動', w: 0.8, align: 'right' },
      { label: '互動率', w: 0.95, align: 'right', bold: true },
    ], shown.map((p, i) => [
      String(i + 1), p.name, p.date, p.mediaType, p.reach === null ? '—' : num(p.reach), num(p.engagement), p.rate === null ? '—' : percent(p.rate),
    ]), BODY_TOP, 0.4);
  }

  insights() {
    const { insights: { kind, note, items }, color } = this.content;
    const slide = this.slide('內容特徵', note);
    const w = 4.2;
    items.forEach((item, i) => {
      const x = LEFT + (i % 2) * (w + 0.4);
      const y = BODY_TOP + 0.05 + Math.floor(i / 2) * 1.85;
      this.rule(slide, x, y, w);
      if (kind === 'ai') {
        this.text(slide, fit(`${item.label}${item.isNew ? '・本期較突出' : ''}`, w, 12), x, y + 0.14, w, 0.22, { fontSize: 12, color: MUTED });
        this.text(slide, fit(item.title, w, 14), x, y + 0.38, w, 0.28, { bold: true });
        this.text(slide, item.tips.map((t) => `・${fit(t, w - 0.2, 12)}`).join('\n'), x, y + 0.74, w, 0.9, { fontSize: 12, color: SUB, lineSpacingMultiple: 1.2 });
        return;
      }
      this.text(slide, fit(item.title, w, 14), x, y + 0.16, w, 0.28, { bold: true });
      const max = Math.max(...items.flatMap((p) => [p.yes.rate, p.no.rate]));
      [item.yes, item.no].forEach((group, row) => {
        const top = y + 0.56 + row * 0.52;
        const wins = group.rate === Math.max(item.yes.rate, item.no.rate);
        this.text(slide, `${group.label}　${group.count} 篇`, x, top, w - 1, 0.22, { fontSize: 12, color: wins ? INK : SUB });
        this.text(slide, percent(group.rate), x + w - 1, top, 1, 0.22, { fontSize: 12, bold: wins, color: wins ? INK : SUB, align: 'right' });
        slide.addShape('rect', { x, y: top + 0.28, w: Math.max(0.02, (w * group.rate) / max), h: 0.08, fill: { color: wins ? color : BAR } });
      });
    });
  }

  comments() {
    const { note, summary, items } = this.content.comments;
    const slide = this.slide('留言洞察', note);
    this.text(slide, fit(summary, WIDTH, 12, 2), LEFT, BODY_TOP - 0.02, WIDTH, 0.42, { fontSize: 12 });
    this.table(slide, [
      { label: '類別', w: 1.8, bold: true, lines: 2 },
      { label: '佔比', w: 1.0, align: 'right' },
      { label: '留言原文', w: 3.0, lines: 2 },
      { label: '貼文方向', w: 3.0, lines: 2 },
    ], items.slice(0, 5).map((item) => [
      item.name, item.percentage ? `約 ${item.percentage}%` : '—', item.quotes[0] ? `「${item.quotes[0]}」` : '—', item.suggestion || '—',
    ]), 1.9, 0.54);
  }

  plan() {
    const { note, rows } = this.content.plan;
    const slide = this.slide('活動方向範本', note);
    this.table(slide, [
      { label: '時間', w: 1.7, bold: true, lines: 3 },
      { label: '方向', w: 1.7, lines: 3 },
      { label: '素材', w: 1.6, lines: 3 },
      { label: '切入點', w: 3.8, lines: 3 },
    ], rows.map((r) => [r.timing, r.direction, r.material, r.benefit]), BODY_TOP, 0.78);
  }
}

module.exports = PptxBuilder;
module.exports.fit = fit;
