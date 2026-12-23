// Slim · 今日紀錄圖（程式自己畫，不經過 AI，照片不離開這台裝置）。
//
// 為什麼是 canvas 而不是「產生提示詞請 AI 畫」：AI 排版每次都不一樣，
// 而這張圖是要每天存檔對照的——排版一變就沒辦法比。而且照片不能上傳。
//
// 用法：renderDailyReport(data) → HTMLCanvasElement（呼叫端自己 toBlob 下載）。
// 畫面語言跟 App 同一套：css/tokens.css 的「配色一 檸檬藍」＋源泉圓體。

import { TK, SANS } from './tokens.js';
import { MEALS } from './schema.js';
import { weekdayLabel, macroTargets } from './nutrition.js';
import { displayOf, tracksOf, sideOf } from './tracks.js';

// 這幾個常數與下面的繪圖原語都 export 出去：期間分析報告圖（js/period-image.js）
// 是另一張圖、另一套版面，但它必須跟這張用同一支筆——同樣的圓角、同樣的截字規則、
// 同樣的字型建構式。複製一份過去的話，兩張圖會慢慢長得不像同一個 app 畫的。
export const W = 1080;
export const PAD = 40;
const GAP = 22;
const COL_R = 390;
const COL_L = W - PAD * 2 - COL_R - GAP;   // 588
const X_L = PAD;
const X_R = PAD + COL_L + GAP;
export const R_CARD = 26;     // App 的 20px 放大到 1080 寬約等於這個手感
export const R_SOFT = 18;
const H_MIN = 1080;

export const n0 = (v) => Math.round(Number(v) || 0);
export const n1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
export const thou = (v) => n0(v).toLocaleString('en-US');

export function F(weight, size) {
  return `${weight} ${size}px ${SANS}`;
}

// 等寬數字。源泉的數字十個都是同寬，所以只要開 tabular-nums 就對得整齊。
export function fontFeatures(ctx) {
  if ('fontVariantCaps' in ctx) ctx.fontKerning = 'normal';
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function card(ctx, x, y, w, h) {
  ctx.fillStyle = TK.card;
  roundRect(ctx, x, y, w, h, R_CARD);
  ctx.fill();
}

export function text(ctx, str, x, y, { font, color, align = 'left', baseline = 'alphabetic' }) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(str, x, y);
}

// 名稱太長就截，不要讓它壓到右邊的數字。
export function clip(ctx, str, font, maxWidth) {
  ctx.font = font;
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

/* ───────────────── 版面計算（高度先算完再開 canvas） ───────────────── */

const H_HEAD = 104;
const H_TRI = 248;
const FOOD_PAD = 26;
const FOOD_TITLE = 46;
const FOOD_HEAD = 34;
const ROW_H = 34;
const MEAL_H = 44;
const SUM_H = 58;

function foodRows(day) {
  const rows = [];
  for (const meal of MEALS) {
    const items = (day.meals && day.meals[meal.key]) || [];
    if (!items.length && meal.key === 'other') continue;     // 「其他」沒東西就整段不畫
    rows.push({ kind: 'meal', label: meal.label, items });
    for (const it of items) rows.push({ kind: 'item', item: it });
  }
  return rows;
}

function foodHeight(rows) {
  let h = FOOD_PAD * 2 + FOOD_TITLE + FOOD_HEAD + SUM_H;
  for (const r of rows) h += r.kind === 'meal' ? MEAL_H : ROW_H;
  return h;
}

// 一格要多高：照著那張照片自己的長寬比算，contain 才不會兩側留一大片空白。
// 上下界是防呆用的：全景或極直的照片仍會留邊，但不會把整張報告拉成離譜的長條。
// 上限刻意取 4:3——手機直拍就是 3:4，取小一點會讓最常見的那種照片左右留白。
function cellH(img, w) {
  const iw = (img && (img.naturalWidth || img.width)) || 0;
  const ih = (img && (img.naturalHeight || img.height)) || 0;
  const ratio = iw && ih ? ih / iw : 0.86;
  return Math.round(w * Math.min(4 / 3, Math.max(0.55, ratio)));
}

// 照片格子：1 張就只放一張大的，不把整欄排滿（她指名的）。
function photoGrid(photos) {
  const list = photos || [];
  const count = list.length;
  const inner = COL_R - 40;
  const gap = 14;
  if (count <= 0) return { cells: [], cols: 1, cw: inner, ch: 0, gap };
  if (count === 1) return { cells: [{ c: 0, r: 0, span: 2, h: cellH(list[0], inner) }], cols: 1, cw: inner, ch: 250, gap };
  const cw = (inner - gap) / 2;
  const ch = Math.round(cw * 0.86);
  const cells = [];
  let i = 0;
  // 3 張與 5 張：第一張橫跨兩格，剩下的成對——不然會留一個孤零零的空格。
  if (count === 3 || count === 5) {
    cells.push({ c: 0, r: 0, span: 2, h: cellH(list[0], inner) });
    i = 1;
  }
  let r = cells.length ? 1 : 0;
  let c = 0;
  for (; i < count; i += 1) {
    cells.push({ c, r, span: 1, h: cellH(list[i], cw) });
    c += 1;
    if (c === 2) { c = 0; r += 1; }
  }
  return { cells, cols: 2, cw, ch, gap };
}

function photoHeight(photos) {
  if (!photos || !photos.length) return 0;
  const g = photoGrid(photos);
  let bottom = 0;
  for (const cell of g.cells) {
    const h = cell.h || g.ch;
    const top = cellTop(g, cell);
    bottom = Math.max(bottom, top + h);
  }
  return 20 * 2 + 44 + bottom;
}

// 逐列累加：同一列的高度取該列最高的那一格。
function cellTop(g, cell) {
  const rows = [];
  for (const c of g.cells) {
    rows[c.r] = Math.max(rows[c.r] || 0, c.h || g.ch);
  }
  let top = 0;
  for (let i = 0; i < cell.r; i += 1) top += (rows[i] || 0) + g.gap;
  return top;
}

const SIDE_ROW = 44;

function sideHeight(rows) {
  return 20 * 2 + 40 + rows.length * SIDE_ROW;
}

/* ───────────────── 主函式 ───────────────── */

export function reportTextOf(data) {
  // 要先把這張圖會用到的字全部交給 document.fonts.load，
  // 否則分段子集的字體只會載到 core 那一段，罕用字會掉成系統字。
  const parts = [
    '0123456789 /,.:％%＋+-－', data.date, weekdayLabel(data.date),
    '今日紀錄 熱量 蛋白 碳水 還可以吃 已超出上限 最低 還差 才吃滿 基礎 有氧 合計 尚未記錄',
    '距區間還差 超出區間 在正常區間內 區間 熱量',
    '脂肪 鈉 纖維 糖 沒有設目標 請依醫囑 有樣沒有資料 已吃滿 半額',
    '今日吃了什麼 食物 份量 今日照片 其他 飲水 重訓 有氧 體重 尚無紀錄 有 無 份 kcal g ml 公斤',
  ];
  for (const m of MEALS) parts.push(m.label);
  for (const m of MEALS) {
    for (const it of ((data.day.meals && data.day.meals[m.key]) || [])) {
      parts.push(String(it.name || ''), String(it.servingLabel || ''));
    }
  }
  if (data.day.note) parts.push(String(data.day.note));
  return parts.join(' ');
}

export async function ensureReportFont(data) {
  if (!document.fonts || !document.fonts.load) return;
  const str = reportTextOf(data);
  try {
    await Promise.all([
      document.fonts.load(`400 24px ${SANS}`, str),
      document.fonts.load(`700 24px ${SANS}`, str),
    ]);
  } catch (err) {
    // 字體載不到就讓它退回系統字——圖還是要畫得出來。
  }
}

export function renderDailyReport(data) {
  const { date, profile, day, totals, photos } = data;
  const rows = foodRows(day);
  const sideRows = sideRowsOf(data);
  const macro = macroTargets(profile, day);
  const tracks = tracksOf(profile, day, totals);
  const shown = displayOf(profile).charts;
  const triRows = [];
  for (let i = 0; i < shown.length; i += 3) triRows.push(shown.slice(i, i + 3));
  const triH = triRows.length * (H_TRI + 18);

  const leftH = triH + foodHeight(rows);
  const photoH = photoHeight(photos);
  const rightH = (photoH ? photoH + 18 : 0) + sideHeight(sideRows);
  const bodyH = Math.max(leftH, rightH);
  const H = Math.max(H_MIN, PAD + H_HEAD + bodyH + PAD);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  fontFeatures(ctx);

  ctx.fillStyle = TK.paper;
  ctx.fillRect(0, 0, W, H);

  drawHead(ctx, date);

  const bodyY = PAD + H_HEAD;
  triRows.forEach((keys, i) => drawTri(ctx, X_L, bodyY + i * (H_TRI + 18), keys, { tracks, totals, macro }));
  drawFood(ctx, X_L, bodyY + triH, rows, totals);

  let ry = bodyY;
  if (photoH) {
    drawPhotos(ctx, X_R, ry, photos);
    ry += photoH + 18;
  }
  drawSide(ctx, X_R, ry, sideRows);

  return canvas;
}

function sideRowsOf({ profile, day, weightText }) {
  const target = n0(profile.waterTargetMl) || 0;
  return [
    ...(displayOf(profile).water ? [['飲水', `${thou(day.waterMl)}${target ? ` / ${thou(target)}` : ''} ml`]] : []),
    ['重訓', day.didResistance ? '有' : '無'],
    ['有氧', Number.isFinite(day.cardioKcal) && day.cardioKcal > 0 ? `${thou(day.cardioKcal)} kcal` : '無'],
    ['體重', weightText || '尚無紀錄'],
  ];
}

/* ── 日期列。右上角不放任何名字（她指名的）。 ── */
function drawHead(ctx, date) {
  const [y, m, d] = date.split('-');
  text(ctx, `${y} / ${m} / ${d}`, PAD, PAD + 62, {
    font: F(700, 58), color: TK.inkStrong,
  });
  ctx.font = F(700, 58);
  const w = ctx.measureText(`${y} / ${m} / ${d}`).width;
  text(ctx, weekdayLabel(date), PAD + w + 18, PAD + 62, {
    font: F(700, 26), color: TK.ink62,
  });
  text(ctx, '今 日 紀 錄', W - PAD, PAD + 62, {
    font: F(700, 26), color: TK.ink40, align: 'right',
  });
}

/* ── 熱量／蛋白／碳水三讀數 ──
   版面寬度依軌數（cols.length）均分，日後加第四軌（脂肪）只要在 cols
   陣列多塞一個名字，不用再動這個函式的版面算式。 */
function drawTri(ctx, x, y, keys, { tracks, totals, macro }) {
  card(ctx, x, y, COL_L, H_TRI);
  const inner = COL_L - 52;
  const gap = 20;
  // 不滿三項時欄寬照三欄算，最後一排的字才不會比上一排寬。
  const cols = keys;
  const colW = (inner - gap * 2) / 3;
  const left = x + 26;
  const xs = cols.map((_, i) => left + i * (colW + gap));

  // 欄與欄之間的虛線分隔（cols.length - 1 條）
  ctx.save();
  ctx.strokeStyle = TK.cardSunk;
  ctx.lineWidth = 3;
  ctx.setLineDash([9, 9]);
  for (let i = 1; i < cols.length; i += 1) {
    const dx = xs[i] - gap / 2;
    ctx.beginPath();
    ctx.moveTo(dx, y + 28);
    ctx.lineTo(dx, y + H_TRI - 28);
    ctx.stroke();
  }
  ctx.restore();

  keys.forEach((key, i) => drawTrack(ctx, xs[i], y, colW, trackLook(tracks[key], totals, macro)));
}

const SPACED = { kcal: '熱 量', protein: '蛋 白', carb: '碳 水', fat: '脂 肪', sodium: '鈉', fiber: '纖 維', sugar: '糖' };

// 一項營養素在圖上長什麼樣。沒有目標的只寫吃了多少，不畫條、不寫 0。
function trackLook(t, totals, macro) {
  const v = Number(t.value) || 0;
  const side = sideOf(t);
  const look = {
    bigSize: 48, denSize: 15, extraSize: 12, noteSize: 15,
    label: SPACED[t.key], big: t.value === null ? '—' : thou(v),
    bigColor: t.key === 'kcal' ? TK.accentInk : TK.ink,
    den: t.unit, extra: t.missing ? `有 ${t.missing} 樣沒有資料` : '', note: '', noteColor: TK.ink62, ratio: 0, fill: TK.accent2,
  };
  if (t.kind === 'plain') return { ...look, note: t.why, noBar: true };

  if (t.kind === 'band') {
    // 條的刻度上限：永遠比 hi 與目前值都寬一截，區間邊界才不會被擠到條的最右端。
    const max = Math.max(t.hi * 1.35, v * 1.1, t.lo * 1.35, 1);
    return {
      ...look,
      bigColor: side === 'in' ? TK.ink : TK.alertInk,
      den: `${n0(t.lo)}–${n0(t.hi)} g 區間`,
      extra: t.key === 'carb' ? `${n0(macro.carb.pctLo)}–${n0(macro.carb.pctHi)}% 熱量` : '',
      note: side === 'under' ? `距區間還差 ${n1(t.lo - v)} g`
        : side === 'over' ? `超出區間 ${n1(v - t.hi)} g` : '在正常區間內',
      noteColor: side === 'in' ? TK.accentInk : TK.alertInk,
      ratio: v / max,
      fill: side === 'in' ? TK.accent2 : TK.alert,
      // 區間：條上用淡色色塊標出 lo~hi，並在兩端畫短刻度線——跟「單一上限」的
      // 熱量／蛋白兩軌刻意畫得不一樣，不然看起來會像碳水也有一個目標值。
      band: { lo: t.lo, hi: t.hi, max },
    };
  }

  const left = t.target - v;
  if (t.kind === 'floor') {
    return {
      ...look,
      bigColor: left > 0 ? TK.alertInk : TK.ink,
      den: `/ ${n0(t.target)} ${t.unit}`,
      note: left > 0 ? `還差 ${n1(left)} ${t.unit} 才吃滿` : '已吃滿',
      noteColor: left > 0 ? TK.alertInk : TK.accentInk,
      ratio: v / t.target,
    };
  }
  return {
    ...look,
    // 有下限時不寫單位，否則一行放不下，下限的數字會被切掉。
    den: t.floorMin ? `/ ${thou(t.target)} · 最低 ${thou(t.floorMin)}` : `/ ${thou(t.target)} ${t.unit}`,
    mark: t.floorMin ? t.floorMin / t.target : null,
    // 有氧只回補一半（2026-12-22）。這裡要寫加回去的那個數，寫原始的有氧數字會
    // 讓「基礎 ＋ 有氧」加起來不等於上限——圖片是拿出去給人看的，算式錯特別明顯。
    extra: t.ceil && t.ceil.cardio ? `基礎 ${thou(t.ceil.base)} ＋ 有氧半額 ${thou(t.ceil.refund)}` : look.extra,
    note: left >= 0 ? `還可以吃 ${thou(left)} ${t.unit}` : `已超出上限 ${thou(-left)} ${t.unit}`,
    noteColor: left >= 0 ? TK.accentInk : TK.alertInk,
    ratio: v / t.target,
    fill: TK.accent,
  };
}

function drawTrack(ctx, x, y, w, o) {
  const bigSize = o.bigSize || 74;
  const denSize = o.denSize || 20;
  const extraSize = o.extraSize || 17;
  const noteSize = o.noteSize || 21;
  text(ctx, o.label, x, y + 48, { font: F(700, Math.min(22, bigSize)), color: TK.ink62 });
  text(ctx, o.big, x, y + 122, { font: F(700, bigSize), color: o.bigColor });
  text(ctx, clip(ctx, o.den, F(700, denSize), w), x, y + 152, { font: F(700, denSize), color: TK.ink62 });
  if (o.extra) {
    text(ctx, clip(ctx, o.extra, F(400, extraSize), w), x, y + 176, { font: F(400, extraSize), color: TK.ink62 });
  }
  text(ctx, clip(ctx, o.note, F(700, noteSize), w), x, y + 202, { font: F(700, noteSize), color: o.noteColor });

  if (o.noBar) return;
  const barH = 18;
  const barY = y + 216;
  ctx.fillStyle = TK.cardSunk;
  roundRect(ctx, x, barY, w, barH, 9);
  ctx.fill();

  // 區間色塊：畫在底色之上、數值條之下，兩端再疊一條短刻度線。
  if (o.band) {
    const max = o.band.max;
    const zx = x + w * Math.min(1, o.band.lo / max);
    const zx2 = x + w * Math.min(1, o.band.hi / max);
    ctx.fillStyle = TK.accentSoft;
    ctx.fillRect(zx, barY, Math.max(0, zx2 - zx), barH);
  }

  const r = Math.max(0, Math.min(1, o.ratio));
  if (r > 0) {
    ctx.fillStyle = o.fill;
    roundRect(ctx, x, barY, Math.max(12, w * r), barH, 9);
    ctx.fill();
  }

  if (o.band) {
    ctx.save();
    ctx.strokeStyle = TK.ink40;
    ctx.lineWidth = 2;
    for (const edge of [o.band.lo, o.band.hi]) {
      const ex = x + w * Math.min(1, edge / o.band.max);
      ctx.beginPath();
      ctx.moveTo(ex, barY - 4);
      ctx.lineTo(ex, barY + barH + 4);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (o.mark && o.mark < 1) {   // 熱量下限
    ctx.fillStyle = TK.alert;
    ctx.fillRect(x + w * o.mark - 1.5, barY - 5, 3, barH + 10);
  }

  if (o.ratio > 1) {
    ctx.fillStyle = TK.alert;
    roundRect(ctx, x + w - 26, barY, 26, barH, 9);
    ctx.fill();
  }
}

/* ── 今日吃了什麼 ── */
function drawFood(ctx, x, y, rows, totals) {
  const h = foodHeight(rows);
  card(ctx, x, y, COL_L, h);

  const left = x + FOOD_PAD;
  const inner = COL_L - FOOD_PAD * 2;
  const xCarb = x + COL_L - FOOD_PAD;
  const xProt = xCarb - 80;
  const xKcal = xProt - 90;
  const xAmount = xKcal - 95;
  const nameW = xAmount - left - 95;

  text(ctx, '今日吃了什麼', left, y + 42, { font: F(700, 25), color: TK.ink });

  let cy = y + FOOD_PAD + FOOD_TITLE;
  const headBase = cy + 20;
  text(ctx, '食物', left, headBase, { font: F(400, 17), color: TK.ink62 });
  text(ctx, '份量', xAmount, headBase, { font: F(400, 17), color: TK.ink62, align: 'right' });
  text(ctx, '熱量', xKcal, headBase, { font: F(400, 17), color: TK.ink62, align: 'right' });
  text(ctx, '蛋白', xProt, headBase, { font: F(400, 17), color: TK.ink62, align: 'right' });
  text(ctx, '碳水', xCarb, headBase, { font: F(400, 17), color: TK.ink62, align: 'right' });
  cy += FOOD_HEAD;

  for (const row of rows) {
    if (row.kind === 'meal') {
      const base = cy + 30;
      // 餐別用奶油色膠囊，跟 App 的標籤同一個語言
      ctx.font = F(700, 21);
      const tw = ctx.measureText(row.label).width;
      ctx.fillStyle = TK.onBoard;
      roundRect(ctx, left - 10, base - 23, tw + 26, 32, 16);
      ctx.fill();
      text(ctx, row.label, left + 3, base, { font: F(700, 21), color: TK.ink });

      if (!row.items.length) {
        text(ctx, '尚未記錄', xAmount, base, { font: F(400, 19), color: TK.ink62, align: 'right' });
      } else {
        const sub = row.items.reduce((a, it) => ({
          kcal: a.kcal + (Number(it.kcal) || 0),
          protein: a.protein + (Number(it.protein) || 0),
          carb: a.carb + (Number(it.carb) || 0),
        }), { kcal: 0, protein: 0, carb: 0 });
        text(ctx, thou(sub.kcal), xKcal, base, { font: F(700, 20), color: TK.ink, align: 'right' });
        text(ctx, String(n1(sub.protein)), xProt, base, { font: F(700, 20), color: TK.ink, align: 'right' });
        text(ctx, String(n1(sub.carb)), xCarb, base, { font: F(700, 20), color: TK.ink, align: 'right' });
      }
      ctx.fillStyle = TK.line;
      ctx.fillRect(left, cy + MEAL_H - 8, inner, 2);
      cy += MEAL_H;
      continue;
    }

    const it = row.item;
    const base = cy + 23;
    const unit = it.unit === 'g' ? 'g' : (it.servingLabel || '份');
    text(ctx, clip(ctx, String(it.name || ''), F(400, 20), nameW), left, base, {
      font: F(400, 20), color: TK.ink,
    });
    text(ctx, `${n0(it.amount)} ${unit}`, xAmount, base, {
      font: F(400, 19), color: TK.ink62, align: 'right',
    });
    text(ctx, thou(it.kcal), xKcal, base, { font: F(400, 20), color: TK.accentInk, align: 'right' });
    text(ctx, String(n1(it.protein)), xProt, base, { font: F(400, 20), color: TK.ink, align: 'right' });
    text(ctx, String(n1(it.carb)), xCarb, base, { font: F(400, 20), color: TK.ink, align: 'right' });
    ctx.fillStyle = TK.cardSunk;
    ctx.fillRect(left, cy + ROW_H - 7, inner, 1);
    cy += ROW_H;
  }

  ctx.fillStyle = TK.ink;
  ctx.fillRect(left, cy + 6, inner, 3);
  const base = cy + 46;
  text(ctx, '合計', left, base, { font: F(700, 25), color: TK.ink });
  text(ctx, thou(totals.kcal), xKcal, base, { font: F(700, 26), color: TK.accentInk, align: 'right' });
  text(ctx, String(n1(totals.protein)), xProt, base, { font: F(700, 26), color: TK.ink, align: 'right' });
  text(ctx, String(n1(totals.carb)), xCarb, base, { font: F(700, 26), color: TK.ink, align: 'right' });
}

/* ── 今日照片。只有一張就只畫一張，不排滿。 ── */
function drawPhotos(ctx, x, y, photos) {
  const h = photoHeight(photos);
  card(ctx, x, y, COL_R, h);
  text(ctx, '今 日 照 片', x + 20, y + 42, { font: F(700, 23), color: TK.ink });

  const g = photoGrid(photos);
  const top0 = y + 20 + 44;
  photos.forEach((img, i) => {
    const cell = g.cells[i];
    if (!cell) return;
    const cw = cell.span === 2 ? (COL_R - 40) : g.cw;
    const ch = cell.h || g.ch;
    const px = x + 20 + (cell.span === 2 ? 0 : cell.c * (g.cw + g.gap));
    const py = top0 + cellTop(g, cell);
    drawContain(ctx, img, px, py, cw, ch);
  });
}

// 整張放進格子裡，不裁切也不變形（2026-12-11 Tess：直式的便當照上下被切掉）。
// 格子的高度已經照長寬比算過，所以多數情況下這裡幾乎不會留邊。
function drawContain(ctx, img, x, y, w, h) {
  ctx.save();
  roundRect(ctx, x, y, w, h, R_SOFT);
  ctx.clip();
  ctx.fillStyle = TK.cardSunk;
  ctx.fillRect(x, y, w, h);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (iw && ih) {
    const scale = Math.min(w / iw, h / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }
  ctx.restore();
}

/* ── 其他 ── */
function drawSide(ctx, x, y, rows) {
  const h = sideHeight(rows);
  card(ctx, x, y, COL_R, h);
  text(ctx, '其 他', x + 22, y + 42, { font: F(700, 23), color: TK.ink });
  let cy = y + 20 + 40;
  rows.forEach(([k, v], i) => {
    const base = cy + 28;
    text(ctx, k, x + 22, base, { font: F(400, 21), color: TK.ink });
    text(ctx, v, x + COL_R - 22, base, { font: F(700, 21), color: TK.ink, align: 'right' });
    if (i < rows.length - 1) {
      ctx.fillStyle = TK.cardSunk;
      ctx.fillRect(x + 22, cy + SIDE_ROW - 8, COL_R - 44, 1);
    }
    cy += SIDE_ROW;
  });
}
