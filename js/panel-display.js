// Slim · 設定裡的「顯示項目」（設計 4.13）。
//
// 每一項各自選「數字」與「量柱」，可以兩個都選，都不選就是隱藏。按下去立刻存。
// 今日、打食物、趨勢、今日紀錄圖讀同一份設定（tracks.js 的 displayOf）。

import { el, clear, gauge } from './ui.js';
import { TRACKS, DISPLAY_DEFAULT, TABLE_MAX, displayOf } from './tracks.js';

const LABEL = { ...Object.fromEntries(Object.entries(TRACKS).map(([k, v]) => [k, v.label])), protein: '蛋白質', water: '喝水' };

// 按一下之後的新設定。純函式。
export function toggleDisplay(profile, name, kind) {
  const { pick } = JSON.parse(JSON.stringify(displayOf(profile)));
  pick[name][kind] = !pick[name][kind];
  const cols = (profile.display && profile.display.cols) || [];
  return { ...pick, cols: cols.filter((k) => pick[k] && pick[k].bar) };
}

// 挑表格欄位。最多三欄，至少留一欄。
export function toggleCol(profile, name) {
  const d = displayOf(profile);
  const on = d.cols.includes(name);
  if (on && d.cols.length === 1) return { error: '至少要留一欄。' };
  if (!on && d.cols.length >= TABLE_MAX) return { error: `最多 ${TABLE_MAX} 欄。要換的話，先取消一項再選。` };
  return { display: { ...d.pick, cols: on ? d.cols.filter((k) => k !== name) : d.cols.concat(name) } };
}

// env 同 panel-goals.js。
export function mountDisplay(env) {
  const { store, sec } = env;
  const host = el('div', { dataset: { testid: 'display-host' } });
  let busy = false;

  const save = (display) => write({ display });
  async function write(patch) {
    if (busy) return;
    busy = true;
    const at = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.testid : null;
    const top = at ? document.activeElement.getBoundingClientRect().top : 0;
    const more = () => displayOf(env.getProfile()).bar.length > TABLE_MAX;
    const had = more();
    try {
      env.onSaved(await store.strict.setProfile(patch));
      env.bar.saved(more() && !had ? `已儲存。表格最多 ${TABLE_MAX} 欄，要換的話在最上面挑` : undefined);
    } catch (err) {
      env.bar.fail(err);
    }
    busy = false;
    render();
    const again = at && host.querySelector(`[data-testid="${at}"]`);
    if (!again) return;
    again.focus({ preventScroll: true });
    // 上面多出或少掉「挑欄位」那一排時，手指下的按鈕不要跳走。
    const box = host.closest('.panel-body');
    if (box) box.scrollTop += again.getBoundingClientRect().top - top;
  }

  const chip = (text, on, testid, label, onclick) => el('button', {
    type: 'button', 'aria-pressed': on ? 'true' : 'false', 'aria-label': label, dataset: { testid }, onclick,
  }, text);

  function itemRow(p, d, name) {
    const x = d.pick[name];
    const b = (kind, text) => chip(text, x[kind], `show-${name}-${kind}`, `${LABEL[name]}，${text}`, () => save(toggleDisplay(p, name, kind)));
    return el('div', { class: 'panel-field' },
      el('span', { class: 'field-label' }, LABEL[name], x.num || x.bar ? null : el('small', { class: 'off' }, '隱藏中')),
      el('span', { class: 'multi' },
        name === 'water' ? null : b('num', '數字'),
        name === 'sugar' ? null : b('bar', name === 'water' ? '進度條' : '量柱')));
  }

  function render() {
    clear(host);
    if (env.unread()) return;
    const p = env.getProfile();
    const d = displayOf(p);
    const more = d.bar.length > TABLE_MAX;
    host.appendChild(sec('顯示項目', `每一項都可以選「數字」、「量柱」，或兩個都選。選了「量柱」的項目，今日食物的表格也會有一欄，最多 ${TABLE_MAX} 欄。`,
      more ? el('p', { class: 'panel-note' }, `你選了 ${d.bar.length} 項量柱，表格要顯示哪 ${TABLE_MAX} 欄？已選 ${d.cols.length} 欄，要換的話先取消一欄。`) : null,
      more ? el('span', { class: 'multi wide' }, d.bar.map((k) => chip(LABEL[k], d.cols.includes(k), `col-${k}`, `表格欄位，${LABEL[k]}`, () => {
        const r = toggleCol(env.getProfile(), k);
        if (r.error) env.bar.fail(r.error, ''); else save(r.display);
      }))) : null,
      el('div', { class: 'eg' },
        el('div', null, el('span', { class: 'eg-t' }, '選「數字」長這樣'),
          el('div', { class: 'eg-box' },
            el('span', { class: 'eg-k' }, '蛋白'),
            el('span', { class: 'eg-n' }, el('b', { class: 'mono' }, '38'), el('span', { class: 'mono' }, ' / 99 g')),
            el('span', { class: 'eg-k' }, '還差 61 g'))),
        el('div', null, el('span', { class: 'eg-t' }, '選「量柱」長這樣'),
          el('div', { class: 'eg-box' }, gauge({ kind: 'floor', value: 38, target: 99, unit: 'g', label: '蛋白 g', height: 132, compact: true })))),
      ...Object.keys(DISPLAY_DEFAULT).map((name) => itemRow(p, d, name)),
      el('p', { class: 'panel-note is-mute' },
        '兩個都不選就是隱藏。隱藏的項目照樣會記錄，選回來就看得到。今日、打食物、趨勢和今日紀錄圖都跟著這裡。糖沒有量柱，因為標示印的是總糖，國健署限制的是添加糖。')));

    if (p.sex !== 'male') {
      host.appendChild(sec('生理期標記', '打開後，今日頁會有「今天來了」可以按，結束那天再按「今天結束」。體重趨勢圖會把那幾天標出來。',
        el('div', { class: 'panel-field' }, el('span', { class: 'field-label' }, '生理期標記'),
          el('span', { class: 'multi' }, chip(p.trackPeriod ? '開啟中' : '關閉中', !!p.trackPeriod, 'track-period', '生理期標記', () => write({ trackPeriod: !p.trackPeriod })))),
        el('p', { class: 'panel-note is-mute' }, '只存在你自己的帳號。關掉不會刪除以前的紀錄。')));
    }
  }

  render();
  return { host, render };
}
