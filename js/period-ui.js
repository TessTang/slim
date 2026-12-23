// Slim · 生理期在畫面上的兩塊：今日頁那一格，以及「看紀錄」的清單。算法在 period.js。
//
// 今天只有兩顆按鈕：「今天來了」「今天結束」。忘了按、要補以前的、記錯了，都到「看紀錄」改日期。

import { el, clear, toast } from './ui.js';
import { openBox } from './reflight.js';
import { todayKey } from './nutrition.js';
import {
  OPEN_MAX, migrated, periodsOf, flaggedRuns, putPeriod, lastDayOf, isStale, lengthOf,
  periodOn, openOne, previousOf, spanWord, dayWord,
} from './period.js';

const why = (err) => (err && err.message) || err;

// 讀最新的再改：另一台裝置可能剛記過。
async function write(ctx, change) {
  const fresh = await ctx.store.strict.getProfile();
  const today = todayKey(fresh, new Date());
  const r = change(periodsOf(fresh), today);
  if (r.error) return r;
  ctx.profile = await ctx.store.strict.setProfile({ periods: r.periods });
  if (ctx.onProfileSaved) ctx.onProfileSaved(ctx.profile);
  return r;
}

// 改版前每天打的勾，轉成一段一段存進 profile。只做一次。
export async function migratePeriods(ctx) {
  if (migrated(ctx.profile)) return;
  const days = await ctx.store.strict.listDays('0000-01-01', '9999-12-31');
  const fresh = await ctx.store.strict.getProfile();
  if (!migrated(fresh)) ctx.profile = await ctx.store.strict.setProfile({ periods: flaggedRuns(days) });
  else ctx.profile = fresh;
  if (ctx.onProfileSaved) ctx.onProfileSaved(ctx.profile);
}

const dateInput = (value, testid, label, min, max, oninput) => el('label', { class: 'period-date' }, label,
  el('input', { type: 'date', class: 'mono sunk-input', value: value || '', min: min || null, max, dataset: { testid }, oninput }));

// ---- 看紀錄 ----
export function openPeriodLog(ctx, onChange) {
  const body = el('div', { dataset: { testid: 'period-log' } });
  let editing = null;   // { index, start, end }
  let error = '';
  let busy = false;

  async function run(change, done) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      const r = await write(ctx, change);
      if (r.error) error = r.error; else { editing = null; toast(done, 'ok'); onChange(); }
    } catch (err) {
      error = `沒有存到，請再試一次。${why(err)}`;
    }
    busy = false;
    render();
  }

  function form(today) {
    const isNew = editing.index === null;
    return el('div', { class: 'panel-confirm', dataset: { testid: 'period-form' } },
      el('strong', null, isNew ? '補一次紀錄' : '修改這一次'),
      el('div', { class: 'period-dates' },
        dateInput(editing.start, 'period-start', '開始', null, today, (ev) => { editing.start = ev.target.value; }),
        dateInput(editing.end, 'period-end', '結束', null, today, (ev) => { editing.end = ev.target.value; })),
      el('p', { class: 'panel-note is-mute' }, '還沒結束就把結束日留空。'),
      error ? el('p', { class: 'panel-note is-bad', role: 'alert', dataset: { testid: 'period-error' } }, error) : null,
      el('div', { class: 'panel-btns is-two' },
        el('button', { type: 'button', class: 'btn', dataset: { testid: 'period-cancel' }, onclick: () => { editing = null; error = ''; render(); } }, '取消'),
        el('button', {
          type: 'button', class: 'btn-solid', disabled: busy, dataset: { testid: 'period-save' },
          onclick: () => { const e = editing; run((list, t) => putPeriod(list, e.index, e, t), '已儲存'); },
        }, '儲存')),
      isNew ? null : el('div', { class: 'panel-btns' },
        el('button', {
          type: 'button', class: 'btn', disabled: busy, dataset: { testid: 'period-delete' },
          onclick: () => {
            if (!editing.asking) { editing.asking = true; render(); return; }
            const i = editing.index;
            run((list) => ({ periods: list.filter((_, n) => n !== i) }), '已刪除這一次');
          },
        }, editing.asking ? '確定刪除' : '刪除這一次')));
  }

  function render() {
    const today = todayKey(ctx.profile, new Date());
    const list = periodsOf(ctx.profile);
    clear(body);
    if (!list.length && !editing) body.appendChild(el('p', { class: 'box-p' }, '還沒有紀錄。'));
    // 最近的排最上面。
    list.map((x, index) => ({ x, index })).reverse().forEach(({ x, index }) => {
      if (editing && editing.index === index) { body.appendChild(form(today)); return; }
      body.appendChild(el('div', { class: 'mach', dataset: { testid: 'period-row' } },
        el('div', null, el('b', null, spanWord(x, today)),
          el('small', null, isStale(x, today) ? `只算到第 ${OPEN_MAX} 天，請補結束日` : `${lengthOf(x, today)} 天`)),
        el('button', {
          type: 'button', class: 'link-btn', 'aria-label': `修改 ${spanWord(x, today)}`, dataset: { testid: 'period-edit' },
          onclick: () => { editing = { index, start: x.start, end: x.end || '' }; error = ''; render(); },
        }, '修改')));
    });
    if (editing && editing.index === null) body.appendChild(form(today));
    if (!editing) {
      body.appendChild(el('div', { class: 'panel-btns' },
        el('button', { type: 'button', class: 'btn', dataset: { testid: 'period-add' }, onclick: () => { editing = { index: null, start: '', end: '' }; error = ''; render(); } }, '補一次以前的')));
    }
  }

  render();
  return openBox({ title: '生理期紀錄', sub: '只存在你自己的帳號', body, id: 'slim-period' });
}

// ---- 今日頁那一格 ----
// 回 { host, refresh() }。host 放進卡片裡；紀錄有變就呼叫 onChange 讓頁面重畫。
export function periodCard(ctx, onChange) {
  const host = el('div', { class: 'period', dataset: { testid: 'period' } });
  let busy = false;
  let failed = '';
  let endDate = '';

  async function act(change, done) {
    if (busy) return;
    busy = true;
    try {
      const r = await write(ctx, change);
      if (r.error) toast(r.error, 'alert'); else toast(done, 'ok');
    } catch (err) {
      toast(`這次沒有存，請再試一次。${why(err)}`, 'alert');
    }
    busy = false;
    onChange();
  }

  const log = (text = '看紀錄') => el('button', { type: 'button', class: 'link-btn', dataset: { testid: 'period-open-log' }, onclick: () => openPeriodLog(ctx, onChange) }, text);
  const big = (text, testid, onclick, cls = 'btn-solid') => el('button', { type: 'button', class: cls, disabled: busy, dataset: { testid }, onclick }, text);
  const row = (...kids) => el('div', { class: 'period-row' }, ...kids);

  function render() {
    clear(host);
    if (!migrated(ctx.profile)) {
      host.appendChild(failed
        ? row(el('span', null, `讀不到以前的紀錄。${failed}`), big('再試一次', 'period-retry', start, 'btn'))
        : el('p', { class: 'period-sub' }, '讀取中'));
      return;
    }
    const today = todayKey(ctx.profile, new Date());
    const list = periodsOf(ctx.profile);
    const here = periodOn(list, ctx.date, today);
    const open = openOne(list);
    const prev = previousOf(list, ctx.date, today);
    const last = el('p', { class: 'period-sub' }, prev ? `上次 ${spanWord(prev, today)}` : '還沒有以前的紀錄', log());

    // 超過上限還沒按結束：先補結束日，圖上才不會少標或多標。
    if (open && isStale(open, today)) {
      host.appendChild(el('p', { class: 'period-lead' }, `${dayWord(open.start, today)} 開始的那一次還沒記結束，目前只算到第 ${OPEN_MAX} 天。是哪一天結束的？`));
      host.appendChild(el('div', { class: 'period-row' },
        dateInput(endDate, 'period-stale-end', '結束日', open.start, today, (ev) => { endDate = ev.target.value; }),
        big('儲存', 'period-stale-save', () => {
          if (!endDate) { toast('請先選結束日', 'alert'); return; }
          const end = endDate;
          act((l, t) => putPeriod(l, l.findIndex((x) => x.end === null), { start: openOne(l).start, end }, t), '已儲存結束日');
        })));
      host.appendChild(el('p', { class: 'period-sub' }, '記錯了可以到紀錄裡刪掉。', log()));
      return;
    }
    if (here) {
      const n = Math.round((Date.parse(ctx.date) - Date.parse(here.start)) / 86400000) + 1;
      const canEnd = here.end === null && ctx.date === today;
      host.appendChild(row(
        el('b', { class: 'period-on', dataset: { testid: 'period-state' } }, `月經中・第 ${n} 天`),
        canEnd ? big('今天結束', 'period-end-today', () => act((l, t) => {
          const i = l.findIndex((x) => x.end === null);
          return i < 0 ? { error: '這一次已經記過結束了。' } : putPeriod(l, i, { start: l[i].start, end: t }, t);
        }, '已記下，今天是最後一天')) : null));
      host.appendChild(el('p', { class: 'period-sub' },
        here.end === null ? `${dayWord(here.start, today)} 開始。${canEnd ? '結束那天按「今天結束」。' : ''}` : `這一次是 ${spanWord(here, today)}。`, log(canEnd ? '看紀錄' : '修改')));
      return;
    }
    if (ctx.date === today) {
      host.appendChild(row(el('span', { dataset: { testid: 'period-state' } }, '這幾天沒有'),
        big('今天來了', 'period-start-today', () => act((l, t) => putPeriod(l, null, { start: t, end: null }, t), '已記下，今天是第 1 天'))));
    } else {
      host.appendChild(row(el('span', { dataset: { testid: 'period-state' } }, '這一天沒有記生理期'), log('補記')));
    }
    if (ctx.date === today) host.appendChild(last);
  }

  async function start() {
    failed = '';
    try { await migratePeriods(ctx); } catch (err) { failed = String(why(err)); }
    render();
    if (migrated(ctx.profile)) onChange({ quiet: true });
  }

  render();
  return { host, render, start };
}
