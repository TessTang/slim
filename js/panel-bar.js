// Slim · 設定頁最下面那一條：有沒有存成功、有沒有還沒存的修改。
//
// 點一下就存的（顯示項目、圍度）只會短暫出現「已儲存」。
// 要打字的（目標、機器）改了就一直在，按「儲存」才寫進去；沒存就換頁或關閉會先問。

import { el, clear } from './ui.js';
import { openBox } from './reflight.js';

const SHOW_MS = 3000;

export function mountBar() {
  const host = el('div', { class: 'panel-bar', dataset: { testid: 'panel-bar' } });
  const forms = new Map();   // owner -> { changed(), save(), cancel(), idle?, ids }
  let note = null;           // { ok, text }
  let timer = null;
  let busy = false;
  let shown = '';

  // 換頁前一定先存或放棄，所以同一時間最多只有一份是開著的。
  const active = () => [...forms.values()].find((f) => f.changed() || f.idle) || null;

  function render() {
    const form = active();
    const changed = !!form && form.changed();
    // 每打一個字都會叫一次。畫面沒變就不動它，免得按鈕在手指下被換掉。
    const now = JSON.stringify([form && form.ids, changed, note, busy, form && form.idle]);
    if (now === shown) return;
    shown = now;
    clear(host);
    host.hidden = !form && !note;
    if (note) {
      host.appendChild(el('div', { class: `bar-note${note.ok ? '' : ' is-bad'}`, role: note.ok ? 'status' : 'alert', dataset: { testid: 'bar-note' } },
        note.ok ? el('i', { 'aria-hidden': 'true' }, '✓') : null, el('span', null, note.text)));
    }
    if (!form) return;
    const btn = (text, cls, testid, onclick) => el('button', { type: 'button', class: cls, disabled: busy, dataset: { testid }, onclick }, text);
    host.appendChild(el('div', { class: 'bar-form' },
      el('b', null, changed ? '有修改還沒儲存' : form.idle),
      btn('取消', 'btn', form.ids[0], drop),
      btn(busy ? '儲存中' : '儲存', 'btn-solid', form.ids[1], runSave)));
  }

  function drop() {
    const form = active();
    clearNote();
    if (form) form.cancel();
    render();
  }

  async function runSave() {
    const form = active();
    if (busy || !form) return false;
    busy = true;
    clearNote();
    let ok = false;
    try { ok = (await form.save()) === true; } finally { busy = false; render(); }
    return ok;
  }

  function put(next, ms) {
    clearTimeout(timer);
    note = next;
    render();
    if (ms) timer = setTimeout(clearNote, ms);
  }
  function clearNote() { clearTimeout(timer); note = null; render(); }

  // 有還沒存的修改就先問；沒有就直接走。
  function leave(go) {
    if (busy) return;
    const form = active();
    if (!form || !form.changed()) { if (form) form.cancel(); go(); return; }
    const box = openBox({
      title: '有修改還沒儲存', id: 'slim-unsaved',
      body: el('div', null,
        el('p', { class: 'box-p' }, '要先儲存再離開這一頁嗎？'),
        el('div', { class: 'panel-btns' },
          el('button', { type: 'button', class: 'btn-solid', dataset: { testid: 'leave-save' }, onclick: async () => { box.close(); if (await runSave()) go(); } }, '儲存'),
          el('button', { type: 'button', class: 'btn', dataset: { testid: 'leave-drop' }, onclick: () => { box.close(); drop(); go(); } }, '不儲存'),
          el('button', { type: 'button', class: 'btn', dataset: { testid: 'leave-stay' }, onclick: () => box.close() }, '繼續編輯'))),
    });
  }

  render();
  return {
    host,
    leave,
    clearNote,
    refresh: render,
    saved: (text = '已儲存') => put({ ok: true, text }, SHOW_MS),
    // lead 給空字串：不是寫入失敗，是填的內容要改。
    fail: (err, lead = '沒有存到。') => put({ ok: false, text: `${lead}${(err && err.message) || err}` }),
    edit(owner, form) {
      if (form) forms.set(owner, form); else forms.delete(owner);
      render();
    },
    stop: () => clearTimeout(timer),
  };
}
