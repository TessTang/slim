// Slim · 共用 DOM 工具。契約 §4 與 §6。
// 設計權威是 design-demos/dir-1.html「雙軌量柱」：方角、骨白／陶褐、表格是主角。

import { weekdayLabel, parseDate } from './nutrition.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  applyProps(node, props);
  append(node, children);
  return node;
}

export function svgEl(tag, props, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.setAttribute('class', v);
      else if (k === 'text') node.textContent = String(v);
      else if (k === 'onclick') node.addEventListener('click', v);
      else node.setAttribute(k, String(v));
    }
  }
  append(node, children);
  return node;
}

function applyProps(node, props) {
  if (!props) return;
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style') {
      if (typeof value === 'string') node.setAttribute('style', value);
      else Object.assign(node.style, value);
    } else if (key === 'dataset') {
      Object.assign(node.dataset, value);
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'value' || key === 'checked' || key === 'disabled') {
      node[key] = value;
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
}

function append(node, children) {
  for (const child of children.flat(4)) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(node) {
  while (node && node.firstChild) node.removeChild(node.firstChild);
  return node;
}

const nf = (d) => new Intl.NumberFormat('zh-Hant-TW', {
  minimumFractionDigits: d, maximumFractionDigits: d,
});

export const fmt = {
  num(n, d = 0) {
    if (!Number.isFinite(n)) return '—';
    return nf(d).format(n);
  },
  kcal(n) {
    return Number.isFinite(n) ? `${Math.round(n)}` : '—';
  },
  g(n) {
    return Number.isFinite(n) ? nf(1).format(n) : '—';
  },
  kg(n) {
    return Number.isFinite(n) ? nf(1).format(n) : '—';
  },
  pct(n) {
    return Number.isFinite(n) ? `${nf(1).format(n)} %` : '—';
  },
  date(dateStr) {
    if (!dateStr) return '—';
    const [y, m, d] = String(dateStr).split('-');
    return `${y} / ${m} / ${d} · ${weekdayLabel(dateStr)}`;
  },
  dateShort(dateStr) {
    if (!dateStr) return '—';
    const [, m, d] = String(dateStr).split('-');
    return `${m}-${d}`;
  },
};

// ---- 量柱。ceiling 是天花板（壓住）、floor 是地板（填滿），同一份實作 ----

const NICE = [1, 2, 2.5, 3, 4, 5, 10];

function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  const frac = raw / base;
  const pick = NICE.find((n) => frac <= n + 1e-9) ?? 10;
  return pick * base;
}

export function gaugeAxis(value, target) {
  const want = Math.max(target * 1.2, (Number.isFinite(value) ? value : 0) * 1.05, 1);
  const step = niceStep(want / 4);
  const axisMax = Math.ceil(want / step) * step;
  const majors = [];
  for (let v = 0; v <= axisMax + 1e-9; v += step) majors.push(Math.round(v * 100) / 100);
  return { axisMax, step, minorStep: step / 4, majors };
}

function textWidth(text, size) {
  let units = 0;
  for (const ch of String(text)) units += ch.charCodeAt(0) > 0x2e80 ? 1 : 0.56;
  return units * size;
}

// 界線文字會壓在紅斜線禁區或虛線上，底下墊一塊底色才讀得到。
function labelWithPlate({ x, y, anchor, text, size, cls }) {
  const w = textWidth(text, size) + 8;
  const plateX = anchor === 'end' ? x - w + 4 : x - 4;
  return [
    svgEl('rect', { x: plateX, y: y - size + 1, width: w, height: size + 6, class: 'g-plate' }),
    svgEl('text', { x, y, 'text-anchor': anchor, class: cls, text }),
  ];
}

// floorMin：「最低要吃多少」的那條線（只有上限型用得到，null＝不畫）。
// baseLine：有氧加上去之前的基礎上限。給了而且小於 target，就把中間那段單獨畫成一條帶子，
//           讓「這塊空間是有氧換來的、不吃也可以」看得出來。
export function gauge({
  kind, value, target, unit = '', label = '', height = 164, compact = false,
  floorMin = null, baseLine = null,
}) {
  const isCeiling = kind === 'ceiling';
  const val = Number.isFinite(value) ? value : 0;
  const mark = Number.isFinite(target) ? target : 0;
  const h = Math.max(80, height);
  const W = 168;
  const top = 26;
  const bottom = top + h;
  const { axisMax, minorStep, majors } = gaugeAxis(val, mark);
  const yOf = (v) => bottom - (Math.max(0, Math.min(v, axisMax)) / axisMax) * h;

  const colX = isCeiling ? 62 : 38;
  const colW = 68;
  const colR = colX + colW;
  const markY = yOf(mark);
  const valY = yOf(val);
  const over = isCeiling && val > mark;
  const short = !isCeiling && val < mark;
  const uid = `${kind}-${Math.round(h)}-${Math.round(mark)}`;

  const tickIn = isCeiling ? colX - 2 : colR + 2;
  const tickMid = isCeiling ? colX - 8 : colR + 8;
  const tickOut = isCeiling ? colX - 14 : colR + 14;
  const lblX = isCeiling ? colX - 20 : colR + 20;
  const lblAnchor = isCeiling ? 'end' : 'start';

  const gapText = isCeiling
    ? `超出 ${Math.round(val - mark)}`
    : `缺 ${Math.round((mark - val) * 10) / 10} ${unit}`.trim();

  const kids = [];

  kids.push(svgEl('defs', null,
    svgEl('pattern', {
      id: `slim-forbid-${uid}`, width: 8, height: 8, patternUnits: 'userSpaceOnUse',
      patternTransform: 'rotate(45)',
    }, svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 8, class: 'g-forbid-line' })),
    svgEl('pattern', {
      id: `slim-short-${uid}`, width: 8, height: 7, patternUnits: 'userSpaceOnUse',
    }, svgEl('line', { x1: 0, y1: 3.5, x2: 8, y2: 3.5, class: 'g-short-line' })),
  ));

  kids.push(svgEl('rect', { x: colX, y: top, width: colW, height: h, class: 'g-slot' }));
  kids.push(svgEl('rect', { x: colX, y: top, width: colW, height: h, class: 'g-slot-edge' }));

  if (isCeiling && markY > top) {
    kids.push(svgEl('rect', {
      x: colX, y: top, width: colW, height: markY - top,
      fill: `url(#slim-forbid-${uid})`,
    }));
  }

  const cardioKcal = isCeiling && Number.isFinite(baseLine) && baseLine > 0 && mark > baseLine
    ? mark - baseLine
    : 0;
  if (cardioKcal > 0) {
    const baseY = yOf(baseLine);
    kids.push(svgEl('rect', {
      x: colX, y: markY, width: colW, height: baseY - markY, class: 'g-band-cardio',
    }));
    kids.push(svgEl('line', {
      x1: colX, y1: baseY, x2: colR, y2: baseY, class: 'g-band-edge',
    }));
    // 帶子太薄就放不下字（13px 的字要 15px 的高度），那時只留帶子與虛線。
    if (baseY - markY >= 15) {
      kids.push(svgEl('text', {
        x: colX + colW / 2, y: (markY + baseY) / 2 + 4, 'text-anchor': 'middle',
        class: 'g-band-text', text: `有氧 +${Math.round(cardioKcal)}`,
      }));
    }
  }

  for (let v = 0; v <= axisMax + 1e-9; v += minorStep) {
    kids.push(svgEl('line', { x1: tickIn, y1: yOf(v), x2: tickMid, y2: yOf(v), class: 'g-minor' }));
  }
  for (const v of majors) {
    kids.push(svgEl('line', { x1: tickIn, y1: yOf(v), x2: tickOut, y2: yOf(v), class: 'g-major' }));
    kids.push(svgEl('text', {
      x: lblX, y: yOf(v) + 4, 'text-anchor': lblAnchor, class: 'g-tick mono', text: v,
    }));
  }

  const fillTop = over ? markY : valY;
  kids.push(svgEl('rect', {
    x: colX, y: fillTop, width: colW, height: Math.max(0, bottom - fillTop),
    class: isCeiling ? 'g-fill-ceiling' : 'g-fill-floor',
  }));
  if (over) {
    kids.push(svgEl('rect', {
      x: colX, y: valY, width: colW, height: markY - valY, class: 'g-fill-over',
    }));
  }
  if (short) {
    kids.push(svgEl('rect', {
      x: colX, y: markY, width: colW, height: valY - markY, fill: `url(#slim-short-${uid})`,
    }));
    kids.push(svgEl('rect', {
      x: colX, y: markY, width: colW, height: valY - markY, class: 'g-short-box',
    }));
  }

  const hasFloorMin = isCeiling && Number.isFinite(floorMin) && floorMin > 0 && floorMin < axisMax;
  if (hasFloorMin) {
    const fy = yOf(floorMin);
    const under = val < floorMin;
    kids.push(svgEl('line', {
      x1: colX - 10, y1: fy, x2: colR + 10, y2: fy,
      class: `g-min-line${under ? ' is-under' : ''}`,
    }));
    kids.push(...labelWithPlate({
      x: colX + 2, y: fy + 15, anchor: 'start',
      text: `最低 ${Math.round(floorMin)}`,
      size: compact ? 11 : 13,
      cls: `g-mark${under ? ' is-alert' : ''}${compact ? ' is-compact' : ''}`,
    }));
  }

  const midX = colX + colW / 2;
  if (isCeiling) {
    kids.push(svgEl('rect', {
      x: colX - 16, y: markY - 3.5, width: colW + 32, height: 3.5,
      class: over ? 'g-line-alert' : 'g-line-bone',
    }));
    // 有氧帶就在上限線下面，箭頭畫下去會正好壓在帶子上那行字 ⇒ 有帶子就不畫箭頭，
    // 方向由帶子與虛線交代。
    if (!over && cardioKcal === 0) {
      kids.push(svgEl('path', {
        d: `M${midX - 7} ${markY + 7} L${midX + 7} ${markY + 7} L${midX} ${markY + 18} Z`,
        class: 'g-arrow-bone',
      }));
    }
  } else {
    kids.push(svgEl('line', {
      x1: colX - 16, y1: markY, x2: colR + 16, y2: markY,
      class: `g-floor-line${short ? '' : ' is-met'}`,
    }));
    kids.push(svgEl('path', {
      d: `M${midX - 7} ${markY + 19} L${midX + 7} ${markY + 19} L${midX} ${markY + 8} Z`,
      class: `g-arrow-bone${short ? '' : ' is-met'}`,
    }));
  }

  // 超過上限時標籤移到線下方，否則會蓋住線上那截紅色超出量。
  const markSize = compact ? 11 : 13;
  kids.push(...labelWithPlate({
    x: isCeiling ? colX + 2 : colR - 2,
    y: over ? markY + 22 : markY - 11,
    anchor: isCeiling ? 'start' : 'end',
    text: isCeiling
      ? (over && !compact ? gapText : `上限 ${Math.round(mark)}`)
      : `目標 ${Math.round(mark)}`,
    size: markSize,
    cls: `g-mark${over ? ' is-alert' : ''}${compact ? ' is-compact' : ''}`,
  }));

  if (!compact && short) {
    const gapY = Math.min(bottom - 9, Math.max(markY + 24, valY - 10));
    kids.push(...labelWithPlate({
      x: colX + 6, y: gapY, anchor: 'start', text: gapText, size: 13, cls: 'g-gap',
    }));
  }

  kids.push(svgEl('line', { x1: colX, y1: bottom, x2: colR, y2: bottom, class: 'g-base' }));
  kids.push(svgEl('text', {
    x: midX, y: bottom + 22, 'text-anchor': 'middle', class: 'g-label',
    text: label || unit,
  }));

  const title = isCeiling
    ? `${label || unit} ${Math.round(val)}，上限 ${Math.round(mark)}`
    : `${label || unit} ${Math.round(val * 10) / 10}，下限 ${Math.round(mark)}`;

  return svgEl('svg', {
    viewBox: `0 0 ${W} ${bottom + 40}`,
    class: `slim-gauge ${isCeiling ? 'is-ceiling' : 'is-floor'}`,
    role: 'img',
    'aria-label': title,
  }, kids);
}

// ---- 克數輸入。契約 §6 寫死的行為 ----

export function numberStepper({ value = 0, step = 50, min = 0, max = Infinity, unit = '', onChange }) {
  const clamp = (n) => Math.min(max, Math.max(min, n));
  const tidy = (n) => Math.round(n * 100) / 100;
  let current = tidy(clamp(Number(value) || 0));

  const input = el('input', {
    type: 'number',
    inputmode: 'decimal',
    class: 'stepper-input mono',
    value: String(current),
    step: String(step),
    'aria-label': unit ? `數量（${unit}）` : '數量',
  });

  const emit = (next, writeBack) => {
    const v = tidy(clamp(Number.isFinite(next) ? next : current));
    const changed = v !== current;
    current = v;
    if (writeBack) input.value = String(current);
    if (changed && typeof onChange === 'function') onChange(current);
  };

  const bump = (delta) => emit(current + delta, true);

  const minus = el('button', {
    type: 'button', class: 'stepper-btn', 'aria-label': `減 ${step}`,
    onclick: () => bump(-step),
  }, '−');
  const plus = el('button', {
    type: 'button', class: 'stepper-btn', 'aria-label': `加 ${step}`,
    onclick: () => bump(step),
  }, '＋');

  input.addEventListener('input', () => {
    const raw = Number(input.value);
    if (input.value === '' || !Number.isFinite(raw)) return;
    emit(raw, false);
  });
  input.addEventListener('blur', () => emit(Number(input.value), true));
  input.addEventListener('keydown', (ev) => {
    const dir = (ev.key === 'ArrowUp' || ev.key === 'ArrowRight') ? 1
      : (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft') ? -1 : 0;
    if (dir === 0) return;
    ev.preventDefault();
    bump(dir * (ev.shiftKey ? step / 5 : step));
  });

  const wrap = el('div', { class: 'stepper' }, minus,
    el('div', { class: 'stepper-field' }, input, unit ? el('span', { class: 'stepper-unit' }, unit) : null),
    plus);

  wrap.getValue = () => current;
  wrap.setValue = (v) => emit(Number(v), true);
  wrap.input = input;
  return wrap;
}

// ---- 迷你折線 ----

export function sparkline({ points = [], height = 40, width = 160 }) {
  const vals = points.map((p) => (typeof p === 'number' ? { date: '', value: p } : p));
  const nums = vals.filter((p) => Number.isFinite(p.value));
  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`, class: 'slim-spark', role: 'img',
    'aria-label': `折線，共 ${nums.length} 點`,
  });
  if (nums.length < 2) {
    svg.appendChild(svgEl('text', {
      x: 2, y: height / 2 + 4, class: 'spark-empty', text: '資料不足',
    }));
    return svg;
  }
  const lo = Math.min(...nums.map((p) => p.value));
  const hi = Math.max(...nums.map((p) => p.value));
  const span = hi - lo || 1;
  const pad = 3;
  const coords = vals.map((p, i) => {
    if (!Number.isFinite(p.value)) return null;
    const x = (i / Math.max(1, vals.length - 1)) * (width - pad * 2) + pad;
    const y = height - pad - ((p.value - lo) / span) * (height - pad * 2);
    return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
  }).filter(Boolean);
  svg.appendChild(svgEl('polyline', { points: coords.join(' '), class: 'spark-line' }));
  return svg;
}

// ---- 提示 ----

export function toast(message, kind = 'info') {
  let host = document.getElementById('slim-toasts');
  if (!host) {
    host = el('div', { id: 'slim-toasts', class: 'toast-host' });
    document.body.appendChild(host);
  }
  const node = el('div', { class: `toast is-${kind}`, role: 'status' }, message);
  host.appendChild(node);
  setTimeout(() => node.remove(), 2800);
  return node;
}

export function sectionLabel(text, extra) {
  return el('div', { class: 'section-label' }, text, extra ? el('span', { class: 'section-extra' }, extra) : null);
}

export function kv(label, value, tone) {
  return el('div', { class: 'kv' },
    el('span', { class: 'kv-k' }, label),
    el('span', { class: `kv-v mono${tone ? ` is-${tone}` : ''}` }, value));
}

export function isValidDateKey(dateStr) {
  try {
    parseDate(dateStr);
    return true;
  } catch (err) {
    return false;
  }
}
