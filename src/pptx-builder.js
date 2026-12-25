/**
 * PPTX 簡報：只負責排版，文字與數字來自 report-content.js，和 HTML 報告一致
 *
 * 投影片是固定大小，放不下的文字一律先截短（fit），不讓它疊到別的內容或超出頁面。
 * 顏色與字型寫進簡報的佈景主題，在 PowerPoint 的「設計 > 變化」就能整份一起換。
 */
const fs = require('fs');
const PizZip = require('pizzip');
const PptxGenJS = require('pptxgenjs');
const { buildReportContent, num, percent } = require('./report-content');

const FONT = 'Noto Sans TC';
const WARN = '92400E';
const WHITE = 'FFFFFF';

// 品牌色：primary 用在數字與色塊，highlight 標出圖表裡的重點，bar 是其餘長條
const BRANDS = {
  ecoco: {
    ink: '0B1033', sub: '4A5078', line: 'C9D0F0', tint: 'EEF1FB', bar: 'B4BCE8', primary: '060E9F', highlight: 'FF5000',
    onPrimary: { highlight: 'FFCE00', bar: '8D96DB' },
    cover: { background: '060E9F', title: WHITE, text: WHITE, bar: '3D46C2', highlight: 'FF5000' },
    extra: ['FFCE00', '8D96DB', '4A5078'],
  },
  fpg: {
    ink: '0B2740', sub: '48626B', line: 'C5DDE3', tint: 'D4EAED', bar: 'A9CDD3', primary: '0057B7', highlight: '0057B7',
    onPrimary: { highlight: WHITE, bar: '7FB0E0' },
    cover: { background: 'D4EAED', title: '0057B7', text: '0B2740', bar: 'A9CDD3', highlight: '0057B7' },
    extra: ['FFA000', '00A0BB', '5CBEB2'],
  },
};

// 版面單位是英吋，整頁 13.33 x 7.5；內容放在 TOP 到 BOTTOM 之間
const PAGE_W = 13.333;
const PAGE_H = 7.5;
const LEFT = 0.75;
const WIDTH = 11.83;
const RIGHT = LEFT + WIDTH;
const TOP = 2;
const BOTTOM = 6.55;
const GAP = 0.4;
const MAX_POSTS = 8;
const LINE_HEIGHT = 1.25;

const characters = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' });
const charWidth = (char) => (/[\u0000-\u00ff]/.test(char) ? 0.56 : 1);

/** 估算文字寬度後截短；中文算一個字寬，英數約 0.56。以完整字元為單位，才不會把表情符號切成一半 */
function fit(text, width, size, lines = 1) {
  const perLine = Math.floor((width * 72) / size) - (lines > 1 ? 1 : 0);
  let line = 1;
  let used = 0;
  const out = [];
  for (const { segment: char } of characters.segment(String(text).trim())) {
    const w = char === '\n' ? 0 : charWidth(char);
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

/** 數字太長時縮小字級，維持在同一行 */
function numberSize(text, width, max) {
  const units = [...text].reduce((total, char) => total + (/[,.]/.test(char) ? 0.32 : char === '%' ? 0.95 : 0.63), 0);
  return Math.min(max, Math.floor((width * 72) / units));
}

/** 把品牌色與字型寫進佈景主題；pptxgenjs 只會寫入英文字型 */
function applyTheme(buffer, brandName, brand) {
  const zip = new PizZip(buffer);
  const file = 'ppt/theme/theme1.xml';
  const colors = {
    dk1: brand.ink, lt1: WHITE, dk2: brand.sub, lt2: brand.tint,
    accent1: brand.primary, accent2: brand.highlight, accent3: brand.bar,
    accent4: brand.extra[0], accent5: brand.extra[1], accent6: brand.extra[2],
    hlink: brand.primary, folHlink: brand.sub,
  };
  const scheme = Object.entries(colors).map(([name, hex]) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`).join('');
  zip.file(file, zip.file(file).asText()
    .replace(/<a:clrScheme[\s\S]*?<\/a:clrScheme>/, `<a:clrScheme name="Brand">${scheme}</a:clrScheme>`)
    .replaceAll('<a:ea typeface=""/>', `<a:ea typeface="${FONT}"/>`)
    .replaceAll('<a:font script="Hant" typeface="新細明體"/>', '<a:font script="Hant" typeface="微軟正黑體"/>'));
  // 資料夾項目沒有用處，部分雲端服務還會因此打不開檔案
  Object.keys(zip.files).filter((name) => name.endsWith('/')).forEach((name) => delete zip.files[name]);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

class PptxBuilder {
  /** @param {{loadImages?: (posts: object[]) => Promise<Map>}} [options] loadImages 取得貼文圖片；省略時簡報不放圖 */
  constructor({ loadImages = async () => new Map() } = {}) {
    this.loadImages = loadImages;
  }

  /** @param {object} [selectedSections] 要放進簡報的區塊；省略時用產報當時的選擇 */
  async generate(analysis, outputPath, selectedSections) {
    this.content = buildReportContent(analysis, selectedSections);
    const { brandKey, brandName, sections, topPost, reach, insights, comments } = this.content;
    this.brand = BRANDS[brandKey];
    this.pres = new PptxGenJS();
    this.pres.layout = 'LAYOUT_WIDE';
    this.pres.theme = { headFontFace: FONT, bodyFontFace: FONT };
    const { text1, text2, background2, accent1, accent2, accent3 } = this.pres.SchemeColor;
    this.color = { ink: text1, sub: text2, tint: background2, primary: accent1, highlight: accent2, bar: accent3 };
    this.defineLayouts();

    const wanted = [sections.topPost && topPost, ...(sections.content ? reach.top : [])].filter(Boolean);
    this.images = await this.loadImages([...new Map(wanted.map((p) => [p.id, p])).values()]);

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

    const file = await this.pres.write({ outputType: 'nodebuffer' });
    await fs.promises.writeFile(outputPath, applyTheme(file, brandName, this.brand));
    return outputPath;
  }

  // ===== 共用元件 =====

  defineLayouts() {
    const { cover } = this.brand;
    const title = (options) => ({ placeholder: { options: { name: 'title', type: 'title', margin: 0, align: 'left', bold: true, ...options }, text: '' } });
    this.pres.defineSlideMaster({
      title: 'Cover',
      background: { color: cover.background },
      objects: [title({ x: LEFT, y: 1.3, w: WIDTH, h: 1.9, fontSize: 54, color: cover.title, valign: 'top' })],
    });
    this.pres.defineSlideMaster({
      title: 'Content',
      background: { color: WHITE },
      objects: [title({ x: LEFT, y: 0.6, w: WIDTH, h: 0.6, fontSize: 30, color: this.color.ink, valign: 'middle' })],
      slideNumber: { x: RIGHT - 1, y: 6.92, w: 1, h: 0.25, margin: 0, align: 'right', fontSize: 12, color: this.brand.sub },
    });
  }

  text(slide, text, x, y, w, h, options = {}) {
    const box = { fontSize: 16, color: this.color.ink, valign: 'top', ...options };
    // 行距寫死成點數；各字型的預設行高差很多，換字型或缺字型時才不會撞到下面的內容
    const spaced = (runOptions) => ({ ...runOptions, lineSpacing: Math.round((runOptions.fontSize || box.fontSize) * LINE_HEIGHT) });
    const runs = Array.isArray(text) ? text.map((run) => ({ ...run, options: spaced(run.options) })) : text;
    slide.addText(runs, { x, y, w, h, margin: 0, isTextBox: true, lang: 'zh-TW', ...spaced(box) });
  }

  rule(slide, x, y, w, color = this.brand.line, width = 1) {
    slide.addShape('line', { x, y, w, h: 0, line: { color, width } });
  }

  rect(slide, x, y, w, h, color) {
    slide.addShape('rect', { x, y, w: Math.max(0.03, w), h, fill: { color } });
  }

  slide(title, note = '') {
    const { brandName, title: report } = this.content;
    const slide = this.pres.addSlide({ masterName: 'Content' });
    slide.addText(fit(title, WIDTH, 30), { placeholder: 'title', lang: 'zh-TW', lineSpacing: 38 });
    if (note) this.text(slide, fit(note, WIDTH, 14), LEFT, 1.28, WIDTH, 0.3, { fontSize: 14, color: this.color.sub });
    this.text(slide, `${brandName}　${report}`, LEFT, 6.92, 9, 0.25, { fontSize: 12, color: this.color.sub, valign: 'middle' });
    return slide;
  }

  /** 每篇貼文的觸及長條；沒有座標軸，可在 PowerPoint 編輯數據 */
  reachChart(slide, box, colors) {
    const { timeline, top } = this.content.reach;
    slide.addChart('bar', [{ name: '觸及', labels: timeline.map((r) => r.date), values: timeline.map((r) => r.reach) }], {
      ...box,
      altText: `每篇貼文的觸及，最高是 ${top[0].date} 的 ${num(top[0].reach)}`,
      layout: { x: 0, y: 0, w: 1, h: 1 },
      chartColors: timeline.map((r) => (r.rank ? colors.highlight : colors.bar)),
      barGapWidthPct: timeline.length < 6 ? 150 : 25,
      valAxisHidden: true, valAxisMinVal: 0, valAxisMaxVal: top[0].reach, valGridLine: { style: 'none' },
      catAxisHidden: true, catGridLine: { style: 'none' },
      showLegend: false, showTitle: false,
    });
  }

  /** 完整放進框內、不裁切；貼文圖上常有字 */
  containImage(slide, image, box, altText) {
    const scale = Math.min(box.w / image.w, box.h / image.h);
    const [w, h] = [image.w * scale, image.h * scale];
    slide.addImage({ data: image.data, altText, x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h });
  }

  /** 填滿框、裁掉多餘的邊；用在縮圖 */
  coverImage(slide, image, box, altText) {
    const scale = Math.max(box.w / image.w, box.h / image.h);
    const [w, h] = [image.w * scale, image.h * scale];
    slide.addImage({
      data: image.data, altText, x: box.x, y: box.y, w, h,
      sizing: { type: 'crop', x: (w - box.w) / 2, y: (h - box.h) / 2, w: box.w, h: box.h },
    });
  }

  /** @param {{label, w, align?, bold?, lines?}[]} columns */
  table(slide, columns, rows, y, rowH, styleCell = () => ({})) {
    const edge = (color, pt) => [{ type: 'none' }, { type: 'none' }, { type: 'solid', color, pt }, { type: 'none' }];
    // 最左與最右的文字對齊頁面邊線
    const margin = (column) => [0.02, column === columns.at(-1) ? 0 : 0.1, 0.02, column === columns[0] ? 0 : 0.1];
    const cell = (text, column, options) => ({
      text: fit(text, column.w - 0.2, 14, column.lines),
      options: { align: column.align || 'left', fontSize: 14, lang: 'zh-TW', valign: 'middle', margin: margin(column), color: this.color.ink, ...options },
    });
    slide.addTable([
      columns.map((c) => cell(c.label, c, { color: this.color.sub, border: edge(this.brand.primary, 1.5) })),
      ...rows.map((row, r) => row.map((text, i) => cell(text, columns[i], { bold: Boolean(columns[i].bold), border: edge(this.brand.line, 1), ...styleCell(r, i) }))),
    ], { x: LEFT, y, w: columns.reduce((total, c) => total + c.w, 0), colW: columns.map((c) => c.w), rowH: [0.42, ...rows.map(() => rowH)] });
  }

  // ===== 各頁 =====

  cover() {
    const { brandName, period, asOf, capturedAt, reach } = this.content;
    const { cover } = this.brand;
    const slide = this.pres.addSlide({ masterName: 'Cover' });
    this.text(slide, brandName, LEFT, 0.7, WIDTH, 0.4, { fontSize: 20, bold: true, color: cover.text });
    slide.addText(`${period}\n社群成果報告`, { placeholder: 'title', lang: 'zh-TW', lineSpacing: 66 });
    const facts = [asOf, capturedAt && `資料抓取時間 ${capturedAt}`].filter(Boolean).join('　');
    if (facts) this.text(slide, facts, LEFT, 3.4, WIDTH, 0.3, { color: cover.text });
    // 封面圖就是本期每篇貼文的觸及；篇數太少時撐不起畫面
    if (reach.timeline.length >= 6) this.reachChart(slide, { x: 0, y: 4.3, w: PAGE_W, h: PAGE_H - 4.3 }, cover);
  }

  summary() {
    const { summary, kpis: [reach, ...others], definitions } = this.content;
    const slide = this.slide(summary.headline);
    this.reachPanel(slide, reach, { x: LEFT, y: 1.6, w: 5.2, h: 4.75 });

    const x = LEFT + 5.2 + 0.55;
    const w = (RIGHT - x - GAP) / 2;
    others.forEach((kpi, i) => {
      const left = x + (i % 2) * (w + GAP);
      const y = 1.6 + Math.floor(i / 2) * 1.35;
      this.rule(slide, left, y, w, this.color.primary, 1.5);
      this.text(slide, kpi.label, left, y + 0.14, w, 0.26, { fontSize: 14, color: this.color.sub });
      this.text(slide, kpi.value, left, y + 0.42, w, 0.62, { fontSize: numberSize(kpi.value, w, 36), bold: true, valign: 'middle' });
    });

    const lines = [
      ...summary.support.map((s) => ({ text: fit(s, RIGHT - x, 16, 2), options: { paraSpaceAfter: 7 } })),
      ...summary.notes.map((n) => ({ text: fit(n, RIGHT - x, 14, 2), options: { fontSize: 14, color: WARN, paraSpaceAfter: 5 } })),
    ];
    lines.slice(0, -1).forEach((line) => { line.options.breakLine = true; });
    if (lines.length) this.text(slide, lines, x, 4.4, RIGHT - x, 1.95);
    this.text(slide, fit(definitions, WIDTH, 12), LEFT, 6.52, WIDTH, 0.22, { fontSize: 12, color: this.color.sub });
  }

  /** 累計觸及與上一期；能比較時才畫長條，否則只寫數字與原因 */
  reachPanel(slide, { label, value, previous }, { x, y, w, h }) {
    const { onPrimary } = this.brand;
    const { reach, previousReach } = this.content.totals;
    const inner = { x: x + 0.45, w: w - 0.9 };
    this.rect(slide, x, y, w, h, this.color.primary);
    // 沒有長條時內容比較少，往中間移
    y += previous?.delta ? 0 : 0.7;
    const line = (text, top, options) => this.text(slide, text, inner.x, y + top, inner.w, 0.28, { fontSize: 14, color: WHITE, ...options });
    line(label, 0.42, { fontSize: 16 });
    this.text(slide, value, inner.x, y + 0.75, inner.w, 1.1, { fontSize: numberSize(value, inner.w, 66), bold: true, color: WHITE, valign: 'middle' });
    if (!previous) return;
    if (previous.delta) {
      const max = Math.max(reach, previousReach, 1);
      this.text(slide, previous.delta, inner.x, y + 1.98, inner.w, 0.45, { fontSize: 24, bold: true, color: WHITE, valign: 'middle' });
      line('本期', 2.75);
      this.rect(slide, inner.x, y + 3.05, (inner.w * reach) / max, 0.2, onPrimary.highlight);
      line(previous.text, 3.5);
      this.rect(slide, inner.x, y + 3.8, (inner.w * previousReach) / max, 0.2, onPrimary.bar);
      if (previous.note) line(fit(previous.note, inner.w, 14), 4.2);
      return;
    }
    if (previous.text) line(previous.text, 2.15, { fontSize: 16 });
    if (previous.note) line(fit(previous.note, inner.w, 14, 2), previous.text ? 2.5 : 2.15, { h: 0.55 });
  }

  topPost() {
    const { topPost: post, totals } = this.content;
    const slide = this.slide(post.heading);
    const w = 5.75;
    this.text(slide, [
      { text: fit(post.name, w, 20, 2), options: { fontSize: 20, bold: true, breakLine: true, paraSpaceAfter: 4 } },
      { text: `${post.date}・${post.mediaType}`, options: { fontSize: 14, color: this.color.sub } },
    ], LEFT, 1.65, w, 1.1);

    this.text(slide, percent(post.rate), LEFT, 2.8, w, 1.05, { fontSize: 66, bold: true, color: this.color.highlight, valign: 'middle' });
    const barW = w - 2.3;
    [['這篇的互動率', post.rate, this.color.highlight], ['本期整體', totals.rate, this.color.bar]].forEach(([label, rate, color], i) => {
      const y = 4.05 + i * 0.42;
      this.text(slide, label, LEFT, y, 1.3, 0.28, { fontSize: 14, color: this.color.sub, valign: 'middle' });
      this.rect(slide, LEFT + 1.35, y + 0.04, (barW * rate) / Math.max(post.rate, totals.rate), 0.2, color);
      this.text(slide, percent(rate), LEFT + w - 0.9, y, 0.9, 0.28, { fontSize: 14, bold: i === 0, align: 'right', valign: 'middle' });
    });

    const half = (w - GAP) / 2;
    [['觸及', num(post.reach)], ['互動', num(post.engagement)]].forEach(([label, value], i) => {
      const x = LEFT + i * (half + GAP);
      this.rule(slide, x, 5.25, half, this.color.primary, 1.5);
      this.text(slide, label, x, 5.39, half, 0.26, { fontSize: 14, color: this.color.sub });
      this.text(slide, value, x, 5.67, half, 0.62, { fontSize: 36, bold: true, valign: 'middle' });
    });

    const box = { x: 7.2, y: 1.6, w: RIGHT - 7.2, h: 4.75 };
    const image = this.images.get(post.id);
    if (image) {
      this.containImage(slide, image, box, `貼文圖片：${post.name}`);
      return;
    }
    this.rect(slide, box.x, box.y, box.w, box.h, this.color.tint);
    this.text(slide, fit(post.message, box.w - 1, 16, 12), box.x + 0.5, box.y + 0.42, box.w - 1, box.h - 0.8);
  }

  distribution() {
    const { timeline, top, topShare, concentrated } = this.content.reach;
    const heading = concentrated ? `觸及最高的 ${top.length} 篇佔了 ${Math.round(topShare * 100)}%` : '每篇貼文的觸及';
    const slide = this.slide(heading, '每篇貼文的觸及，依發布日期排列');
    const box = { x: LEFT, y: 2.35, w: 7.3, h: 3.75 };
    this.reachChart(slide, box, this.brand);
    this.rule(slide, box.x, box.y + box.h, box.w, this.color.sub);
    // 日期與名次用文字框自己標；圖表內建的「標籤間隔」有些簡報軟體不支援
    const center = (i) => box.x + ((i + 0.5) * box.w) / timeline.length;
    const step = Math.ceil(timeline.length / 6);
    timeline.forEach((r, i) => {
      if (i % step === 0) this.text(slide, r.date, center(i) - 0.4, box.y + box.h + 0.1, 0.8, 0.26, { fontSize: 14, color: this.color.sub, align: 'center' });
      if (r.rank) this.text(slide, String(r.rank), center(i) - 0.2, box.y + box.h * (1 - r.reach / top[0].reach) - 0.33, 0.4, 0.28, { fontSize: 14, bold: true, align: 'center' });
    });

    const x = 8.75;
    const w = RIGHT - x;
    const rowH = 1.45;
    const indent = top.some((r) => this.images.has(r.id)) ? 1.45 : 0.4;
    top.forEach((r, i) => {
      const y = TOP + i * (rowH + 0.08);
      const image = this.images.get(r.id);
      this.rule(slide, x, y, w, this.color.primary, 1.5);
      this.text(slide, String(i + 1), x, y + 0.18, 0.3, 0.3, { fontSize: 14, bold: true });
      if (image) this.coverImage(slide, image, { x: x + 0.28, y: y + 0.2, w: 1, h: 1 }, `貼文圖片：${r.name}`);
      this.text(slide, num(r.reach), x + indent, y + 0.12, w - indent, 0.42, { fontSize: 24, bold: true, valign: 'middle' });
      this.text(slide, [
        { text: fit(r.name, w - indent, 14, 2), options: { breakLine: true } },
        { text: `${r.date}・${r.mediaType}`, options: { fontSize: 12, color: this.color.sub } },
      ], x + indent, y + 0.56, w - indent, 0.8, { fontSize: 14 });
    });
  }

  media() {
    const { types, note, heading } = this.content.media;
    const slide = this.slide(heading, note);
    const columns = [
      { label: '平均每篇觸及', x: 3.75, value: (t) => t.avgReach, format: num },
      { label: '互動率', x: 8.35, value: (t) => t.rate, format: percent },
    ];
    const w = RIGHT - columns[1].x;
    // 篇數夠的素材至少要兩種，才標出互動率最高的；篇數不夠的畫淡一點
    const enough = types.filter((t) => t.enough);
    const best = enough.length >= 2 ? enough[0] : null;
    const rowH = Math.min(1.05, (BOTTOM - TOP - 0.42) / types.length);
    this.text(slide, '素材', LEFT, TOP, 2, 0.28, { fontSize: 14, color: this.color.sub });
    columns.forEach((c) => this.text(slide, c.label, c.x, TOP, w, 0.28, { fontSize: 14, color: this.color.sub }));
    this.rule(slide, LEFT, TOP + 0.42, WIDTH, this.color.primary, 1.5);
    types.forEach((t, i) => {
      const y = TOP + 0.42 + i * rowH;
      const middle = { valign: 'middle' };
      this.text(slide, [
        { text: t.type, options: { fontSize: 20, bold: true } },
        { text: `　${t.count} 篇`, options: { fontSize: 14, color: this.color.sub } },
      ], LEFT, y, 2.8, rowH, middle);
      columns.forEach((c) => {
        const value = c.value(t);
        const max = Math.max(...types.map((other) => c.value(other) || 0));
        const barW = value ? ((w - 1.2) * value) / max : 0;
        const color = !t.enough ? this.brand.line : c.label === '互動率' && t === best ? this.color.highlight : this.color.bar;
        if (value) this.rect(slide, c.x, y + rowH / 2 - 0.14, barW, 0.28, color);
        this.text(slide, value === null ? '—' : c.format(value), c.x + barW + (value ? 0.15 : 0), y, 1.05, rowH, { bold: true, ...middle });
      });
      this.rule(slide, LEFT, y + rowH, WIDTH);
    });
  }

  posts() {
    const { posts } = this.content;
    const shown = posts.slice(0, MAX_POSTS);
    const all = shown.length === posts.length;
    const slide = this.slide(all ? '貼文明細' : `互動率前 ${MAX_POSTS} 名的貼文`, all ? '依互動率由高到低' : `本期共 ${posts.length} 篇，完整明細在 HTML 報告與 Excel`);
    const columns = [
      { label: '#', w: 0.45 },
      { label: '貼文', w: 5.35 },
      { label: '日期', w: 0.8 },
      { label: '素材', w: 0.8 },
      { label: '觸及', w: 1.0, align: 'right' },
      { label: '互動', w: 0.9, align: 'right' },
      { label: '互動率', w: 1.05, align: 'right', bold: true },
      { label: '', w: 1.48 },
    ];
    const rowH = 0.5;
    const first = (r, i) => (r === 0 && columns[i].label === '貼文' ? { bold: true } : {});
    this.table(slide, columns, shown.map((p, i) => [
      String(i + 1), p.name, p.date, p.mediaType, p.reach === null ? '—' : num(p.reach), num(p.engagement), p.rate === null ? '—' : percent(p.rate), '',
    ]), TOP - 0.1, rowH, first);
    shown.forEach((p, i) => {
      if (!p.rate) return;
      this.rect(slide, RIGHT - 1.33, TOP - 0.1 + 0.42 + (i + 0.5) * rowH - 0.09, (1.33 * p.rate) / posts[0].rate, 0.18, i === 0 ? this.color.highlight : this.color.bar);
    });
  }

  insights() {
    const { kind, note, heading, items } = this.content.insights;
    const slide = this.slide(heading, note);
    if (kind === 'ai') this.insightCards(slide, items);
    else this.patternCharts(slide, items);
  }

  insightCards(slide, items) {
    const perRow = items.length === 4 ? 2 : items.length;
    const gap = 0.25;
    const w = Math.min(5.79, (WIDTH - (perRow - 1) * gap) / perRow);
    const h = items.length === 4 ? 2.18 : 3.9;
    const inner = w - 0.7;
    const lines = items.length === 4 ? 1 : 2;
    items.forEach((item, i) => {
      const x = LEFT + (i % perRow) * (w + gap);
      const y = TOP - 0.1 + Math.floor(i / perRow) * (h + gap);
      const samples = item.samples.map((s) => s.name).join('、');
      this.rect(slide, x, y, w, h, this.color.tint);
      this.text(slide, fit(`${item.label}${item.isNew ? '・本期較突出' : ''}`, inner, 14), x + 0.35, y + 0.22, inner, 0.26, { fontSize: 14, color: this.color.sub });
      this.text(slide, [
        { text: fit(item.title, inner, 20, lines), options: { fontSize: 20, bold: true, breakLine: true, paraSpaceAfter: 5 } },
        ...item.tips.map((tip, t) => ({
          text: fit(tip, inner - 0.25, 14, lines),
          options: { fontSize: 14, bullet: { indent: 13 }, breakLine: t < item.tips.length - 1 },
        })),
      ], x + 0.35, y + 0.5, inner, h - 0.9);
      if (samples) this.text(slide, fit(`參考貼文：${samples}`, inner, 12), x + 0.35, y + h - 0.38, inner, 0.22, { fontSize: 12, color: this.color.sub });
    });
  }

  /** 每個特徵一組直條，所有特徵用同一個比例尺 */
  patternCharts(slide, items) {
    const gap = 0.55;
    const w = Math.min(5.6, (WIDTH - (items.length - 1) * gap) / items.length);
    const max = Math.max(...items.flatMap((p) => [p.yes.rate, p.no.rate]), 0.0001);
    const base = 5.75;
    const tallest = 2.15;
    const half = w / 2;
    const barW = Math.min(1.1, half - 0.2);
    items.forEach((item, i) => {
      const x = LEFT + i * (w + gap);
      this.rule(slide, x, TOP, w, this.color.primary, 1.5);
      this.text(slide, fit(item.title, w, 18, 2), x, TOP + 0.18, w, 0.7, { fontSize: 18, bold: true });
      [item.yes, item.no].forEach((group, g) => {
        const left = x + g * half;
        const h = Math.max(0.03, (tallest * group.rate) / max);
        const wins = group.rate === Math.max(item.yes.rate, item.no.rate);
        this.text(slide, percent(group.rate), left, base - h - 0.5, half, 0.42, { fontSize: numberSize(percent(group.rate), half, 24), bold: true, align: 'center', valign: 'bottom' });
        this.rect(slide, left + (half - barW) / 2, base - h, barW, h, wins ? this.color.highlight : this.color.bar);
        this.text(slide, [
          { text: fit(group.label, half, 14), options: { breakLine: true } },
          { text: `${group.count} 篇`, options: { color: this.color.sub } },
        ], left, base + 0.12, half, 0.6, { fontSize: 14, align: 'center' });
      });
      this.rule(slide, x, base, w, this.color.sub);
    });
  }

  comments() {
    const { note, summary, heading, items } = this.content.comments;
    const slide = this.slide(heading, note);
    this.text(slide, fit(summary, WIDTH, 16, 2), LEFT, 1.8, WIDTH, 0.6);
    const shown = items.slice(0, 5);
    const columns = [{ label: '類別', x: LEFT, w: 3.3 }, { label: '留言原文', x: 4.55, w: 3.9 }, { label: '貼文方向', x: 8.95, w: RIGHT - 8.95 }];
    const y0 = 2.98;
    const rowH = Math.min(1.1, (BOTTOM + 0.1 - y0) / shown.length);
    columns.forEach((c) => this.text(slide, c.label, c.x, y0 - 0.38, c.w, 0.28, { fontSize: 14, color: this.color.sub }));
    this.rule(slide, LEFT, y0, WIDTH, this.color.primary, 1.5);
    shown.forEach((item, i) => {
      const y = y0 + i * rowH;
      const cell = (text, c, options) => this.text(slide, text, c.x, y, c.w, rowH, { fontSize: 14, valign: 'middle', ...options });
      this.text(slide, item.percentage ? `${item.percentage}%` : '—', LEFT, y, 1.2, rowH, { fontSize: 28, bold: true, color: this.color.primary, valign: 'middle' });
      cell(fit(item.name, 2.05, 16, 2), { x: LEFT + 1.25, w: 2.15 }, { fontSize: 16, bold: true });
      cell(item.quotes[0] ? fit(`「${item.quotes[0]}」`, columns[1].w, 14, 2) : '—', columns[1]);
      cell(fit(item.suggestion || '—', columns[2].w, 14, 2), columns[2]);
      this.rule(slide, LEFT, y + rowH, WIDTH);
    });
  }

  /** 由左到右的時間軸 */
  plan() {
    const { note, rows } = this.content.plan;
    const slide = this.slide('活動方向範本', note);
    const gap = 0.45;
    const w = (WIDTH - (rows.length - 1) * gap) / rows.length;
    const y = TOP + 0.2;
    this.rule(slide, LEFT, y, WIDTH, this.color.bar, 2);
    rows.forEach((row, i) => {
      const x = LEFT + i * (w + gap);
      const [when, occasion = ''] = row.timing.replace('）', '').split('（');
      slide.addShape('ellipse', { x, y: y - 0.1, w: 0.2, h: 0.2, fill: { color: this.color.highlight } });
      this.text(slide, when.trim(), x, y + 0.3, w, 0.5, { fontSize: 28, bold: true, valign: 'middle' });
      this.text(slide, fit(occasion, w, 14), x, y + 0.85, w, 0.28, { fontSize: 14, color: this.color.sub });
      this.text(slide, [
        { text: fit(row.direction, w, 18, 2), options: { fontSize: 18, bold: true, breakLine: true, paraSpaceAfter: 6 } },
        { text: fit(row.material, w, 14, 2), options: { fontSize: 14, color: this.color.sub, breakLine: true, paraSpaceAfter: 8 } },
        { text: fit(row.benefit, w, 14, 7), options: { fontSize: 14 } },
      ], x, y + 1.35, w, BOTTOM - y - 1.35);
    });
  }
}

module.exports = PptxBuilder;
module.exports.fit = fit;
