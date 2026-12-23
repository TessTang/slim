// Slim · 進入時的掛繩識別證。Canvas 2D ＋ Verlet。
//
// 繩子是一串只抗拉伸的粒子，頂端固定；證件用上下兩個粒子決定擺動角度。
// 翻面角度是一條彈簧，由證件的水平速度推動，畫的時候 scaleX = cos(角度)，轉過一半看到背面。
// 顏色全部讀 tokens.css 的變數，不在這裡另外指定。

import { el } from './ui.js';

export const NAME_MAX = 12;
const SEGS = 12;
const GRAVITY = 2600;      // px/s²
const DAMP = 0.986;
const DT = 1 / 120;
const BADGE_INV_MASS = 0.25;   // 證件比繩子重，繩子拉不太動它
const FLIP_DEAD = 260;     // 水平速度超過這個才開始轉
const NUDGE_EVERY = 2.6;   // 秒，沒人碰的時候輕推一下

// 識別證上的名字：自己取的 → Google 帳號的名字 → Email @ 前面那一段。
export function badgeName(profile, user) {
  const pick = [profile && profile.nickname, user && user.displayName, user && String(user.email || '').split('@')[0]]
    .map((x) => String(x || '').trim()).find(Boolean);
  return [...(pick || '訪客')].slice(0, NAME_MAX).join('');
}

// 存進設定之前整理一下。空白就是不設（回到用 Google 帳號的名字）。
export function cleanNickname(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t ? [...t].slice(0, NAME_MAX).join('') : null;
}

// 條碼：同一個名字每次長一樣。回每一條的寬度（1–3），奇數位是黑條。
export function barsOf(name, count = 34) {
  let h = 2166136261;
  for (const ch of String(name)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const out = [];
  for (let i = 0; i < count; i += 1) { h = (Math.imul(h, 1664525) + 1013904223) >>> 0; out.push(1 + (h >>> 29) % 3); }
  return out;
}

// ---- 物理。不碰 DOM，測試直接呼叫 ----
export function createSim({ width, height, still = false }) {
  const bw = Math.round(Math.min(230, Math.max(170, width * 0.56)));
  const bh = Math.round(bw * 1.42);
  const anchor = { x: width / 2, y: -14 };
  const ropeLen = Math.max(60, height * 0.5 - bh / 2 - anchor.y);
  const seg = ropeLen / SEGS;
  // 一開始整條立在固定點上方、略往左倒，放手之後掉下來甩進畫面。still＝直接掛好不動（減少動態的人）。
  const a0 = still ? 0 : -(Math.PI - 0.42);
  const dir = { x: Math.sin(a0), y: Math.cos(a0) };
  const at = (d) => ({ x: anchor.x + dir.x * d, y: anchor.y + dir.y * d });
  const mk = (p, inv) => ({ x: p.x, y: p.y, px: p.x, py: p.y, inv });
  const rope = [];
  for (let i = 0; i <= SEGS; i += 1) rope.push(mk(at(seg * i), i === 0 ? 0 : i === SEGS ? BADGE_INV_MASS : 1));
  const top = rope[SEGS];
  const bottom = mk(at(ropeLen + bh), BADGE_INV_MASS);
  if (!still) for (const p of rope.slice(1).concat(bottom)) p.px -= 1.6;   // 往右的初速。再大的話，手機上證件會盪出螢幕
  const sim = { width, height, bw, bh, anchor, ropeLen, rope, top, bottom, phi: 0, phiV: 0, grab: null, idle: 0, t: 0 };

  function pull(a, b, rest, rigid) {
    const dx = b.x - a.x; const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1e-6;
    if (!rigid && d <= rest) return;   // 繩子只抗拉伸，鬆了就不管
    const w = a.inv + b.inv;
    if (!w) return;
    const k = (d - rest) / d / w;
    a.x += dx * k * a.inv; a.y += dy * k * a.inv;
    b.x -= dx * k * b.inv; b.y -= dy * k * b.inv;
  }

  sim.center = () => ({ x: (top.x + bottom.x) / 2, y: (top.y + bottom.y) / 2 });
  sim.angle = () => Math.atan2(bottom.x - top.x, bottom.y - top.y);   // 垂直掛著是 0
  sim.showsBack = () => Math.cos(sim.phi) < 0;

  sim.step = () => {
    const before = sim.center().x;
    for (const p of rope.concat(bottom)) {
      if (!p.inv) continue;
      const vx = (p.x - p.px) * DAMP; const vy = (p.y - p.py) * DAMP;
      p.px = p.x; p.py = p.y;
      p.x += vx; p.y += vy + GRAVITY * DT * DT;
    }
    if (sim.grab) {
      // 手拉得再遠，證件也只能到繩子拉直的地方。
      const c = sim.center();
      const reach = ropeLen + bh / 2;
      const gx = sim.grab.x - anchor.x; const gy = sim.grab.y - anchor.y;
      const far = Math.max(1, Math.hypot(gx, gy) / reach);
      const dx = (anchor.x + gx / far - c.x) * 0.4; const dy = (anchor.y + gy / far - c.y) * 0.4;
      top.x += dx; top.y += dy; bottom.x += dx; bottom.y += dy;
      sim.idle = 0;
    }
    for (let n = 0; n < 10; n += 1) {
      for (let i = 0; i < SEGS; i += 1) pull(rope[i], rope[i + 1], seg, false);
      pull(top, bottom, bh, true);
    }
    // 翻面：水平甩得夠快才推得動，沒有推力就彈回正面。
    const vx = (sim.center().x - before) / DT;
    const push = Math.sign(vx) * Math.max(0, Math.abs(vx) - FLIP_DEAD) * 0.11;
    sim.phiV += (-70 * sim.phi - 7 * sim.phiV + push) * DT;
    sim.phi = Math.max(-4, Math.min(4, sim.phi + sim.phiV * DT));
    sim.t += DT;
    sim.idle += DT;
    if (!sim.grab && sim.idle > NUDGE_EVERY) {
      sim.idle = 0;
      top.px += (Math.floor(sim.t / NUDGE_EVERY) % 2 ? 1 : -1) * 0.5;   // 輕輕往旁邊推一下
    }
  };

  // 這個點有沒有按在證件上。
  sim.hit = (x, y) => {
    const a = sim.angle();
    const rx = x - top.x; const ry = y - top.y;
    const lx = rx * Math.cos(a) - ry * Math.sin(a);
    const ly = rx * Math.sin(a) + ry * Math.cos(a);
    return Math.abs(lx) <= bw / 2 + 8 && ly >= -12 && ly <= bh + 8;
  };
  return sim;
}

// ---- 畫 ----
function colors() {
  const s = getComputedStyle(document.documentElement);
  const v = (n) => s.getPropertyValue(n).trim();
  return {
    paper: v('--paper'), card: v('--card'), sunk: v('--card-sunk'), ink: v('--ink'), ink62: v('--ink-62'), ink40: v('--ink-40'),
    accent: v('--accent'), deep: v('--accent-deep'), soft: v('--accent-soft'), line: v('--line-strong'),
    font: getComputedStyle(document.body).fontFamily,
  };
}

function box(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function fitText(ctx, text, max, size, min, weight, font) {
  let px = size;
  for (; px > min; px -= 1) { ctx.font = `${weight} ${px}px ${font}`; if (ctx.measureText(text).width <= max) return text; }
  ctx.font = `${weight} ${min}px ${font}`;
  let t = [...text];
  while (t.length > 1 && ctx.measureText(`${t.join('')}…`).width > max) t = t.slice(0, -1);
  return ctx.measureText(text).width <= max ? text : `${t.join('')}…`;
}

function draw(ctx, sim, C, who) {
  const { bw: w, bh: h, rope, top } = sim;
  ctx.clearRect(0, 0, sim.width, sim.height);
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, sim.width, sim.height);

  // 繩子
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(rope[0].x, rope[0].y);
  for (let i = 1; i < rope.length; i += 1) ctx.lineTo(rope[i].x, rope[i].y);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 10; ctx.stroke();
  ctx.strokeStyle = C.deep; ctx.lineWidth = 7; ctx.stroke();

  ctx.save();
  ctx.translate(top.x, top.y);
  ctx.rotate(-sim.angle());
  const back = sim.showsBack();
  const sx = Math.max(0.03, Math.abs(Math.cos(sim.phi)));
  ctx.scale(sx, 1);

  // 金屬夾
  const clip = ctx.createLinearGradient(-16, 0, 16, 0);
  clip.addColorStop(0, C.ink40); clip.addColorStop(0.5, C.card); clip.addColorStop(1, C.ink40);
  box(ctx, -15, -12, 30, 36, 7); ctx.fillStyle = clip; ctx.fill();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.stroke();

  // 證件：先畫底下那一層厚度，再畫本體
  const y0 = 12; const r = 18;
  box(ctx, -w / 2, y0 + 6, w, h, r); ctx.fillStyle = C.ink; ctx.fill();
  box(ctx, -w / 2, y0, w, h, r); ctx.fillStyle = back ? C.ink : C.card; ctx.fill();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke();
  // 掛孔
  box(ctx, -22, y0 + 12, 44, 10, 5); ctx.fillStyle = C.paper; ctx.fill(); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.stroke();
  box(ctx, -5, -2, 10, 26, 4); ctx.fillStyle = clip; ctx.fill(); ctx.stroke();

  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (back) {
    ctx.fillStyle = C.paper;
    ctx.font = `800 ${Math.round(w * 0.3)}px ${C.font}`;
    ctx.fillText('PASS', 0, y0 + h * 0.52);
    ctx.font = `700 13px ${C.font}`;
    ctx.fillText('Slim · 雙軌紀錄', 0, y0 + h * 0.52 + w * 0.24);
    ctx.restore();
    return;
  }

  // 頭像
  const ar = Math.round(w * 0.2);
  const ay = y0 + 40 + ar;
  ctx.save();
  ctx.beginPath(); ctx.arc(0, ay, ar, 0, Math.PI * 2); ctx.closePath();
  ctx.fillStyle = C.paper; ctx.fill();
  ctx.clip();
  if (who.photo) {
    const s = Math.min(who.photo.naturalWidth, who.photo.naturalHeight);
    ctx.drawImage(who.photo, (who.photo.naturalWidth - s) / 2, (who.photo.naturalHeight - s) / 2, s, s, -ar, ay - ar, ar * 2, ar * 2);
  } else {
    ctx.fillStyle = C.ink;
    ctx.font = `800 ${Math.round(ar * 1.05)}px ${C.font}`;
    ctx.fillText([...who.name][0].toUpperCase(), 0, ay + 2);
  }
  ctx.restore();
  ctx.beginPath(); ctx.arc(0, ay, ar, 0, Math.PI * 2); ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke();

  // 名字
  ctx.fillStyle = C.ink;
  const nameY = ay + ar + 30;
  ctx.fillText(fitText(ctx, who.name, w - 32, 27, 15, 800, C.font), 0, nameY);
  // VISITOR PASS
  ctx.font = `700 12px ${C.font}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '3px';
  box(ctx, -w * 0.33, nameY + 20, w * 0.66, 24, 12); ctx.fillStyle = C.soft; ctx.fill();
  ctx.fillStyle = C.ink;
  ctx.fillText('VISITOR PASS', 0, nameY + 33);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  // 條碼
  const bars = who.bars; const total = bars.reduce((a, b) => a + b, 0);
  const unit = (w * 0.7) / total; const by = y0 + h - 48;
  let x = -w * 0.35;
  ctx.fillStyle = C.ink;
  bars.forEach((n, i) => { if (i % 2 === 0) ctx.fillRect(x, by, Math.max(1, n * unit - 0.5), 30); x += n * unit; });
  ctx.restore();
}

function loadPhoto(url) {
  return new Promise((done) => {
    if (!url) { done(null); return; }
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => done(img.naturalWidth ? img : null);
    img.onerror = () => done(null);
    img.src = url;
  });
}

// 顯示識別證。ms 到了自己收起來並 resolve；hold＝一直留著，按「關閉」才走（設定頁的預覽）。
// 手還抓著的時候不收，放開之後再等一下。
export function openBadge({ name, photoUrl, ms = 3000, hold = false }) {
  const old = document.getElementById('slim-badge');
  if (old) old.remove();
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = el('canvas', { 'aria-hidden': 'true' });
  const root = el('div', { id: 'slim-badge', class: 'badge-root', dataset: { testid: 'badge' } },
    canvas, el('p', { class: 'badge-hi', role: 'status' }, `${name}，歡迎`));
  const ctx = canvas.getContext('2d');
  const who = { name, photo: null, bars: barsOf(name) };
  let C = null;
  let sim = null;
  let raf = 0;
  let last = 0;
  let acc = 0;
  let timer = null;
  let done = false;
  let finish;
  const closed = new Promise((r) => { finish = r; });

  function size() {
    const w = root.clientWidth || window.innerWidth; const h = root.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sim = createSim({ width: w, height: h, still: still || !!sim });   // 轉向或改視窗大小：直接掛好，不再甩一次
    C = colors();
    draw(ctx, sim, C, who);
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    acc += Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    for (; acc >= DT; acc -= DT) sim.step();
    draw(ctx, sim, C, who);
  }

  function close() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', size);
    window.removeEventListener('keydown', onKey, true);
    root.classList.add('is-out');
    setTimeout(() => { root.remove(); finish(); }, 260);
  }
  function onKey(ev) {
    if (ev.key !== 'Escape' && ev.key !== 'Enter') return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    close();
  }
  const later = (wait) => { clearTimeout(timer); if (!hold) timer = setTimeout(() => (sim.grab ? later(400) : close()), wait); };

  const point = (ev) => { const r = canvas.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
  canvas.addEventListener('pointerdown', (ev) => {
    const p = point(ev);
    if (still || !sim.hit(p.x, p.y)) return;
    ev.preventDefault();
    const c = sim.center();
    sim.grab = { x: c.x, y: c.y, ox: c.x - p.x, oy: c.y - p.y };
    try { canvas.setPointerCapture(ev.pointerId); } catch (err) { /* 沒有也能拖 */ }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!sim.grab) return;
    const p = point(ev);
    sim.grab.x = p.x + sim.grab.ox; sim.grab.y = p.y + sim.grab.oy;
  });
  const drop = () => { if (sim.grab) { sim.grab = null; later(900); } };
  canvas.addEventListener('pointerup', drop);
  canvas.addEventListener('pointercancel', drop);

  if (hold) root.appendChild(el('button', { type: 'button', class: 'btn badge-close', dataset: { testid: 'badge-close' }, onclick: close }, '關閉'));
  document.body.appendChild(root);
  size();
  window.addEventListener('resize', size);
  window.addEventListener('keydown', onKey, true);
  if (!still) raf = requestAnimationFrame(frame);
  later(ms);
  loadPhoto(photoUrl).then((img) => { who.photo = img; if (!done && still) draw(ctx, sim, C, who); });
  return { closed, close };
}
