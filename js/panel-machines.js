// Slim · 設定裡的「量測機器」（設計 4.10）。
//
// 清單存在 profile.machines。移除只是標記，不刪任何量測：舊紀錄還要叫得出那台的名字。

import { el, clear } from './ui.js';
import { newId } from './schema.js';
import { MAX_MACHINES, machinesOf, primaryOf, trendOf } from './machines.js';

const TYPES = [
  { id: 'pro', label: '專業機台', sub: '有肌肉量等細項' },
  { id: 'home', label: '家用體重計', sub: '體重和體脂' },
];
const typeName = (t) => TYPES.find((x) => x.id === t).label;

// 存下去的清單：畫面上這幾台，加上以前移除、只為了留名字的。
const stored = (profile, list) => list.concat(((profile && profile.machines) || []).filter((m) => m && m.id && m.removed && !list.some((x) => x.id === m.id)));

// 新增或修改一台。純函式，回 { error } 或 { patch }。
export function upsertMachine(profile, draft) {
  const list = machinesOf(profile);
  const name = String(draft.name || '').trim();
  if (!name) return { error: '請填機器名稱。' };
  if (list.some((m) => m.id !== draft.id && m.name === name)) return { error: `已經有一台叫「${name}」，請換一個名稱。` };
  if (!TYPES.some((t) => t.id === draft.type)) return { error: '請選類型。' };
  const one = { id: draft.id || newId('m'), name: name.slice(0, 20), brand: String(draft.brand || '').trim().slice(0, 20), type: draft.type };
  if (draft.id) {
    if (!list.some((m) => m.id === draft.id)) return { error: '這台機器已經不在清單裡。' };
    return { patch: { machines: stored(profile, list.map((m) => (m.id === draft.id ? one : m))), ...keepRoles(profile) } };
  }
  if (list.length >= MAX_MACHINES) return { error: `最多 ${MAX_MACHINES} 台。` };
  return { patch: { machines: stored(profile, list.concat(one)), ...keepRoles(profile) } };
}

// 主要與看趨勢沒選過時是照類型猜的。清單一變就把現在的結果存死，免得改個類型目標就換了基準。
const keepRoles = (profile) => ({ primaryMachine: primaryOf(profile), trendMachine: trendOf(profile) });

export function removeMachine(profile, id) {
  const list = machinesOf(profile);
  if (list.length < 2) return { error: '至少要留一台。' };
  const left = list.filter((m) => m.id !== id);
  const next = { ...profile, machines: left };
  const gone = { ...list.find((m) => m.id === id), removed: true };
  return { patch: { machines: stored(profile, left.concat(gone)), primaryMachine: primaryOf(next), trendMachine: trendOf(next) } };
}

// env 同 panel-goals.js，多一個 onMachines()：主要機器換了，目標那一段要重讀身體數字。
export function mountMachines(env) {
  const { store, sec } = env;
  const host = el('div', { dataset: { testid: 'machines-host' } });
  let draft = null;        // 正在新增或編輯的那一台
  let was = '';            // 打開時的樣子，用來判斷有沒有改過
  let asking = false;      // 移除要再確認一次
  let busy = false;

  async function save(r) {
    if (r.error) { env.bar.fail(r.error, ''); return false; }
    if (busy) return false;
    let ok = false;
    busy = true;
    try {
      env.onSaved(await store.strict.setProfile(r.patch));
      draft = null; asking = false; ok = true;
      if (env.onMachines) env.onMachines();
    } catch (err) {
      env.bar.fail(err);
    }
    busy = false;
    render();
    if (ok) env.bar.saved();
    return ok;
  }

  const cancel = () => { draft = null; asking = false; render(); };
  const saveDraft = () => save(upsertMachine(env.getProfile(), draft));
  // 換角色時，表單上打好的名稱一起存，不要丟掉。
  function saveRole(role) {
    const r = upsertMachine(env.getProfile(), draft);
    return save(r.error ? r : { patch: { ...r.patch, [role]: draft.id } });
  }

  const open = (m) => { draft = m; was = JSON.stringify(m); asking = false; render(); const i = host.querySelector('input'); if (i) i.focus({ preventScroll: true }); };
  const btn = (text, testid, onclick, cls = 'btn') => el('button', { type: 'button', class: cls, dataset: { testid }, onclick }, text);
  const field = (key, label, hint) => el('div', { class: 'panel-field' },
    el('label', { for: `mach-${key}` }, label),
    el('span', { class: 'panel-input' }, el('input', {
      id: `mach-${key}`, class: 'sunk-input is-text', type: 'text', maxlength: '20', placeholder: hint, value: draft[key] || '',
      dataset: { testid: `mach-${key}` }, oninput: (e) => { draft[key] = e.target.value; env.bar.refresh(); },
    })));

  function form(p) {
    const id = draft.id;
    return el('div', { class: 'panel-confirm mach-form', dataset: { testid: 'mach-form' } },
      el('strong', null, id ? '編輯機器' : '新增機器'),
      field('name', '名稱', '例如：公司健身房'),
      field('brand', '廠牌', '可以不填'),
      el('div', { class: 'wiz-q' }, '類型'),
      el('div', { class: 'choices is-row' }, TYPES.map((t) => el('button', {
        type: 'button', class: 'choice', 'aria-pressed': String(draft.type === t.id), dataset: { testid: `mach-type-${t.id}` },
        onclick: () => { draft.type = t.id; render(); },
      }, el('span', null, t.label, el('small', null, t.sub))))),
      id ? el('div', { class: 'panel-btns is-two' },
        primaryOf(p) === id ? null : btn('設為主要', 'mach-primary', () => saveRole('primaryMachine')),
        trendOf(p) === id ? null : btn('設為看趨勢', 'mach-trend', () => saveRole('trendMachine'))) : null,
      id && machinesOf(p).length > 1 ? el('div', null,
        asking ? el('p', { class: 'panel-note' }, '移除後不能再用它記量測。以前的紀錄都會保留，圖上還看得到。') : null,
        el('div', { class: 'panel-btns' }, btn(asking ? '確定移除' : '移除這台', 'mach-remove', () => {
          if (!asking) { asking = true; render(); return; }
          save(removeMachine(env.getProfile(), id));
        }))) : null);
  }

  function render() {
    clear(host);
    env.bar.edit('machines', draft ? {
      idle: draft.id ? '編輯機器' : '新增機器', changed: () => !!draft && JSON.stringify(draft) !== was, save: saveDraft, cancel, ids: ['mach-cancel', 'mach-save'],
    } : null);
    if (env.unread()) return;
    const p = env.getProfile();
    const list = machinesOf(p);
    const tag = (text) => el('span', { class: 'pill' }, text);
    host.appendChild(sec('量測機器', '每台分開存、分開畫線，數字不互相比較。',
      ...list.map((m) => el('div', { class: 'mach', dataset: { mach: m.id } },
        el('div', null, el('b', null, m.name), el('small', null, [m.brand, typeName(m.type === 'home' ? 'home' : 'pro')].filter(Boolean).join('，'))),
        el('div', { class: 'mach-side' },
          primaryOf(p) === m.id ? tag('主要') : null,
          trendOf(p) === m.id ? tag('看趨勢') : null,
          el('button', { type: 'button', class: 'link-btn', 'aria-label': `編輯 ${m.name}`, dataset: { testid: `mach-edit-${m.id}` }, onclick: () => open({ ...m }) }, '編輯')))),
      draft ? form(p) : list.length < MAX_MACHINES ? el('div', { class: 'panel-btns' }, btn('新增機器', 'mach-add', () => open({ name: '', brand: '', type: 'pro' }))) : null,
      el('p', { class: 'panel-note is-mute' }, '「主要」用來看目標有沒有達成，「看趨勢」用來算實際消耗。可以是同一台。')));
  }

  render();
  return { host, render };
}
