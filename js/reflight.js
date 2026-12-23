// Slim · 參考表燈箱。內容由 js/refsheets.js 給，這裡只管畫、開、關。
//
// 只讓人看，不改任何欄位。右上角 X、點外面的黑色區域、按 Esc 三種都能關，關掉後焦點回到「參考」鈕。

import { el } from './ui.js';
import { refSheet } from './refsheets.js';

function table(g) {
  const grid = g.kind === 'grid';
  const isNumCol = (i) => (grid ? i > 0 : i === 1);
  const gridRow = (r) => el('tr', null, r.cells.map((c, i) => {
    const me = i > 0 && r.me === i;
    return el('td', { class: `${i ? 'num mono' : ''}${me ? ' is-me' : ''}`, 'aria-current': me ? 'true' : null }, c);
  }));
  const plainRow = (r) => el('tr', { class: r.me ? 'is-me' : null },
    el('td', null, r.cells[0], r.me ? el('span', { class: 'me-tag' }, '你') : null),
    el('td', { class: 'num mono' }, r.cells[1]),
    el('td', { class: 'src' }, r.cells[2]));
  return el('div', { class: 'ref-scroll', tabindex: grid ? '0' : null },
    el('table', { class: `data ref${grid ? ' is-grid' : ''}` },
      el('thead', null, el('tr', null, g.head.map((h, i) => el('th', { class: isNumCol(i) ? 'num' : null }, h)))),
      el('tbody', null, g.rows.map(grid ? gridRow : plainRow))));
}

// 共用的對話框。右上角 X、點外面、按 Esc 都能關；canClose 回 false 時（例如正在刪除）先不給關。
export function openBox({ title, sub, body, opener = document.activeElement, id, onClose, canClose = () => true }) {
  const box = el('div', {
    class: 'ref-box', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ref-title', tabindex: '-1',
  },
    el('div', { class: 'ref-head' },
      el('div', null, el('strong', { id: 'ref-title' }, title), sub ? el('span', null, sub) : null),
      el('button', {
        type: 'button', class: 'ref-x', 'aria-label': '關閉', dataset: { testid: 'ref-close' }, onclick: () => close(),
      }, '✕')),
    el('div', { class: 'ref-body' }, body));
  const root = el('div', { class: 'ref-root', id: id || 'slim-box' },
    el('div', { class: 'ref-scrim', dataset: { testid: 'ref-scrim' }, onclick: () => close() }), box);

  // 掛在 window 的捕獲階段：燈箱開在設定面板上面時，Esc 只關燈箱，不連面板一起關。
  function onKey(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      close();
      return;
    }
    if (ev.key !== 'Tab') return;
    ev.preventDefault();
    const stops = [...box.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]')];
    const at = stops.indexOf(document.activeElement);
    const step = ev.shiftKey ? -1 : 1;
    if (stops.length) stops[at < 0 ? 0 : (at + step + stops.length) % stops.length].focus();
  }
  const wasLocked = document.body.style.overflow;
  function close() {
    if (!root.isConnected || !canClose()) return;
    window.removeEventListener('keydown', onKey, true);
    document.body.style.overflow = wasLocked;
    root.remove();
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    if (onClose) onClose();
  }
  window.addEventListener('keydown', onKey, true);
  document.body.style.overflow = 'hidden';
  document.body.appendChild(root);
  box.focus();
  return { close, root };
}

export function openRef(name, ctx, opener) {
  const sheet = refSheet(name, ctx);
  if (!sheet) return null;
  return openBox({
    title: sheet.title, sub: sheet.sub, opener, id: 'slim-ref',
    body: [
      sheet.groups.map((g) => [
        el('div', { class: 'ref-group' }, g.title, g.tag ? el('small', null, g.tag) : null), table(g)]),
      sheet.mine ? el('div', { class: 'ref-mine', dataset: { testid: 'ref-mine' } },
        sheet.mine.map((s) => (s && s.b ? el('b', { class: 'nw' }, s.b) : s))) : null,
      el('p', { class: 'ref-note' }, sheet.note)],
  });
}

// 欄位旁的「參考」鈕。getCtx 每次按下才問，拿到的是當下填的數字。
export function refButton(name, getCtx, label) {
  return el('button', {
    type: 'button', class: 'ref-btn', 'aria-label': `${label || ''}參考表`, dataset: { testid: `ref-${name}` },
    onclick: (ev) => { ev.preventDefault(); openRef(name, getCtx(), ev.currentTarget); },
  }, '參考');
}
