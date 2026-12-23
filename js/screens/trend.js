import { el, clear } from '../ui.js';
import { addDays, dateRange, dayTotals, macroTargets, bandSide, movingAverage, measuredTdee } from '../nutrition.js';
import { TRACKS, displayOf, trackOf, n0 } from '../tracks.js';
import { TK, SANS } from '../tokens.js';
import { profileOn } from '../snapshot.js';
import { goalGaps } from '../goal-line.js';
import { machineName, sourcesOf } from '../machines.js';
import { chosenOf, girthOf } from '../girths.js';
import { card, sunkInput, pill } from '../skin.js';
import { viewPref, setViewPref } from '../view-prefs.js';
import { periodDates } from '../period.js';
import { todayKey } from '../nutrition.js';

const E = el;

// 兩台磅秤各一條線。只靠顏色分不夠——壓深的暖色與深藍灰亮度只差 1.8 倍，
// 色盲或灰階列印就分不出來，所以再加一個「實線 vs 虛線」的差別。
export const SERIES_STYLE = {
  gym: { color: TK.seriesGym, dash: 'none' },     // 健身房 MC-780MA：大目標，實線
  home: { color: TK.seriesHome, dash: '7 4' },    // 家裡簡易型：看變化，虛線
};
const BAR = SERIES_STYLE.gym.color;
// 第 N 台機器的線。顏色都是 tokens 裡既有的，每一條的虛線樣式也不同。
const LINES = [SERIES_STYLE.gym, SERIES_STYLE.home, { color: TK.accentDeep, dash: '2 4' }, { color: TK.ink62, dash: '10 4 2 4' }, { color: TK.accent2, dash: '14 4' }, { color: TK.alertInk, dash: '4 3' }];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);   // 機器名稱是使用者打的，提示框用 innerHTML
const ALERT = TK.alert;
// 圖表現在放在白卡片裡，不再直接貼在檸檬底上，所以「貼底色的那層」要改用卡片色，
// 否則原始點與終點標籤的白邊會在卡片上留下一圈黃色的量錶痕跡。
const SURFACE = TK.card;
const GRID = TK.lineFaint;
const AXIS_INK = TK.ink62;

function sv(tag, attrs, ...kids) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.keys(attrs || {}).forEach((k) => {
    if (attrs[k] != null) n.setAttribute(k, String(attrs[k]));
  });
  kids.forEach((k) => {
    if (k == null) return;
    n.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
  });
  return n;
}

const GEO = { w: 360, h: 216, l: 40, r: 14, t: 16, b: 30 };

function niceTicks(lo, hi, count) {
  if (!(hi > lo)) {
    const mid = lo || 0;
    return [mid - 1, mid, mid + 1];
  }
  const raw = (hi - lo) / (count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const out = [];
  let v = Math.floor(lo / step) * step;
  while (v < hi - step * 0.001) {
    out.push(Math.round(v * 1000) / 1000);
    v += step;
  }
  out.push(Math.round(v * 1000) / 1000);
  return out;
}

function barPath(x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h);
  if (h <= 0) return '';
  return 'M' + x + ' ' + (y + h) + ' L' + x + ' ' + (y + rr) +
    ' Q' + x + ' ' + y + ' ' + (x + rr) + ' ' + y +
    ' L' + (x + w - rr) + ' ' + y +
    ' Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + rr) +
    ' L' + (x + w) + ' ' + (y + h) + ' Z';
}

function tipLayer(wrap, svg, dates, readAt, allowed) {
  const tip = E('div', {
    style: {
      position: 'absolute', pointerEvents: 'none', opacity: '0', transition: 'opacity 90ms linear',
      background: TK.card, border: `1px solid ${TK.lineStrong}`, borderRadius: '10px',
      padding: '7px 9px', fontSize: '13px', lineHeight: '1.6', whiteSpace: 'nowrap', zIndex: '5',
    },
  });
  wrap.appendChild(tip);
  const g = GEO;
  const plotW = g.w - g.l - g.r;
  const guide = sv('line', { x1: 0, y1: g.t, x2: 0, y2: g.h - g.b, stroke: TK.ink40, 'stroke-width': 1, opacity: 0 });
  svg.appendChild(guide);

  function at(ev) {
    const box = svg.getBoundingClientRect();
    const sx = (ev.clientX - box.left) / box.width * g.w;
    const step = plotW / Math.max(1, dates.length);
    let i = Math.round((sx - g.l - step / 2) / step);
    i = Math.max(0, Math.min(dates.length - 1, i));
    if (allowed && allowed.length) {
      i = allowed.reduce((best, k) => (Math.abs(k - i) < Math.abs(best - i) ? k : best), allowed[0]);
    }
    const html = readAt(i);
    if (!html) {
      tip.dataset.on = '0';
      tip.style.opacity = '0';
      guide.setAttribute('opacity', '0');
      return;
    }
    const cx = g.l + step * (i + 0.5);
    guide.setAttribute('x1', cx);
    guide.setAttribute('x2', cx);
    guide.setAttribute('opacity', '1');
    tip.innerHTML = html;
    tip.dataset.on = '1';
    tip.style.opacity = '1';
    const px = (cx / g.w) * box.width;
    tip.style.left = Math.max(2, Math.min(box.width - tip.offsetWidth - 2, px - tip.offsetWidth / 2)) + 'px';
    tip.style.top = '2px';
  }
  svg.addEventListener('pointermove', at);
  svg.addEventListener('pointerdown', at);
  svg.addEventListener('pointerleave', () => {
    tip.dataset.on = '0';
    tip.style.opacity = '0';
    guide.setAttribute('opacity', '0');
  });
  return tip;
}

function axes(dates, ticks, yOf, fmtTick) {
  const g = GEO;
  const frag = sv('g', {});
  ticks.forEach((v) => {
    frag.appendChild(sv('line', { x1: g.l, y1: yOf(v), x2: g.w - g.r, y2: yOf(v), stroke: GRID, 'stroke-width': 1 }));
    frag.appendChild(sv('text', {
      x: g.l - 6, y: yOf(v) + 4, 'text-anchor': 'end', fill: AXIS_INK, 'font-size': 12,
      'font-family': SANS,
    }, fmtTick ? fmtTick(v) : String(v)));
  });
  const plotW = g.w - g.l - g.r;
  const step = plotW / Math.max(1, dates.length);
  const want = Math.min(4, dates.length);
  const picks = [];
  for (let k = 0; k < want; k += 1) picks.push(Math.round(k * (dates.length - 1) / Math.max(1, want - 1)));
  Array.from(new Set(picks)).forEach((i) => {
    frag.appendChild(sv('text', {
      x: g.l + step * (i + 0.5), y: g.h - g.b + 16, 'text-anchor': 'middle', fill: AXIS_INK, 'font-size': 12,
      'font-family': SANS,
    }, dates[i].slice(5)));
  });
  frag.appendChild(sv('line', { x1: g.l, y1: g.h - g.b, x2: g.w - g.r, y2: g.h - g.b, stroke: AXIS_INK, 'stroke-width': 1 }));
  return frag;
}

function lineChart({ dates, series, unit, decimals, goal, marked }) {
  const g = GEO;
  const plotW = g.w - g.l - g.r;
  const step = plotW / Math.max(1, dates.length);
  const xOf = (i) => g.l + step * (i + 0.5);
  const idx = {};
  dates.forEach((d, i) => { idx[d] = i; });

  const all = [];
  series.forEach((s) => s.points.forEach((p) => { if (p.value != null) all.push(p.value); }));
  if (goal != null) all.push(goal);
  const lo = Math.min.apply(null, all);
  const hi = Math.max.apply(null, all);
  const pad = (hi - lo) * 0.18 || Math.max(0.5, Math.abs(hi) * 0.02);
  const ticks = niceTicks(lo - pad, hi + pad, 5);
  const yLo = ticks[0];
  const yHi = ticks[ticks.length - 1];
  const yOf = (v) => g.h - g.b - ((v - yLo) / (yHi - yLo || 1)) * (g.h - g.b - g.t);

  const svg = sv('svg', {
    viewBox: '0 0 ' + g.w + ' ' + g.h, role: 'img',
    style: 'display:block;width:100%;height:auto;touch-action:pan-y',
  });
  // 生理期那幾天鋪一層底色，畫在最下面。
  dates.forEach((d, i) => {
    if (!marked || !marked.has(d)) return;
    const r = sv('rect', { x: g.l + step * i, y: g.t, width: step, height: g.h - g.b - g.t, fill: TK.accentSoft });
    r.dataset.period = d;
    svg.appendChild(r);
  });
  svg.appendChild(axes(dates, ticks, yOf, (v) => String(Math.round(v * 10) / 10)));

  if (goal != null) {
    const line = sv('line', {
      x1: g.l, y1: yOf(goal), x2: g.w - g.r, y2: yOf(goal), stroke: TK.ink, 'stroke-width': 1.5, 'stroke-dasharray': '2 4',
    });
    line.dataset.goalLine = String(goal);
    svg.appendChild(line);
    svg.appendChild(sv('text', {
      x: g.l + 2, y: Math.max(g.t + 10, yOf(goal) - 6), fill: TK.ink, 'font-size': 12, 'font-weight': 700,
      stroke: SURFACE, 'stroke-width': 3.5, 'paint-order': 'stroke', 'font-family': SANS,
    }, `目標 ${goal} ${unit}`));
  }

  series.forEach((s) => {
    const ma = movingAverage(s.points, 7);
    s.ma = ma;
    const seg = [];
    ma.forEach((p) => {
      if (p.value == null) return;
      seg.push(xOf(idx[p.date]) + ' ' + yOf(p.value));
    });
    s.points.forEach((p) => {
      if (p.value == null) return;
      const c = sv('circle', {
        cx: xOf(idx[p.date]), cy: yOf(p.value), r: 4.5,
        fill: s.color, opacity: 0.45, stroke: SURFACE, 'stroke-width': 2,
      });
      c.dataset.rawDot = s.key;
      svg.appendChild(c);
    });
    if (seg.length >= 2) {
      const path = sv('path', {
        d: 'M' + seg.join(' L'), fill: 'none', stroke: s.color, 'stroke-width': 2,
        'stroke-dasharray': s.dash,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      });
      path.dataset.maLine = s.key;
      svg.appendChild(path);
      const lastP = ma.filter((p) => p.value != null).slice(-1)[0];
      const lx = xOf(idx[lastP.date]);
      const ly = yOf(lastP.value);
      svg.appendChild(sv('circle', { cx: lx, cy: ly, r: 4.5, fill: s.color, stroke: SURFACE, 'stroke-width': 2 }));
      svg.appendChild(sv('text', {
        x: lx + 2, y: Math.max(g.t + 10, ly - 13), 'text-anchor': 'end',
        fill: TK.ink, 'font-size': 13, 'font-weight': 700,
        stroke: SURFACE, 'stroke-width': 3.5, 'paint-order': 'stroke',
        'font-family': SANS,
      }, lastP.value.toFixed(decimals) + (unit ? ' ' + unit : '')));
      s.hasLine = true;
    }
  });

  const wrap = E('div', { style: { position: 'relative' } });
  wrap.appendChild(svg);
  const live = {};
  series.forEach((s) => s.points.forEach((p) => { live[idx[p.date]] = 1; }));
  tipLayer(wrap, svg, dates, (i) => {
    const d = dates[i];
    const parts = [];
    series.forEach((s) => {
      const raw = s.points.find((p) => p.date === d);
      const mav = (s.ma || []).find((p) => p.date === d);
      if (!raw || raw.value == null) return;
      parts.push('<b>' + esc(s.label) + '</b> <span>' + raw.value.toFixed(decimals) + (unit ? ' ' + unit : '') + '</span>' +
        (mav && mav.value != null ? ' · 均 <span>' + mav.value.toFixed(decimals) + '</span>' : ''));
    });
    if (!parts.length) return '';
    return '<div>' + d + '</div>' + parts.join('<br>');
  }, Object.keys(live).map(Number));
  return wrap;
}

// bandLo/bandHi：逐日的正常區間下界/上界（碳水用，跟著當天有氧浮動，不是固定線）。
// 不傳這兩個參數時，整段行為與原本的單一上限線版本逐行相同——kcal／蛋白兩張既有圖
// 不會因為這次擴充而變一個像素。
function barChart({ dates, values, limits, limitLabel, unit, bandLo, bandHi, bandLabel, todayDate, floors }) {
  const g = GEO;
  const plotW = g.w - g.l - g.r;
  const step = plotW / Math.max(1, dates.length);
  const bw = Math.max(3, Math.min(24, step - 2));
  const hasBand = !!(bandLo && bandHi);
  const all = values.filter((v) => v != null)
    .concat((limits || []).filter((v) => v != null))
    .concat((floors || []).filter((v) => v != null))
    .concat(hasBand ? bandLo.filter((v) => v != null) : [])
    .concat(hasBand ? bandHi.filter((v) => v != null) : []);
  const hi = all.length ? Math.max.apply(null, all) : 1;
  const ticks = niceTicks(0, hi * 1.02, 5);
  const yHi = ticks[ticks.length - 1];
  const yOf = (v) => g.h - g.b - (v / (yHi || 1)) * (g.h - g.b - g.t);

  const svg = sv('svg', {
    viewBox: '0 0 ' + g.w + ' ' + g.h, role: 'img',
    style: 'display:block;width:100%;height:auto;touch-action:pan-y',
  });
  svg.appendChild(axes(dates, ticks, yOf, (v) => String(Math.round(v))));

  if (hasBand) {
    // 陰影帶畫在柱子之前（先鋪底再疊柱），區間逐日不同所以用「每天一段梯形」接起來，
    // 遇到沒有資料的那天（lo/hi 任一為 null）就斷開、分段各自封閉。
    let run = [];
    const flushBand = () => {
      if (!run.length) return;
      const top = [];
      const bottom = [];
      run.forEach((i) => {
        const x0 = g.l + step * i;
        const x1 = g.l + step * (i + 1);
        top.push([x0, yOf(bandHi[i])], [x1, yOf(bandHi[i])]);
        bottom.unshift([x0, yOf(bandLo[i])], [x1, yOf(bandLo[i])]);
      });
      const pts = top.concat(bottom);
      const areaD = pts.map((p, k) => (k === 0 ? 'M' : 'L') + p[0] + ' ' + p[1]).join(' ') + ' Z';
      const area = sv('path', { d: areaD, fill: TK.accentSoft, stroke: 'none' });
      area.dataset.band = '1';
      svg.appendChild(area);
      const edge = (vals) => {
        const pp = [];
        run.forEach((i) => {
          const x0 = g.l + step * i;
          const x1 = g.l + step * (i + 1);
          pp.push([x0, yOf(vals[i])], [x1, yOf(vals[i])]);
        });
        const ed = pp.map((p, k) => (k === 0 ? 'M' : 'L') + p[0] + ' ' + p[1]).join(' ');
        svg.appendChild(sv('path', { d: ed, fill: 'none', stroke: TK.accentInk, 'stroke-width': 1.3, opacity: 0.7 }));
      };
      edge(bandHi);
      edge(bandLo);
      if (bandLabel) {
        const firstI = run[0];
        const labelY = Math.max(g.t + 11, yOf(bandHi[firstI]) - 7);
        svg.appendChild(sv('text', {
          x: Math.min(g.l + step * firstI + 1, g.w - g.r - 60), y: labelY,
          fill: TK.ink, 'font-size': 12, 'font-weight': 700,
        }, bandLabel));
      }
      run = [];
    };
    dates.forEach((_, i) => {
      if (bandLo[i] != null && bandHi[i] != null) run.push(i); else flushBand();
    });
    flushBand();
  }

  let overCount = 0;
  dates.forEach((d, i) => {
    const v = values[i];
    if (v == null || v <= 0) return;
    let over;
    if (hasBand) {
      const lo = bandLo[i];
      const hiB = bandHi[i];
      // 過完的那幾天，低於下界跟超出上界一樣是「吃得不對」，兩端都轉紅。
      // 但區間的最後一格通常就是今天，而今天還沒吃完——早上第一餐之後碳水當然離
      // 下界很遠，那不是做錯事。所以今天這一根只看有沒有超出上界，和今日頁、
      // 打食物頁同一個決定（紅色只留給真的超出的情況）。
      const soFar = d === todayDate;
      over = lo != null && hiB != null && (v > hiB || (!soFar && v < lo));
    } else {
      const lim = limits[i];
      over = lim != null && v > lim;
    }
    if (over) overCount += 1;
    const x = g.l + step * (i + 0.5) - bw / 2;
    const y = yOf(v);
    const bar = sv('path', {
      d: barPath(x, y, bw, g.h - g.b - y, 4),
      fill: over ? ALERT : BAR,
    });
    bar.dataset.bar = d;
    svg.appendChild(bar);
  });

  if (!hasBand) {
    const limPts = [];
    dates.forEach((d, i) => {
      const lim = limits[i];
      if (lim == null) return;
      const x0 = g.l + step * i;
      const x1 = g.l + step * (i + 1);
      limPts.push([x0, yOf(lim), x1]);
    });
    if (limPts.length) {
      const d = limPts.map((p, k) => (k === 0 ? 'M' + p[0] + ' ' + p[1] : 'L' + p[0] + ' ' + p[1]) + ' L' + p[2] + ' ' + p[1]).join(' ');
      const line = sv('path', { d, fill: 'none', stroke: TK.ink, 'stroke-width': 2, 'stroke-linejoin': 'round' });
      line.dataset.limitLine = '1';
      svg.appendChild(line);
      const labelY = Math.max(g.t + 11, limPts[0][1] - 7);
      svg.appendChild(sv('text', {
        x: Math.min(limPts[0][0] + 1, g.w - g.r - 60), y: labelY,
        fill: TK.ink, 'font-size': 12, 'font-weight': 700,
      }, limitLabel));
    }
  }

  // 熱量下限：每天各一小段虛線，跟今日頁量柱上「最低」那條同一種畫法。
  let lowCount = 0;
  let named = false;
  (floors || []).forEach((f, i) => {
    if (f == null) return;
    if (values[i] > 0 && values[i] < f && dates[i] !== todayDate) lowCount += 1;
    const x = g.l + step * i;
    const line = sv('line', { x1: x, y1: yOf(f), x2: x + step, y2: yOf(f), stroke: TK.alertInk, 'stroke-width': 1.5, 'stroke-dasharray': '2 3' });
    line.dataset.floor = dates[i];
    svg.appendChild(line);
    if (named) return;
    named = true;
    svg.appendChild(sv('text', { x: Math.min(x + 1, g.w - g.r - 60), y: yOf(f) + 14, fill: TK.alertInk, 'font-size': 12, 'font-weight': 700, stroke: SURFACE, 'stroke-width': 3.5, 'paint-order': 'stroke' }, `最低 ${Math.round(f)}`));
  });

  const wrap = E('div', { style: { position: 'relative' } });
  wrap.dataset.lowDays = String(lowCount);
  wrap.appendChild(svg);
  tipLayer(wrap, svg, dates, (i) => {
    const v = values[i];
    if (v == null) return '';
    if (hasBand) {
      const lo = bandLo[i];
      const hiB = bandHi[i];
      const side = lo != null && hiB != null ? bandSide(v, lo, hiB) : null;
      const rangeTxt = lo != null && hiB != null ? Math.round(lo) + '~' + Math.round(hiB) + ' ' + unit : '';
      const sideTxt = side === 'over' ? '偏高' : side === 'under' ? '偏低' : '';
      return '<div>' + dates[i] + '</div><b>' + Math.round(v) + ' ' + unit + '</b>' +
        (rangeTxt ? ' / ' + rangeTxt : '') + (sideTxt ? '<br>' + sideTxt : '');
    }
    const lim = limits[i];
    const over = lim != null && v > lim;
    return '<div>' + dates[i] + '</div><b>' + Math.round(v) + ' ' + unit + '</b>' +
      (lim != null ? ' / ' + Math.round(lim) + ' ' + unit : '') +
      (over ? '<br>超出 ' + Math.round(v - lim) + ' ' + unit : '');
  }, values.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0));
  wrap.dataset.overDays = String(overCount);
  return wrap;
}

// keys 的每一項：{ swatch 色塊顏色, label, dash, dot, pair, block }。
// 欄位叫 swatch 不叫 color，是為了跟「文字顏色」分開——tests.html §13 會掃原始碼裡
// 有沒有人拿 --accent / --alert 當文字顏色，欄位叫 color 會讓那條掃描分不出來。
function legend(keys) {
  return E('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '14px', padding: '10px 0 0' } },
    ...keys.map((k) => {
      const base = { width: '18px', height: '3px', borderRadius: '2px', flex: '0 0 auto' };
      const swatchStyle = Object.assign({}, base,
        k.block ? { width: '12px', height: '12px', borderRadius: '3px' } : null,
        k.dot ? { width: '9px', height: '9px', borderRadius: '50%', opacity: '0.55', marginLeft: '-4px' } : null,
        (k.dash && k.dash !== 'none' && !k.dot && !k.block)
          ? { background: 'none', borderTop: `3px dashed ${k.swatch}` }
          : { background: k.swatch });
      const marks = [E('span', { style: swatchStyle })];
      if (k.pair) {
        marks.push(E('span', {
          style: Object.assign({}, base, {
            width: '9px', height: '9px', borderRadius: '50%', opacity: '0.55', marginLeft: '-4px', background: k.swatch,
          }),
        }));
      }
      marks.push(k.label);
      return E('div', { style: { display: 'flex', alignItems: 'center', gap: '7px', fontSize: '13px', color: TK.ink70 } }, ...marks);
    }));
}

const RANGES = [
  { id: '7', label: '7 日', days: 7 },
  { id: '14', label: '14 日', days: 14 },
  { id: '30', label: '30 日', days: 30 },
  { id: '90', label: '90 日', days: 90 },
  { id: 'custom', label: '自訂', days: 0 },
];

const METRICS = [
  { id: 'weight', label: '體重' },
  { id: 'bodyFat', label: '體脂率' },
  { id: 'girth', label: '圍度' },
];
const DAY_METRICS = Object.keys(TRACKS).map((id) => ({ id, label: `每日${TRACKS[id].label}` }));

// 選取用的膠囊（範圍、指標、圍度部位）共用同一份配色：選中＝墨底檸檬字，其餘＝淡底墨字。
function chipStyle(selected) {
  return pill({
    cursor: 'pointer', border: '0', fontFamily: SANS, fontSize: '13px', padding: '7px 14px',
    background: selected ? TK.ink : TK.onBoard, color: selected ? TK.paper : TK.ink,
  });
}

export default {
  id: 'trend',
  label: '趨勢',

  async mount(container, ctx) {
    // 從別頁帶著指標進來（ctx.params.metric）＝把偏好設成那個指標，之後一律從偏好讀。
    // 不先寫進偏好的話會有幽靈：app.params 不會被 setDate 清掉，所以切日期時指標會跳回
    // 「當初帶進來的那個」，而不是她後來手動選的那個。
    const wanted = ctx.params && ctx.params.metric;
    const shown = METRICS.concat(DAY_METRICS.filter((m) => displayOf(ctx.profile).charts.includes(m.id)));
    if (wanted && shown.some((m) => m.id === wanted)) setViewPref('trend.metric', wanted);

    const girths = chosenOf(ctx.profile);
    const state = {
      // 「自訂」刻意不記：它的起訖日屬於某一次的查看，記了範圍名稱卻記不住起訖，
      // 會變成膠囊寫著自訂、圖上卻是最近 30 天。所以上次停在自訂時回退成 30 日。
      range: viewPref('trend.range', '30', ['7', '14', '30', '90']),
      from: addDays(ctx.date, -29),
      to: ctx.date,
      metric: viewPref('trend.metric', 'weight', shown.map((m) => m.id)),
      girth: viewPref('trend.girth', girths.length ? girths[0].key : null, girths.map((g) => g.key)),
      days: [],
      metrics: [],
      allMetrics: [],
    };

    function applyRange(id) {
      state.range = id;
      if (id !== 'custom') setViewPref('trend.range', id);
      const spec = RANGES.find((r) => r.id === id);
      if (spec && spec.days) {
        state.to = ctx.date;
        state.from = addDays(ctx.date, -(spec.days - 1));
      }
    }

    async function load() {
      state.days = await ctx.store.listDays(state.from, state.to);
      state.allMetrics = await ctx.store.listMetrics('2000-01-01', ctx.date);   // 還差多少看最近一次，不看圖上的範圍
      state.metrics = await ctx.store.listMetrics(state.from, state.to);
    }

    function pointsOf(source, read) {
      return state.metrics
        .filter((m) => m.source === source && read(m) != null)
        .map((m) => ({ date: m.date, value: read(m) }));
    }

    function weightLike(read, unit, decimals, titleText, capText, goalKey) {
      const gap = goalKey ? goalGaps(ctx.profile, state.allMetrics).find((x) => x.key === goalKey) : null;
      const dates = dateRange(state.from, state.to);
      const marked = goalKey === 'weightKg' && ctx.profile.trackPeriod
        ? new Set([...periodDates(ctx.profile, state.days, todayKey(ctx.profile, new Date()))].filter((d) => d >= state.from && d <= state.to)) : new Set();
      const series = sourcesOf(ctx.profile, state.metrics).map((k, i) => ({
        key: k, label: machineName(ctx.profile, k), ...LINES[i % LINES.length], points: pointsOf(k, read),
      }));
      const used = series.filter((s) => s.points.length > 0);
      const box = E('div', { style: card() },
        E('div', { style: { fontSize: '14px', fontWeight: '700', paddingBottom: '2px' } }, titleText),
        E('div', { style: { fontSize: '13px', color: TK.ink70, lineHeight: '1.7', paddingBottom: '8px' } }, capText));

      if (!used.length) {
        box.appendChild(E('p', { style: { fontSize: '15px', lineHeight: '1.8', color: TK.ink70, padding: '20px 0' } },
          '這段區間沒有資料，沒有線可以畫。先去「身體」記一次量測。'));
        return box;
      }
      box.appendChild(lineChart({ dates, series: used, unit, decimals, goal: gap ? gap.goal : null, marked }));
      if (gap) {
        box.appendChild(E('p', { dataset: { goalGap: goalKey }, style: { fontSize: '14px', lineHeight: '1.8', color: TK.ink, padding: '8px 0 0' } },
          `目標 ${gap.goal} ${unit}，${gap.text}` + (gap.now === null ? '。' : `（${machineName(ctx.profile, gap.source)} ${gap.date.slice(5)} 量到 ${gap.now} ${unit}）。`)
          + (goalKey === 'bodyFatPct' ? '只跟主要機器的數字比。' : '')));
      }
      const keys = [];
      used.forEach((s) => {
        keys.push({
          swatch: s.color,
          dash: s.dash,
          label: s.label + (s.hasLine ? ' · 均線與原始點' : ' · 只有原始點'),
          dot: !s.hasLine,
          pair: s.hasLine,
        });
      });
      if (marked.size) keys.push({ swatch: TK.accentSoft, label: '生理期，體重可能因為水分偏高', block: true });
      box.appendChild(legend(keys));
      used.forEach((s) => {
        const n = s.points.length;
        const maStart = (s.ma || []).filter((p) => p.value != null)[0];
        if (n < 7 || !maStart) {
          box.appendChild(E('p', {
            dataset: { thin: s.key },
            style: { fontSize: '14px', lineHeight: '1.8', color: TK.accentInk, padding: '8px 0' },
          }, s.label + ' 只有 ' + n + ' 筆，不足 7 筆畫不出移動平均，圖上只有原始點。'));
        } else {
          box.appendChild(E('p', {
            dataset: { maStart: s.key },
            style: { fontSize: '13px', color: TK.ink62 },
          }, s.label + ' ' + n + ' 筆 · 移動平均自 ' + maStart.date + ' 起算'));
        }
      });
      if (series.length > 1) box.appendChild(E('p', { style: { fontSize: '13px', color: TK.ink62 } },
        '不同機器的數值有系統性偏差，各自一條線，不混成一條，也不能互相比較。'));
      return box;
    }

    function dayChart(key) {
      const dates = dateRange(state.from, state.to);
      const byDate = {};
      state.days.forEach((d) => { byDate[d.date] = d; });
      const unset = trackOf(key, ctx.profile, null, null);   // 沒有紀錄的那天，用基本目標
      const list = dates.map((d) => {
        const day = byDate[d];
        if (!day) return null;
        const totals = dayTotals(day);
        // 目標逐日不同（跟著當天的有氧浮動），所以每一天各算一次。
        return trackOf(key, profileOn(ctx.profile, day), day, totals[key]);
      });
      const values = list.map((t) => (t ? t.value : null));
      const band = unset.kind === 'band';
      const { kind, label, unit } = unset;
      const logged = values.filter((v) => v != null && v > 0).length;
      // 每一天畫當天的目標。沒有紀錄的日子沿用前一天的，最前面那段用第一個有的。
      const goals = list.map((t) => (t && t.kind === kind ? t.target : null));
      const first = goals.find((v) => v !== null);
      goals.forEach((v, i) => { if (v === null) goals[i] = i ? goals[i - 1] : (first ?? unset.target); });
      const moved = new Set(goals).size > 1;
      const goalLine = (word) => (moved ? `線是當天的${word}，中間改過，所以高度不同` : `線是${word} ${n0(goals[0])} ${unit}`);
      const pct = macroTargets(ctx.profile, null).carb;
      const capText = {
        kcal: '線是當日上限，已經把有氧消耗的一半加回去，所以每天的高度不一樣。超過上限的那幾天是警示色。',
        carb: `陰影帶是當天的正常區間（照當天的目標算，現在是當日上限的 ${n0(pct.pctLo)}%~${n0(pct.pctHi)}%），同樣跟著有氧回補浮動，所以帶子每天寬窄不一樣。落在帶子外面（偏高或偏低）的那幾天是警示色；今天還沒吃完，只有超出上界才算。`,
        fat: '陰影帶是當天的正常區間，是熱量扣掉蛋白質與碳水之後剩下的。落在帶子外面的那幾天是警示色；今天還沒吃完，只有超出上界才算。',
        protein: `${goalLine('每日目標')}。蛋白吃滿，肌肉才留得住。`,
        sodium: `${goalLine('每日上限')}。很多食物沒有填鈉，實際會更高。`,
        fiber: `${goalLine('每日目標')}。很多食物沒有填纖維，實際會更高。`,
      }[key];
      const box = E('div', { style: card() },
        E('div', { style: { fontSize: '14px', fontWeight: '700', paddingBottom: '2px' } }, `每日${label} ${unit}`),
        E('div', { style: { fontSize: '13px', color: TK.ink70, lineHeight: '1.7', paddingBottom: '8px' } },
          kind === 'plain'
            ? `每天吃了多少。${unset.why ? `${unset.why}，所以沒有畫線。` : '這是標示上的總糖，只看數字，不設上限。'}` : capText));
      if (!logged) {
        box.appendChild(E('p', { style: { fontSize: '15px', lineHeight: '1.8', color: TK.ink70, padding: '20px 0' } },
          '這段區間沒有任何飲食紀錄，畫不出柱狀圖。'));
        return box;
      }
      const chart = barChart({
        dates, values,
        limits: band ? [] : list.map((t, i) => {
          // 熱量上限只畫有紀錄的日子（它逐日不同），其他目標畫成一條完整的線。
          if (key === 'kcal') return t ? t.target : null;
          return kind === 'plain' ? null : goals[i];
        }),
        bandLo: band ? list.map((t) => (t ? t.lo : null)) : null,
        bandHi: band ? list.map((t) => (t ? t.hi : null)) : null,
        bandLabel: band ? '正常區間' : null,
        floors: key === 'kcal' ? list.map((x) => (x && x.floorMin) || null) : null,
        todayDate: ctx.date,
        limitLabel: key === 'kcal' ? '當日上限' : `${kind === 'floor' ? '目標' : '上限'}${moved ? '' : ` ${n0(goals[0])}`}`,
        unit,
      });
      box.appendChild(chart);
      const eaten = { swatch: BAR, label: `當日${label === '熱量' ? '攝取' : label}`, block: true };
      box.appendChild(legend(band
        ? [
          { swatch: TK.accentSoft, label: '每日正常區間', block: true },
          { swatch: BAR, label: '落在區間內', block: true },
          { swatch: TK.alert, label: '區間外（偏高或偏低）', block: true },
        ]
        : kind === 'plain' ? [eaten]
          : [eaten, { swatch: TK.alert, label: kind === 'floor' ? '超過目標的那天' : '超過上限的那天', block: true }]));
      const count = chart.dataset.overDays;
      box.appendChild(E('p', { style: { fontSize: '13px', color: TK.ink62 } }, `有紀錄 ${logged} 天` + ({
        ceiling: ` · 超過上限 ${count} 天${key === 'kcal' && list.some((x) => x && x.floorMin) ? ` · 低於最低 ${chart.dataset.lowDays} 天` : ''}`, band: ` · 落在區間外 ${count} 天`, floor: ` · 達標 ${count} 天`,
      }[kind] || '')));
      return box;
    }

    function tdeeBlock() {
      const res = measuredTdee(state.days, state.metrics, 14, ctx.profile);
      const tile = E('div', { style: card() },
        E('div', { style: { fontSize: '13px', color: TK.ink70, letterSpacing: '1px' } }, '實測 TDEE · 體重回歸'));
      if (!res) {
        const logged = state.days.filter((d) => dayTotals(d).kcal > 0).length;
        const weighed = state.metrics.filter((m) => m.weightKg != null).length;
        const needDays = Math.max(0, 7 - logged);
        const needWeights = Math.max(0, 2 - weighed);
        const msg = needDays > 0
          ? '資料還不夠，還需要 ' + needDays + ' 天'
          : '資料還不夠，還需要 ' + needWeights + ' 筆體重';
        tile.appendChild(E('div', {
          dataset: { tdee: 'short' },
          style: { fontSize: '16px', fontWeight: '700', lineHeight: '1.5', paddingTop: '4px', color: TK.accentInk },
        }, msg));
        tile.appendChild(E('div', { style: { fontSize: '13px', lineHeight: '1.75', color: TK.ink70, paddingTop: '4px' } },
          '回歸要這段區間內至少 7 天有攝取紀錄、至少 2 筆體重，目前是 ' + logged + ' 天與 ' + weighed +
          ' 筆。' + (ctx.profile.tdeeFormula ? '在那之前先參考公式值 ' + ctx.profile.tdeeFormula + ' kcal，' : '') + '這裡不會編一個數字給你。'));
        return tile;
      }
      tile.appendChild(E('div', {
        dataset: { tdee: 'value' },
        style: { fontSize: '40px', fontWeight: '700', lineHeight: '1.15', paddingTop: '2px', letterSpacing: '-0.5px', color: TK.ink },
      }, Math.round(res.tdee) + ' kcal'));
      tile.appendChild(E('div', { style: { fontSize: '13px', lineHeight: '1.75', color: TK.ink70, paddingTop: '4px' } },
        '兩次量測相隔 ' + res.daysUsed + ' 天 · 平均攝取 ' + Math.round(res.avgIntake) + ' kcal · 體重變化 ' +
        (res.weightDeltaKg > 0 ? '+' : '') + Math.round(res.weightDeltaKg * 100) / 100 + ' kg。' +
        (ctx.profile.tdeeFormula ? '公式估值是 ' + ctx.profile.tdeeFormula + ' kcal。' : '') + '漏記食物、單日水分變化都會讓實測值偏掉：照這次相隔的天數，單日差 1 kg 就約差 '
        + Math.round(7700 / res.daysUsed) + ' kcal。'));
      return tile;
    }

    function rangeBar() {
      return E('div', { style: card({ display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '10px' }) },
        ...RANGES.map((r) => {
          const selected = state.range === r.id;
          return E('button', {
            type: 'button', 'aria-pressed': String(selected),
            dataset: { range: r.id },
            onclick: async () => { applyRange(r.id); await load(); render(); },
            style: chipStyle(selected),
          }, r.label);
        }));
    }

    function metricBar() {
      return E('div', { style: card({ display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '10px' }) },
        ...shown.map((m) => {
          const selected = state.metric === m.id;
          return E('button', {
            type: 'button', 'aria-pressed': String(selected),
            dataset: { metric: m.id },
            onclick: () => { state.metric = m.id; setViewPref('trend.metric', m.id); render(); },
            style: chipStyle(selected),
          }, m.label);
        }));
    }

    function girthBar() {
      return E('div', { style: card({ display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '10px' }) },
        ...girths.map((gg) => {
          const selected = state.girth === gg.key;
          return E('button', {
            type: 'button', 'aria-pressed': String(selected),
            dataset: { girth: gg.key },
            onclick: () => { state.girth = gg.key; setViewPref('trend.girth', gg.key); render(); },
            style: { ...chipStyle(selected), minHeight: '44px' },
          }, gg.label);
        }));
    }

    function customBar() {
      return E('div', {
        style: card({ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', fontSize: '13px', color: TK.ink70 }),
      },
        E('label', { for: 'st-from' }, '起'),
        E('input', {
          id: 'st-from', type: 'date', value: state.from, max: state.to,
          onchange: async (e) => { state.from = e.target.value || state.from; await load(); render(); },
          style: sunkInput({ fontFamily: SANS, fontSize: '14px', padding: '6px 8px' }),
        }),
        E('label', { for: 'st-to' }, '訖'),
        E('input', {
          id: 'st-to', type: 'date', value: state.to, min: state.from,
          onchange: async (e) => { state.to = e.target.value || state.to; await load(); render(); },
          style: sunkInput({ fontFamily: SANS, fontSize: '14px', padding: '6px 8px' }),
        }));
    }

    function chartArea() {
      if (state.metric === 'weight') {
        return weightLike((m) => m.weightKg, 'kg', 1, '體重 kg',
          '體重每天會因為水分上下跳。實線是 7 日移動平均，淡點是每次量到的原始值；要看的是線不是點。', 'weightKg');
      }
      if (state.metric === 'bodyFat') {
        return weightLike((m) => m.bodyFatPct, '%', 1, '體脂率 %',
          (ctx.profile.goalBodyFatPct ? '體脂率是這個階段真正的目標。' : '體脂率每次量都會有誤差，看幾週的走勢。') + '實線是 7 日移動平均，淡點是原始值。', 'bodyFatPct');
      }
      if (state.metric === 'girth') {
        const gg = girths.find((x) => x.key === state.girth);
        if (!gg) return E('div', { style: card() }, E('p', { style: { fontSize: '15px', lineHeight: '1.8', color: TK.ink70 } }, '你沒有勾選任何圍度。到右上角的「資料與設定」選要量的部位。'));
        return E('div', {}, girthBar(), weightLike((m) => girthOf(m, state.girth), 'cm', 1, gg.label + ' cm',
          (ctx.profile.goal === 'cut' ? '體重不動但圍度在減，就是體組成在改善，那是成功。' : '圍度要跟體重、體脂一起看。') + '實線是 7 日移動平均，淡點是原始值。'));
      }
      // 到這裡只剩每日營養素的柱狀圖，state.metric 就是那一項的代號。
      return dayChart(state.metric);
    }

    function render() {
      clear(container);
      const days = dateRange(state.from, state.to).length;
      const root = E('div', { style: { background: TK.paper, color: TK.ink, fontFamily: SANS, minHeight: '100%' } });
      root.appendChild(E('div', { style: { padding: '10px 18px 12px', borderBottom: `1px solid ${TK.line}` } },
        E('div', { style: { fontSize: '19px', fontWeight: '700', letterSpacing: '0.5px' } }, '趨勢'),
        E('div', { style: { fontSize: '13px', color: TK.ink70, marginTop: '2px' } },
          state.from + ' 到 ' + state.to + ' · 共 ' + days + ' 天')));
      root.appendChild(rangeBar());
      if (state.range === 'custom') root.appendChild(customBar());
      root.appendChild(metricBar());
      root.appendChild(chartArea());
      root.appendChild(tdeeBlock());
      root.appendChild(E('div', { style: { padding: '0 18px 28px' } }));
      container.appendChild(root);
    }

    applyRange(state.range);
    await load();
    render();
  },
};
