// Slim · 期間分析報告圖（直式長圖，程式自己畫）。
//
// 跟「今日紀錄圖」（js/report-image.js）的分工：那張回答「今天吃成怎樣」，
// 這張回答「這段期間走成怎樣」。所以這張不畫照片、不列單品，改畫趨勢。
//
// 為什麼數字是程式算的、只有分析文字來自 AI：
//   數字要能跟 App 畫面上的數字對得起來——同一段期間在趨勢頁看到 1,412 kcal，
//   圖上就不可以寫 1,408。所以每一個數字都走 nutrition.js 的 periodSummary()，
//   跟畫面共用同一份算法；AI 只負責它真正擅長的那件事：講出哪裡該改。
//
// 用法：
//   const data = { from, to, profile, days, metrics, summary, tdee, highlights };
//   await ensurePeriodFont(data);
//   const canvas = renderPeriodReport(data);   // 呼叫端自己 toBlob 下載
//
// 畫面語言跟 App 同一套，筆也同一支——原語全部 import 自 report-image.js。

import { machineName, primaryOf, sourcesOf } from './machines.js';
import { TK, SANS } from './tokens.js';
import { dateRange, diffDays } from './nutrition.js';
import {
  W, PAD, R_SOFT, n0, n1, thou, F, fontFeatures, roundRect, card, text, clip,
} from './report-image.js';

const INNER = W - PAD * 2;          // 1000
const GAP = 22;
const H_HEAD = 104;
const H_SUM = 344;
const H_CHART = 330;
const H_FOOT = 54;
const CARD_PAD = 26;
const TITLE_H = 46;
const AXIS_H = 30;
// 左邊留給刻度數字的欄寬。不留的話數字會畫在第一根長條上被蓋掉（第一版實跑的結果）。
const AXIS_W = 62;
const HALF = (INNER - GAP) / 2;     // 489

/* ───────────────── 小工具 ───────────────── */

// 中日文沒有空格可以斷，所以一個字一個字量——英文與數字夾在中間時不會被切斷，
// 是因為下面遇到 ASCII 會往前找到這一段的開頭再換行。
function wrapText(ctx, str, font, maxWidth) {
  ctx.font = font;
  const src = String(str || '').trim();
  if (!src) return [];
  const out = [];
  let line = '';
  for (const ch of src) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      out.push(line);
      line = ch;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
}

// 往回看 size 天，把這個視窗裡「有量到的那幾筆」平均起來。
//
// 為什麼不直接用 nutrition.js 的 movingAverage()：那一支要求視窗內每一天都有值
// （它是給「每天都會有一筆」的攝取量用的）。體重是隔幾天才量一次，補成逐日序列之後
// 視窗裡必然有 null，於是整條線都是 null——圖例寫著有這條線而圖上沒有，
// 那比沒有這條線更糟。所以這裡改成「視窗內至少 minPoints 筆就算得出來」。
function trailingMean(points, size, minPoints) {
  const list = Array.isArray(points) ? points : [];
  const win = Math.max(1, Math.round(size) || 1);
  const need = Math.max(1, minPoints || 1);
  return list.map((p, i) => {
    const slice = list.slice(Math.max(0, i - win + 1), i + 1);
    const nums = slice.map((x) => x.value).filter((v) => Number.isFinite(v));
    return {
      date: p.date,
      value: nums.length >= need ? nums.reduce((a, b) => a + b, 0) / nums.length : null,
    };
  });
}

function mmdd(dateStr) {
  const [, m, d] = String(dateStr).split('-');
  return `${Number(m)}/${Number(d)}`;
}

// 「幾天打了幾天」這種比例，分母是 0 的時候不可以寫成 0%——那會被讀成
// 「一天都沒達標」，實際是「這段期間根本沒有紀錄」。
function rate(hit, total) {
  if (!total) return '—';
  return `${Math.round(hit / total * 100)}%`;
}

/* ───────────────── 字型 ───────────────── */

export function periodTextOf(data) {
  const parts = [
    '0123456789 /,.:％%＋+-－~～kcal g ml kg',
    '期間報告 共 天 平均每天 期間平均 達標天數 熱量 蛋白 碳水 脂肪 鈉 飲水',
    '上限內 吃滿 在區間 碳水佔比 有氧 重訓 體重變化 每週 尚無資料 資料不足 實測 公式估',
    '沒有設目標 每日熱量與上限 每日蛋白 每日碳水 體重趨勢 移動平均 正常區間 目標 已移除的機器',
    ...sourcesOf(data.profile, data.metrics).map((id) => machineName(data.profile, id)),
    '重點分析 下週只改這一件事 這份報告沒有附摘要 沒有紀錄的那幾天不計入平均',
    '資料由這台裝置自己算 分析文字來自 AI 產生於',
    String(data.from || ''), String(data.to || ''),
  ];
  for (const d of (data.days || [])) parts.push(String(d.date || ''));
  for (const m of (data.metrics || [])) parts.push(String(m.date || ''));
  const hi = data.highlights;
  if (hi) {
    for (const p of (hi.points || [])) parts.push(String(p));
    if (hi.oneThing) parts.push(String(hi.oneThing));
  }
  return parts.join(' ');
}

export async function ensurePeriodFont(data) {
  if (!document.fonts || !document.fonts.load) return;
  const str = periodTextOf(data);
  try {
    await Promise.all([
      document.fonts.load(`400 24px ${SANS}`, str),
      document.fonts.load(`700 24px ${SANS}`, str),
    ]);
  } catch (err) {
    // 字體載不到就讓它退回系統字——圖還是要畫得出來。
  }
}

/* ───────────────── 主函式 ───────────────── */

export function renderPeriodReport(data) {
  const { from, to, profile, summary, highlights } = data;

  const analysisH = analysisHeight(highlights);
  const H = PAD + H_HEAD
    + H_SUM + GAP
    + H_CHART + GAP
    + H_CHART + GAP
    + H_CHART + GAP
    + analysisH
    + H_FOOT + PAD;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  fontFeatures(ctx);

  ctx.fillStyle = TK.paper;
  ctx.fillRect(0, 0, W, H);

  drawHead(ctx, from, to, summary);

  let y = PAD + H_HEAD;
  drawSummary(ctx, PAD, y, { profile, summary, tdee: data.tdee });
  y += H_SUM + GAP;

  drawKcalChart(ctx, PAD, y, summary, data.todayDate);
  y += H_CHART + GAP;

  drawProteinChart(ctx, PAD, y, summary, data.todayDate);
  drawCarbChart(ctx, PAD + HALF + GAP, y, summary, data.todayDate);
  y += H_CHART + GAP;

  drawWeightChart(ctx, PAD, y, summary, data.profile);
  y += H_CHART + GAP;

  drawAnalysis(ctx, PAD, y, highlights, analysisH);
  y += analysisH;

  drawFoot(ctx, y, data);

  return canvas;
}

/* ── 頭：這張圖在講哪一段期間。放最大的就是日期區間，因為報告活得比畫面久。 ── */
function drawHead(ctx, from, to, summary) {
  const span = `${String(from).replace(/-/g, '/')} ～ ${String(to).replace(/-/g, '/')}`;
  text(ctx, span, PAD, PAD + 58, { font: F(700, 44), color: TK.inkStrong });
  ctx.font = F(700, 44);
  const w = ctx.measureText(span).width;
  const total = summary ? summary.dayCount : 0;
  const logged = summary ? summary.loggedDays : 0;
  text(ctx, `共 ${total} 天 · 有紀錄 ${logged} 天`, PAD + w + 18, PAD + 58, {
    font: F(700, 22), color: TK.ink62,
  });
  text(ctx, '期 間 報 告', W - PAD, PAD + 58, {
    font: F(700, 26), color: TK.ink40, align: 'right',
  });
}

/* ── 區一 · 期間平均與達標天數 ──
   八格：上排四個營養素的每日平均，下排四個「這段期間做到幾天」。
   格數寫在陣列裡，日後要加一格不用動版面算式。 */
// 沒有設目標就沒有「達標幾天」可以數。寫 0 天會讓人以為每天都沒做到。
function hitCell(label, days, logged, sub) {
  if (!Number.isFinite(days)) return { label, big: '—', unit: '', sub: '沒有設目標', color: TK.ink };
  return { label, big: String(days), unit: `/ ${logged} 天`, sub: sub || rate(days, logged), color: TK.ink };
}

function drawSummary(ctx, x, y, { profile, summary, tdee }) {
  card(ctx, x, y, INNER, H_SUM);
  const left = x + CARD_PAD;
  text(ctx, '期 間 平 均', left, y + 42, { font: F(700, 25), color: TK.ink });
  text(ctx, '沒有紀錄的那幾天不計入平均', x + INNER - CARD_PAD, y + 42, {
    font: F(400, 16), color: TK.ink62, align: 'right',
  });

  const s = summary || { avg: {}, hit: {}, cardio: {} };
  const p = profile || {};
  const logged = s.loggedDays || 0;
  // 期間內改過目標就寫出範圍，不拿現在的數字代表過去。
  const prot = (s.days || []).map((r) => r.proteinTarget).filter(Boolean);
  const protSpan = prot.length ? [...new Set([Math.min(...prot), Math.max(...prot)])].map(n0).join('~') : (n0(p.proteinTargetG) || '');

  const wt = s.weight;
  const weightBig = wt ? `${wt.deltaKg > 0 ? '+' : ''}${n1(wt.deltaKg)}` : '—';
  const weightSub = wt
    ? `每週 ${wt.perWeekKg > 0 ? '+' : ''}${n1(wt.perWeekKg)} kg` +
      (wt.pctPerWeek === null ? '' : `（${n1(Math.abs(wt.pctPerWeek))}%）`)
    : '沒有兩筆以上的體重';

  const cells = [
    { label: '平均熱量', big: thou(s.avg.kcal), unit: 'kcal',
      sub: s.avg.ceiling ? `上限平均 ${thou(s.avg.ceiling)}` : '', color: TK.accentInk },
    { label: '平均蛋白', big: String(n0(s.avg.protein)), unit: 'g',
      sub: protSpan ? `目標 ${protSpan} g` : '', color: TK.ink },
    { label: '平均碳水', big: String(n0(s.avg.carb)), unit: 'g',
      sub: s.carbSharePct === null ? '' : `佔總熱量 ${n1(s.carbSharePct)}%`, color: TK.ink },
    { label: '平均脂肪', big: String(n0(s.avg.fat)), unit: 'g',
      sub: s.avg.sodium === null ? '' : `平均鈉 ${thou(s.avg.sodium)} mg`, color: TK.ink },

    hitCell('熱量在上限內', s.hit.kcal, logged),
    hitCell('蛋白吃滿', s.hit.protein, logged),
    hitCell('碳水在區間', s.hit.carbIn, logged, `低 ${s.hit.carbUnder || 0}　高 ${s.hit.carbOver || 0}`),
    { label: '體重變化', big: weightBig, unit: wt ? 'kg' : '',
      sub: weightSub, color: wt && wt.deltaKg > 0 ? TK.alertInk : TK.accentInk },
  ];

  const cols = 4;
  const gap = 18;
  const cw = (INNER - CARD_PAD * 2 - gap * (cols - 1)) / cols;
  const rowH = 104;
  const top = y + CARD_PAD + TITLE_H;

  cells.forEach((cell, i) => {
    const cx = left + (i % cols) * (cw + gap);
    const cy = top + Math.floor(i / cols) * (rowH + 14);
    text(ctx, clip(ctx, cell.label, F(700, 17), cw), cx, cy + 20, {
      font: F(700, 17), color: TK.ink62,
    });
    text(ctx, cell.big, cx, cy + 68, { font: F(700, 42), color: cell.color });
    ctx.font = F(700, 42);
    const bw = ctx.measureText(cell.big).width;
    if (cell.unit) {
      text(ctx, cell.unit, cx + bw + 8, cy + 68, { font: F(700, 17), color: TK.ink62 });
    }
    if (cell.sub) {
      text(ctx, clip(ctx, cell.sub, F(400, 16), cw), cx, cy + 92, {
        font: F(400, 16), color: TK.ink62,
      });
    }
  });

  // 實測 TDEE 放在最底下一行：它是整段期間才算得出來的數字，不屬於任何一格。
  const line = tdee && Number.isFinite(tdee.tdee)
    ? `實測 TDEE ${thou(tdee.tdee)} kcal（相隔 ${tdee.daysUsed} 天，平均攝取 ${thou(tdee.avgIntake)} kcal）` +
      (p.tdeeFormula ? ` · 公式估 ${thou(p.tdeeFormula)} kcal` : '')
    : `實測 TDEE：資料不足 7 天${p.tdeeFormula ? '，目前只能用公式估值' : '，還算不出來'}`;
  // 有氧與重訓接在同一行的右半：它們是「這段期間做了什麼」而不是「吃了什麼」，
  // 不值得各佔一格，但也不該算完就沒人看——熱量上限本來就是靠有氧浮動的。
  const act = `有氧 ${s.cardio.days} 天 / ${thou(s.cardio.kcal)} kcal · 重訓 ${s.resistanceDays} 天`;
  const by = y + H_SUM - 22;
  ctx.fillStyle = TK.cardSunk;
  ctx.fillRect(left, by - 26, INNER - CARD_PAD * 2, 1);
  ctx.font = F(400, 17);
  const actW = ctx.measureText(act).width;
  text(ctx, clip(ctx, line, F(400, 17), INNER - CARD_PAD * 2 - actW - 30), left, by, {
    font: F(400, 17), color: TK.ink70,
  });
  text(ctx, act, x + INNER - CARD_PAD, by, {
    font: F(400, 17), color: TK.ink70, align: 'right',
  });
}

/* ───────────────── 圖表原語 ───────────────── */

// 長條圖的外框與標題，回傳畫圖用的那塊矩形。
function chartFrame(ctx, x, y, w, title, legend) {
  card(ctx, x, y, w, H_CHART);
  text(ctx, title, x + CARD_PAD, y + 42, { font: F(700, 23), color: TK.ink });
  if (legend) {
    text(ctx, clip(ctx, legend, F(400, 15), w - CARD_PAD * 2 - 200), x + w - CARD_PAD, y + 42, {
      font: F(400, 15), color: TK.ink62, align: 'right',
    });
  }
  return {
    px: x + CARD_PAD + AXIS_W,
    py: y + CARD_PAD + TITLE_H,
    pw: w - CARD_PAD * 2 - AXIS_W,
    ph: H_CHART - CARD_PAD * 2 - TITLE_H - AXIS_H,
  };
}

// 一個日期標籤大約吃掉 62px（「12/22」加左右喘息）。能放幾個由寬度決定，
// 不是固定的 8 個——半寬的小圖只有 489px，固定 8 個會讓最後兩個疊在一起。
function axisStep(plot, count) {
  const fit = Math.max(2, Math.floor(plot.pw / 62));
  return Math.max(1, Math.ceil(count / fit));
}

// 日期軸。最後一格一定要標（它是這段期間的結尾），但如果它會撞到前一個被標的，
// 就讓前一個讓位——寧可少一個中間的刻度，不要兩個數字疊著。
function drawAxis(ctx, plot, dates, xOf) {
  const step = axisStep(plot, dates.length);
  const at = xOf || ((i) => plot.px + (plot.pw / Math.max(1, dates.length)) * (i + 0.5));
  const picked = [];
  for (let i = 0; i < dates.length; i += step) picked.push(i);
  const last = dates.length - 1;
  if (picked[picked.length - 1] !== last) {
    if (last - picked[picked.length - 1] < step * 0.7) picked.pop();
    picked.push(last);
  }
  for (const i of picked) {
    text(ctx, mmdd(dates[i]), at(i), plot.py + plot.ph + 22, {
      font: F(400, 15), color: TK.ink62, align: 'center',
    });
  }
  ctx.fillStyle = TK.line;
  ctx.fillRect(plot.px, plot.py + plot.ph, plot.pw, 2);
}

// 橫向刻度線＋左側數字。沒有它就只看得出「哪天比較高」，看不出「高多少」。
function drawGrid(ctx, plot, max, unit) {
  for (let i = 1; i <= 3; i += 1) {
    const v = max * (i / 3);
    const gy = plot.py + plot.ph - plot.ph * (i / 3);
    ctx.fillStyle = TK.lineFaint;
    ctx.fillRect(plot.px, gy, plot.pw, 1);
    text(ctx, i === 3 && unit ? `${thou(v)} ${unit}` : thou(v), plot.px - 10, gy + 5, {
      font: F(400, 14), color: TK.ink40, align: 'right',
    });
  }
}

// 每日長條。o.limits／o.bands 是「逐日」的，因為上限會隨當天有氧浮動——
// 畫成一條水平線會騙人（那是平均值，不是任何一天的上限）。
function drawBars(ctx, plot, o) {
  const { dates, values } = o;
  const n = Math.max(1, dates.length);
  const cw = plot.pw / n;
  const barW = Math.max(6, Math.min(44, cw * 0.62));

  let max = 1;
  for (const v of values) if (Number.isFinite(v)) max = Math.max(max, v);
  for (const l of (o.limits || []).concat(o.floors || [])) if (Number.isFinite(l)) max = Math.max(max, l);
  for (const h of (o.bandHi || [])) if (Number.isFinite(h)) max = Math.max(max, h);
  max *= 1.18;

  const yOf = (v) => plot.py + plot.ph - plot.ph * Math.max(0, Math.min(1, v / max));

  // 刻度線先畫，長條才蓋在它上面。
  drawGrid(ctx, plot, max, o.unit || '');

  // 區間帶先畫（逐日的帶子寬度不同，所以一格一格塗）。
  if (o.bandLo && o.bandHi) {
    ctx.fillStyle = TK.accentSoft;
    dates.forEach((d, i) => {
      const lo = o.bandLo[i];
      const hi = o.bandHi[i];
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return;
      const top = yOf(hi);
      ctx.fillRect(plot.px + cw * i, top, cw, yOf(lo) - top);
    });
  }

  dates.forEach((d, i) => {
    const v = values[i];
    if (!Number.isFinite(v) || v <= 0) return;
    const bx = plot.px + cw * i + (cw - barW) / 2;
    const top = yOf(v);
    const h = plot.py + plot.ph - top;
    // 這一根算不算「吃得不對」：
    //   單一上限（熱量）→ 只有超過才算。
    //   目標下限（蛋白）→ 只有沒吃到才算。
    //   區間（碳水）→ 兩端都算，但最後一格若是今天就只看有沒有超出上界——
    //   今天還沒吃完，早上第一餐之後當然離下界很遠，那不是做錯事。
    //   這三條跟今日頁、打食物頁、趨勢頁是同一個決定。
    let bad = false;
    if (o.bandLo && o.bandHi) {
      const lo = o.bandLo[i];
      const hi = o.bandHi[i];
      const soFar = d === o.todayDate;
      bad = Number.isFinite(lo) && Number.isFinite(hi) && (v > hi || (!soFar && v < lo));
    } else if (o.limits) {
      const l = o.limits[i];
      bad = Number.isFinite(l) && (o.limitIsFloor ? v < l && d !== o.todayDate : v > l);
    }
    ctx.fillStyle = bad ? TK.alert : (o.fill || TK.accent);
    roundRect(ctx, bx, top, barW, Math.max(3, h), Math.min(8, barW / 2));
    ctx.fill();
  });

  // 上限／目標線：一條連續的階梯虛線（含垂直的接點）。
  // 第一版是每天各畫一小段、段與段之間不相連，看起來像斷掉的裝飾線而不是一條界線。
  if (o.limits) {
    ctx.save();
    ctx.strokeStyle = TK.ink40;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    let open = false;
    dates.forEach((d, i) => {
      const l = o.limits[i];
      if (!Number.isFinite(l)) { open = false; return; }
      const ly = yOf(l);
      if (!open) { ctx.moveTo(plot.px + cw * i, ly); open = true; } else ctx.lineTo(plot.px + cw * i, ly);
      ctx.lineTo(plot.px + cw * (i + 1), ly);
    });
    ctx.stroke();
    ctx.restore();
  }

  // 熱量下限：警示色的細點線。
  if (o.floors) {
    ctx.save();
    ctx.strokeStyle = TK.alert;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([3, 6]);
    o.floors.forEach((f, i) => {
      if (!Number.isFinite(f)) return;
      ctx.beginPath();
      ctx.moveTo(plot.px + cw * i, yOf(f));
      ctx.lineTo(plot.px + cw * (i + 1), yOf(f));
      ctx.stroke();
    });
    ctx.restore();
  }

  drawAxis(ctx, plot, dates);
}

/* ── 區二 · 每日熱量與上限 ── */
function drawKcalChart(ctx, x, y, summary, todayDate) {
  const rows = (summary && summary.days) || [];
  const plot = chartFrame(ctx, x, y, INNER, '每 日 熱 量',
    rows.some((r) => r.ceiling.ceiling !== null)
      ? '虛線是當日上限（已把有氧消耗的一半加回去，所以每天不一樣）· 超出的那幾天是警示色'
        + (rows.some((r) => r.kcalFloor) ? ' · 紅點線是最低' : '') : '沒有設目標');
  drawBars(ctx, plot, {
    dates: rows.map((r) => r.date),
    values: rows.map((r) => (r.logged ? r.totals.kcal : null)),
    limits: rows.map((r) => r.ceiling.ceiling),
    floors: rows.map((r) => r.kcalFloor),
    unit: 'kcal',
    fill: TK.accent,
    todayDate,
  });
}

/* ── 區三之一 · 每日蛋白 ── */
function drawProteinChart(ctx, x, y, summary, todayDate) {
  const rows = (summary && summary.days) || [];
  const target = rows.some((r) => r.proteinTarget) ? 1 : 0;
  const plot = chartFrame(ctx, x, y, HALF, '每 日 蛋 白', target > 0 ? '虛線是目標下限' : '沒有設目標');
  drawBars(ctx, plot, {
    dates: rows.map((r) => r.date),
    values: rows.map((r) => (r.logged ? r.totals.protein : null)),
    limits: target > 0 ? rows.map((r) => r.proteinTarget) : null,
    limitIsFloor: true,
    unit: 'g',
    fill: TK.accent2,
    todayDate,
  });
}

/* ── 區三之二 · 每日碳水 ── */
function drawCarbChart(ctx, x, y, summary, todayDate) {
  const rows = (summary && summary.days) || [];
  const plot = chartFrame(ctx, x, y, HALF, '每 日 碳 水',
    rows.some((r) => r.macro.carb.lo !== null) ? '色塊是正常區間' : '沒有設目標');
  drawBars(ctx, plot, {
    dates: rows.map((r) => r.date),
    values: rows.map((r) => (r.logged ? r.totals.carb : null)),
    bandLo: rows.map((r) => r.macro.carb.lo),
    bandHi: rows.map((r) => r.macro.carb.hi),
    unit: 'g',
    fill: TK.accent2,
    todayDate,
  });
}

/* ── 區四 · 體重趨勢 ──
   兩台磅秤刻意不畫在同一條線上（它們有系統性偏差，混著比會得到假的斜率）。
   這張圖只畫 periodSummary 選中的那一台，另一台在說明裡標明被排除。 */
function drawWeightChart(ctx, x, y, summary, profile) {
  const wt = summary && summary.weight;
  const plot = chartFrame(ctx, x, y, INNER, '體 重 趨 勢',
    wt ? `${machineName(profile, wt.source)} · 細線是每次量到的、粗線是 7 日移動平均` : '');

  if (!wt || wt.points.length < 2) {
    text(ctx, '這段期間沒有兩筆以上的體重紀錄，畫不出趨勢。',
      x + INNER / 2, plot.py + plot.ph / 2, {
        font: F(400, 20), color: TK.ink62, align: 'center',
      });
    return;
  }

  // 把量測補成逐日序列（沒量的那天是 null），移動平均才算得對：
  // 直接拿「量測的前 7 筆」平均會把相隔十天的兩筆當成連續兩天。
  const dates = dateRange(wt.from, wt.to);
  const byDate = new Map(wt.points.map((p) => [p.date, p.value]));
  const series = dates.map((d) => ({ date: d, value: byDate.has(d) ? byDate.get(d) : null }));
  const ma = trailingMean(series, Math.min(7, dates.length), 2);

  const vals = wt.points.map((p) => p.value);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const padV = Math.max(0.3, (hi - lo) * 0.35);
  lo -= padV;
  hi += padV;
  const span = hi - lo || 1;

  const xOf = (d) => plot.px + plot.pw * (dates.length <= 1 ? 0.5 : diffDays(wt.from, d) / (dates.length - 1));
  const yOf = (v) => plot.py + plot.ph - plot.ph * ((v - lo) / span);

  // 橫向刻度：三條淡線＋左側數字，不然看不出來一格是幾公斤。
  for (let i = 0; i <= 2; i += 1) {
    const v = lo + span * (i / 2);
    const gy = yOf(v);
    ctx.fillStyle = TK.lineFaint;
    ctx.fillRect(plot.px, gy, plot.pw, 1);
    text(ctx, `${n1(v)}`, plot.px - 10, gy + 5, {
      font: F(400, 14), color: TK.ink40, align: 'right',
    });
  }

  // 實測點連線（細）
  ctx.save();
  ctx.strokeStyle = TK.ink40;
  ctx.lineWidth = 2;
  ctx.beginPath();
  wt.points.forEach((p, i) => {
    const px = xOf(p.date);
    const py = yOf(p.value);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.restore();

  // 移動平均（粗）
  ctx.save();
  ctx.strokeStyle = TK.accentInk;
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let started = false;
  for (const p of ma) {
    if (!Number.isFinite(p.value)) continue;
    const px = xOf(p.date);
    const py = yOf(p.value);
    if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
  }
  if (started) ctx.stroke();
  ctx.restore();

  // 點
  for (const p of wt.points) {
    ctx.fillStyle = wt.source === primaryOf(profile) ? TK.seriesGym : TK.seriesHome;
    ctx.beginPath();
    ctx.arc(xOf(p.date), yOf(p.value), 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 頭尾兩個數字直接標出來，不然要自己對刻度。
  const first = wt.points[0];
  const last = wt.points[wt.points.length - 1];
  text(ctx, `${n1(first.value)} kg`, xOf(first.date), yOf(first.value) - 16, {
    font: F(700, 18), color: TK.ink, align: 'left',
  });
  text(ctx, `${n1(last.value)} kg`, xOf(last.date), yOf(last.value) - 16, {
    font: F(700, 18), color: TK.ink, align: 'right',
  });

  drawAxis(ctx, plot, dates, (i) => xOf(dates[i]));
}

/* ── 區五 · 重點分析（唯一一塊來自 AI 的內容） ── */

const AN_TITLE = 46;
const AN_LINE = 32;
const AN_ITEM_GAP = 16;
const AN_ONE_H = 118;

function analysisLines(highlights) {
  const hi = highlights || {};
  const pts = (hi.points || []).filter(Boolean);
  return { pts, oneThing: hi.oneThing || '' };
}

// 高度要先算完才能開 canvas，而行數取決於字會被折成幾行——
// 所以這裡開一張離屏 canvas 只為了量字。量完就丟。
function analysisHeight(highlights) {
  const { pts, oneThing } = analysisLines(highlights);
  if (!pts.length && !oneThing) return CARD_PAD * 2 + AN_TITLE + 60;
  const ctx = measureCtx();
  let h = CARD_PAD * 2 + AN_TITLE;
  const textW = INNER - CARD_PAD * 2 - 46;
  for (const p of pts) {
    h += wrapText(ctx, p, F(400, 21), textW).length * AN_LINE + AN_ITEM_GAP;
  }
  // AN_ONE_H 本身已經含了第一行的高度，所以這裡只加「多出來的那幾行」——
  // 寫成 lines.length 會讓這張卡的底下永遠多出一行的空白。
  if (oneThing) h += AN_ONE_H + (wrapText(ctx, oneThing, F(700, 22), textW - 30).length - 1) * AN_LINE;
  return h;
}

let MEASURE = null;
function measureCtx() {
  if (!MEASURE) {
    const c = document.createElement('canvas');
    c.width = 10;
    c.height = 10;
    MEASURE = c.getContext('2d');
  }
  return MEASURE;
}

function drawAnalysis(ctx, x, y, highlights, h) {
  card(ctx, x, y, INNER, h);
  const left = x + CARD_PAD;
  text(ctx, '重 點 分 析', left, y + 42, { font: F(700, 25), color: TK.ink });
  text(ctx, '這一段是 AI 寫的', x + INNER - CARD_PAD, y + 42, {
    font: F(400, 16), color: TK.ink62, align: 'right',
  });

  const { pts, oneThing } = analysisLines(highlights);
  let cy = y + CARD_PAD + AN_TITLE;
  const textW = INNER - CARD_PAD * 2 - 46;

  if (!pts.length && !oneThing) {
    text(ctx, '這份報告沒有附摘要——重新問一次 AI 就會有。', left, cy + 24, {
      font: F(400, 20), color: TK.ink62,
    });
    return;
  }

  pts.forEach((p, i) => {
    const lines = wrapText(ctx, p, F(400, 21), textW);
    // 序號用圓點，不用數字——AI 給的三條沒有先後，編號會讓人以為有。
    ctx.fillStyle = TK.accent;
    ctx.beginPath();
    ctx.arc(left + 9, cy + 16, 7, 0, Math.PI * 2);
    ctx.fill();
    lines.forEach((ln, k) => {
      text(ctx, ln, left + 32, cy + 23 + k * AN_LINE, { font: F(400, 21), color: TK.ink });
    });
    cy += lines.length * AN_LINE + AN_ITEM_GAP;
  });

  if (oneThing) {
    const lines = wrapText(ctx, oneThing, F(700, 22), textW - 30);
    const bh = AN_ONE_H + (lines.length - 1) * AN_LINE;
    ctx.fillStyle = TK.accentSoft;
    roundRect(ctx, left, cy + 6, INNER - CARD_PAD * 2, bh - 12, R_SOFT);
    ctx.fill();
    text(ctx, '下 週 只 改 這 一 件 事', left + 24, cy + 44, {
      font: F(700, 18), color: TK.accentInk,
    });
    lines.forEach((ln, k) => {
      text(ctx, ln, left + 24, cy + 82 + k * AN_LINE, { font: F(700, 22), color: TK.ink });
    });
  }
}

/* ── 頁尾 ── */
function drawFoot(ctx, y, data) {
  const stamp = data.generatedAt || new Date();
  const pad2 = (v) => String(v).padStart(2, '0');
  const when = `${stamp.getFullYear()}/${pad2(stamp.getMonth() + 1)}/${pad2(stamp.getDate())} ` +
    `${pad2(stamp.getHours())}:${pad2(stamp.getMinutes())}`;
  text(ctx, `數字由這台裝置自己算 · 分析文字來自 AI · 產生於 ${when}`, PAD, y + 34, {
    font: F(400, 16), color: TK.ink62,
  });
  text(ctx, 'Slim', W - PAD, y + 34, { font: F(700, 18), color: TK.ink40, align: 'right' });
}
