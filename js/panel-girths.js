// Slim · 設定裡的「圍度」：勾選要量的部位，也可以自己加（設計 4.11）。

import { el, clear, toast } from './ui.js';
import { newId } from './schema.js';
import { PARTS, MAX_CUSTOM, chosenOf, customOf, togglePart, addCustom, removeCustom } from './girths.js';

// env 同 panel-goals.js。
export function mountGirths(env) {
  const { store, sec } = env;
  const host = el('div', { dataset: { testid: 'girths-host' } });
  let name = '';
  let busy = false;

  async function save(patch) {
    if (busy) return;
    busy = true;
    const at = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.testid : null;
    try {
      env.onSaved(await store.strict.setProfile(patch));
      name = '';
    } catch (err) {
      toast(`沒有存起來。${(err && err.message) || err}`, 'alert');
    }
    busy = false;
    render();
    const again = at && host.querySelector(`[data-testid="${at}"]`);
    if (again) again.focus({ preventScroll: true });
  }

  function add() {
    const r = addCustom(env.getProfile(), name, newId('g'));
    if (r.error) toast(r.error, 'alert'); else save(r.patch);
  }

  function render() {
    clear(host);
    if (env.unread()) return;
    const p = env.getProfile();
    const on = new Set(chosenOf(p).map((x) => x.key));
    const chip = (x) => el('button', {
      type: 'button', 'aria-pressed': String(on.has(x.key)), dataset: { testid: `girth-${x.key}` }, onclick: () => save(togglePart(p, x.key)),
    }, x.label);
    const mine = customOf(p);
    host.appendChild(sec('圍度', '勾選要量的部位。身體頁、記量測和趨勢圖只會出現勾選的。',
      el('span', { class: 'multi wide' }, ...PARTS.map(chip)),
      ...mine.map((x) => el('div', { class: 'mach' },
        el('span', { class: 'multi' }, chip({ key: x.id, label: x.name })),
        el('button', { type: 'button', class: 'link-btn', 'aria-label': `移除 ${x.name}`, dataset: { testid: `girth-del-${x.id}` }, onclick: () => save(removeCustom(p, x.id)) }, '移除'))),
      mine.length < MAX_CUSTOM ? el('div', { class: 'panel-field' },
        el('span', { class: 'panel-input' }, el('input', {
          type: 'text', class: 'sunk-input is-text', maxlength: '10', placeholder: '自己加一個部位', 'aria-label': '自訂部位名稱', value: name,
          dataset: { testid: 'girth-name' }, oninput: (e) => { name = e.target.value; },
          onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } },
        })),
        el('button', { type: 'button', class: 'link-btn', dataset: { testid: 'girth-add' }, onclick: add }, '加入')) : null,
      el('p', { class: 'panel-note is-mute' }, `可以自己加最多 ${MAX_CUSTOM} 個。取消勾選或移除，量過的數字都還在。`)));
  }

  render();
  return { host, render };
}
