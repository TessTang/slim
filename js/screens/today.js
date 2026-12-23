// 今日 · 主屏。雙軌量柱 + 真的表格。
// 契約：.claude/architecture.md §2 store、§3 nutrition、§4 ui、§5 畫面。
import { MEALS, EXTRA_KEYS, copyDayItem, foodIdentityKey } from '../schema.js';
import { machineName } from '../machines.js';
import { profileOn, stampTargets, saveProfile } from '../snapshot.js';
import { safetyReason, unsafeTargets } from '../targets.js';
import { recapDue, weekStats, adviceFor } from '../recap.js';
import {
  dayTotals, mealTotals, kcalCeiling, macroTargets, bandSide, carbSharePct, proteinGap,
  CARDIO_REFUND, scaleFood, addDays, todayKey, foodFromPortion, allowedBasis,
} from '../nutrition.js';
import { el, clear, fmt, trackGauge, numberStepper, toast } from '../ui.js';
import {
  TRACKS, displayOf, tracksOf, isOver, lowBy, limitText, noteText, noGoalText,
} from '../tracks.js';
import { TK, SANS, MONO, COND } from '../tokens.js';
import { card, cardFlush, solidBtn, ghostBtn, sunkInput, pill, sectionLabelStyle, SUNK } from '../skin.js';

const WATER_STEPS = [100, 250, 500];
const WATER_MAX = 20000;

const LIMIT_ID = { kcal: 'kcal-ceiling', protein: 'protein-target', carb: 'carb-band', fat: 'fat-band' };

const E = el;

const n1 = (v) => fmt.num(v, 1);
const n0 = (v) => fmt.num(v, 0);

// 份數計價那幾樣要顯示「個」「顆」而不是籠統的「份」。
// 舊資料沒有 servingLabel（契約 2026-12-07 才補進來），退回「份」。
const unitWord = (item) => (item.unit === 'g' ? 'g' : (item.servingLabel || '份'));

// 存到一半切去別頁再回來，要先等它存完，不然畫面會是舊的。等太久就先顯示。
let lastSave = Promise.resolve();

export default {
  id: 'today',
  label: '今日',

  async mount(container, ctx) {
    const timers = new Set();
    await Promise.race([lastSave, new Promise((r) => { setTimeout(r, 3000); })]);
    let day = await ctx.store.getDay(ctx.date);
    let cardioDraft = null;   // 有氧打好還沒按「存」的數字，重畫時留著
    let foods = await ctx.store.listFoods();
    let lastMetric = await latestWeight(ctx.store, ctx.date);
    let expanded = null;      // null | 'kcal' | 'protein' | 'carb' | 'fat'
    let editing = null;       // {mealKey, item} | null
    // 「加入食物庫」要存成每 100 公克還是每份。只在表單開著的時候有意義，
    // 所以跟 editing 一起歸零（openEdit 會重設）。
    let editBasis = null;
    let alive = true;
    let recap = null;         // { stats, advice }，每 7 天出現一次
    const isToday = () => ctx.date === todayKey(ctx.profile, new Date());

    function scroller() {
      let node = container;
      while (node && node !== document.body) {
        const oy = getComputedStyle(node).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight) return node;
        node = node.parentElement;
      }
      return document.scrollingElement || document.documentElement;
    }

    // 存完要重畫，但重畫會把畫面上的東西整個換掉：手指正按著的按鈕會沒反應，正在打的數字會不見。
    // 所以這兩種時候先記著，放開手指或離開輸入框之後再補。
    let pressing = false;
    let typing = false;
    let late = false;
    let waiting = 0;          // 還在存的筆數
    let lift = null;
    const renderSaved = () => { if (pressing || typing) late = true; else render(); };
    const catchUp = () => { if (late && !waiting) renderSaved(); };
    const press = () => { clearTimeout(lift); pressing = true; };
    const release = () => { clearTimeout(lift); lift = setTimeout(() => { pressing = false; catchUp(); }, 60); };
    const isField = (n) => n.matches('textarea, input:not([type="checkbox"]):not([type="radio"])');
    const onType = (ev) => { if (isField(ev.target)) typing = true; };
    const onLeave = () => { typing = false; setTimeout(catchUp, 0); };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    container.addEventListener('focusin', onType);
    container.addEventListener('input', onType);
    container.addEventListener('focusout', onLeave);

    function render() {
      if (!alive) return;
      late = false;
      typing = false;
      const box = scroller();
      const keep = box ? box.scrollTop : 0;
      clear(container);
      container.appendChild(build());
      if (box) box.scrollTop = keep;
    }

    // 讀新的那一份再改：畫面上這份可能是「讀取失敗時的空白」，直接存回去會蓋掉整天。
    // 讀不到或存不進去就停在這裡，她按過的東西沒有改到任何資料，可以再按一次。
    // 排成一列：連按兩下「+250」如果同時各讀一次，後寫的會蓋掉先寫的。
    let saving = Promise.resolve();
    function persist(mutate) {
      typing = false;         // 已經送出去存的，存好就該更新畫面；之後又開始打字會再記起來
      waiting += 1;
      saving = saving.then(() => persistOne(mutate));
      lastSave = saving;
      return saving;
    }

    async function persistOne(mutate) {
      try {
        const fresh = await ctx.store.strict.getDay(ctx.date);
        mutate(fresh);
        fresh.updatedAt = new Date().toISOString();
        day = await ctx.store.strict.setDay(ctx.date, stampTargets(fresh, ctx.profile));
      } catch (err) {
        waiting -= 1;
        notSaved(err);
        renderSaved();
        return false;
      }
      waiting -= 1;
      renderSaved();
      return true;
    }

    function notSaved(err) {
      toast(`這次沒有存，請再試一次。${(err && err.message) || err}`, 'alert');
    }

    function build() {
      const totals = dayTotals(day);
      const goals = profileOn(ctx.profile, day);   // 那一天自己的目標
      const ceil = kcalCeiling(goals, day);
      const macro = macroTargets(goals, day);
      const show = displayOf(ctx.profile);
      const tracks = tracksOf(goals, day, totals);
      const toggle = (which) => { expanded = expanded === which ? null : which; render(); };
      const root = E('div', { style: { background: TK.paper, color: TK.ink, fontFamily: SANS, minHeight: '100%' } });

      root.appendChild(header(lastMetric, ctx.date));
      const body = lastMetric ? { weightKg: lastMetric.weightKg } : null;
      const unsafe = isToday() && safetyReason(ctx.profile, body, ctx.date) ? unsafeTargets(ctx.profile, body, ctx.date) : [];
      if (unsafe.length) {
        root.appendChild(E('div', { role: 'status', dataset: { testid: 'safety-note' }, style: card({ background: TK.alertSoft, padding: '12px 16px', fontSize: '14px', lineHeight: '1.7' }) },
          `${safetyReason(ctx.profile, body, ctx.date)}先不要照現在的${unsafe.join('、')}，請到右上角的「資料與設定」更新。`));
      }
      if (recap) root.appendChild(recapCard());
      if (show.num.length) root.appendChild(readouts(tracks, show.num, toggle));
      if (show.bar.length) root.appendChild(gauges(tracks, show.bar, toggle));
      // 今天還沒吃完時不提醒：記了晚餐才算數。補記過去的日子一律看得到。
      const low = lowBy(tracks.kcal);
      if (low && show.visible.includes('kcal') && (!isToday() || day.meals.dinner.length)) {
        root.appendChild(E('div', { dataset: { testid: 'too-little' }, style: card({ padding: '12px 16px', fontSize: '15px', lineHeight: '1.7' }) },
          `${isToday() ? '今天' : '這一天'}吃得太少，比最低的 ${n0(tracks.kcal.floorMin)} kcal 還少 ${n0(low)}。如果是漏記，補上就好。`));
      }
      if (expanded && show.visible.includes(expanded)) {
        const t = tracks[expanded];
        if (t.kind === 'plain' || !DETAIL[expanded]) root.appendChild(simpleDetail(t));
        else root.appendChild(DETAIL[expanded](totals, { ceil, macro }));
      }
      root.appendChild(sectionLabel(isToday() ? '今日食物' : '那一天的食物', true));
      root.appendChild(foodTable(totals, show.cols));
      if (show.water) {
        root.appendChild(sectionLabel('飲水', true));
        root.appendChild(waterBlock());
      }
      root.appendChild(sectionLabel('運動', true));
      root.appendChild(exerciseBlock(ceil, tracks.kcal.kind === 'plain'));
      if (ctx.profile.trackPeriod) {
        root.appendChild(sectionLabel('身體狀況', true));
        root.appendChild(periodBlock());
      }
      root.appendChild(footer());
      if (editing) root.appendChild(editSheet());
      return root;
    }

    // ---------- 每週回顧 ----------
    async function loadRecap() {
      if (!isToday() || !recapDue(ctx.profile, ctx.date)) return;
      const from = addDays(ctx.date, -28);
      const [days, metrics] = await Promise.all([ctx.store.listDays(from, ctx.date), ctx.store.listMetrics(from, ctx.date)]);
      const stats = weekStats(ctx.profile, days, metrics, ctx.date);
      if (!alive || stats.empty) return;
      recap = { stats, advice: adviceFor(ctx.profile, days, metrics, ctx.date) };
      renderSaved();
    }

    // 關掉或照建議改，都算看過這一次。改熱量會重新起算 2 週。
    async function closeRecap(ev, newKcal) {
      ev.target.disabled = true;
      const patch = { recapSeenAt: ctx.date };
      if (recap.advice) patch.adviceAt = ctx.date;
      if (newKcal) Object.assign(patch, { kcalTargetBase: newKcal, targetsAt: ctx.date });
      try {
        ctx.profile = await saveProfile(ctx.store, patch);
      } catch (err) {
        ev.target.disabled = false;
        notSaved(err);
        return;
      }
      if (ctx.onProfileSaved) ctx.onProfileSaved(ctx.profile);
      recap = null;
      if (newKcal) { day = await ctx.store.getDay(ctx.date); toast(`熱量上限改成 ${n0(newKcal)} kcal`, 'info'); }
      render();
    }

    function recapCard() {
      const { stats: s, advice } = recap;
      const cell = (title, big, unit, more) => E('div', { class: 'recap-cell' },
        E('span', {}, title), E('b', { class: 'mono' }, big), unit ? E('small', {}, ` ${unit}`) : null,
        more ? E('small', { class: 'is-line' }, more) : null);
      const days = (v) => (v === null ? ['—', ''] : [String(v), '天']);
      const delta = s.deltaKg === null ? (s.weightKg === null ? '這週沒有量' : '上週沒有量，還不能比')
        : Math.abs(s.deltaKg) < 0.05 ? '跟上週一樣' : `比上週${s.deltaKg < 0 ? '少' : '多'} ${n1(Math.abs(s.deltaKg))} kg`;
      return E('div', { class: 'recap', dataset: { testid: 'recap' }, style: card({ padding: '14px 16px' }) },
        E('div', { class: 'recap-head' }, E('strong', {}, '這 7 天'),
          E('button', { type: 'button', class: 'recap-x', 'aria-label': '關閉回顧', dataset: { testid: 'recap-close' }, onclick: (ev) => closeRecap(ev) }, '✕')),
        E('div', { class: 'recap-src' }, `${fmt.dateShort(s.from)} 到 ${fmt.dateShort(s.to)}，有記食物 ${s.logged} 天`),
        E('div', { class: 'recap-grid' },
          cell('平均體重', s.weightKg === null ? '—' : n1(s.weightKg), s.weightKg === null ? '' : 'kg', delta),
          cell('熱量在範圍內', ...days(s.kcalIn), s.kcalIn === null ? noGoalText(ctx.profile) : ''),
          cell('蛋白質達標', ...days(s.proteinHit), s.proteinHit === null ? noGoalText(ctx.profile) : ''),
          cell('運動', String(s.cardioDays), `天有氧，${s.resistanceDays} 天重訓`)),
        advice ? E('div', { class: 'recap-tip', dataset: { testid: 'recap-advice' } }, advice.text,
          advice.newKcal ? E('div', { class: 'recap-btns' },
            E('button', { type: 'button', class: 'btn', dataset: { testid: 'recap-keep' }, onclick: (ev) => closeRecap(ev) }, '先不改'),
            E('button', { type: 'button', class: 'btn-solid', dataset: { testid: 'recap-apply' }, onclick: (ev) => closeRecap(ev, advice.newKcal) }, `改成 ${n0(advice.newKcal)}`)) : null) : null);
    }

    // ---------- 頂部 ----------
    function header(metric, dateStr) {
      const right = metric
        ? [
            E('div', { class: 'mono', style: { fontSize: '15px', fontFamily: MONO } }, `${n1(metric.weightKg)} kg`),
            E('div', { style: { fontSize: '12px', color: TK.ink62, marginTop: '2px' } },
              `${machineName(ctx.profile, metric.source)} · ${fmt.dateShort(metric.date)}`),
          ]
        : [E('div', { style: { fontSize: '13px', color: TK.ink62 } }, '尚無體重紀錄')];
      return E('div', {
        style: {
          padding: '10px 18px 12px', borderBottom: `1px solid ${TK.line}`,
          display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px',
        },
      },
        E('div', {},
          E('div', { dataset: { testid: 'screen-title' }, style: { fontSize: '19px', fontWeight: '700', letterSpacing: '0.5px', color: isToday() ? TK.ink : TK.accentInk } },
            isToday() ? '今日' : '補記中'),
          E('div', { style: { fontSize: '13px', color: isToday() ? TK.ink62 : TK.ink70 } },
            fmt.date(dateStr))),
        E('div', { style: { textAlign: 'right' } }, ...right));
    }

    // ---------- 讀數與量柱 ----------
    // 顯示哪幾項、每一項的目標與那句話，都由 tracks.js 決定；這裡只管排版。
    const toneOf = (t) => (isOver(t) ? TK.alertInk : TK.ink70);

    function readouts(tracks, keys, onOpen) {
      const cell = (key, divider) => {
        const t = tracks[key];
        return E('div', {
          onclick: () => onOpen(key),
          class: 'readout', dataset: { testid: `readout-${key}` },
          style: {
            flex: '1', padding: '12px 14px 11px', cursor: 'pointer', borderRadius: '18px',
            borderRight: divider ? `2px dashed ${TK.cardSunk}` : 'none',
            background: expanded === key ? TK.cardSunk : 'transparent',
          },
        },
          E('div', { style: { fontSize: '13px', color: TK.ink70, letterSpacing: '2px' } }, t.label),
          E('div', { class: 'readout-num', style: { display: 'flex', alignItems: 'baseline', gap: '0 5px' } },
            E('span', { style: { fontFamily: COND, fontSize: '42px', fontWeight: '700', lineHeight: '1', color: key === 'kcal' ? TK.accentInk : TK.ink } }, n0(t.value)),
            // nowrap：區間型那兩格的 "/ 114~146 g" 在 390px 下會從「146」與「g」之間
            // 斷開，讀起來像兩個數字。整串一起換行才看得懂。
            E('span', {
              dataset: { testid: LIMIT_ID[key] || `${key}-limit` },
              style: { fontFamily: MONO, fontSize: '14px', color: TK.ink62, whiteSpace: 'nowrap' },
            }, limitText(t))),
          E('div', { style: { fontSize: '13px', color: toneOf(t), marginTop: '3px' } }, noteText(t)));
      };
      const kids = [];
      for (let i = 0; i < keys.length; i += 2) {
        if (i) kids.push(E('div', { style: { height: '2px', background: TK.cardSunk, margin: '2px 10px', borderRadius: '2px' } }));
        const pair = keys.slice(i, i + 2);
        kids.push(E('div', { style: { display: 'flex' } }, ...pair.map((k, j) => cell(k, j === 0 && pair.length > 1))));
      }
      return E('div', { class: 'readouts', style: card({ padding: '2px 2px' }) }, ...kids);
    }

    // 量柱一排最多三根，超過就換下一排：手機寬度再多一根，刻度的字會疊在一起。
    function gauges(tracks, keys, onOpen) {
      const rows = [];
      for (let i = 0; i < keys.length; i += 3) {
        const kids = [];
        keys.slice(i, i + 3).forEach((key, j) => {
          if (j) {
            kids.push(E('div', {
              style: { width: '2px', background: TK.cardSunk, margin: '6px 0 40px', borderRadius: '2px' },
            }));
          }
          kids.push(E('div', {
            onclick: () => onOpen(key),
            dataset: { testid: `gauge-${key}` },
            style: { flex: '1', minWidth: '0', cursor: 'pointer' },
          }, trackGauge(tracks[key], 164)));
        });
        rows.push(E('div', { style: { display: 'flex' } }, ...kids));
      }
      return E('div', { style: card({ padding: '10px 6px 0' }) }, ...rows);
    }

    // ---------- 展開的明細 ----------
    function panel(...kids) {
      return E('div', {
        dataset: { testid: 'detail-panel' },
        style: card({ padding: '14px 16px 16px', marginTop: '0' }),
      }, ...kids);
    }

    function kvRow(k, v, tone) {
      return E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '8px 0', borderBottom: `1px solid ${TK.lineFaint}` } },
        E('span', { style: { fontSize: '14px', color: TK.ink70 } }, k),
        E('span', { style: { fontFamily: MONO, fontSize: '15px', color: tone || TK.ink } }, v));
    }

    // 沒有目標可以比的那幾項：只講吃了多少、來自哪幾餐。
    function simpleDetail(t) {
      const text = (v) => `${fmt.num(v, t.dec)} ${t.unit}`;
      const rows = MEALS
        .map((m) => ({ m, items: day.meals[m.key] || [] }))
        .filter((r) => r.items.length)
        .map((r) => {
          const v = mealTotals(r.items)[t.key];
          return kvRow(r.m.label, Number.isFinite(v) ? text(v) : '沒有資料');
        });
      return panel(
        E('div', { style: { fontSize: '15px', fontWeight: '700', letterSpacing: '1px', marginBottom: '6px' } }, `${t.label}明細`),
        kvRow('已吃', Number.isFinite(t.value) ? text(t.value) : '沒有資料'),
        t.target ? kvRow(t.kind === 'ceiling' ? '每日上限' : '每日目標', text(t.target)) : null,
        ...rows,
        noteText(t) ? E('div', { style: { marginTop: '12px', fontSize: '14px', color: TK.ink70, lineHeight: '1.7' } }, `${noteText(t)}。`) : null,
        t.key === 'sugar' ? E('div', { style: { marginTop: '8px', fontSize: '13px', color: TK.ink62, lineHeight: '1.7' } },
          '這是標示上的總糖，已經包含在碳水裡。') : null);
    }

    const DETAIL = {
      kcal: (totals, x) => kcalDetail(totals, x.ceil),
      protein: (totals) => proteinDetail(totals, profileOn(ctx.profile, day), foods),
      carb: (totals, x) => carbDetail(totals, x.macro),
      fat: (totals, x) => fatDetail(totals, x.macro),
    };

    function kcalDetail(totals, ceil) {
      const rows = MEALS
        .map((m) => ({ m, t: mealTotals(day.meals[m.key] || []) }))
        .filter((r) => r.t.count > 0)
        .map((r) => kvRow(r.m.label,
          `${n0(r.t.kcal)} kcal · ${totals.kcal > 0 ? n0(r.t.kcal / totals.kcal * 100) : '0'} %`));
      return panel(
        E('div', { style: { fontSize: '15px', fontWeight: '700', letterSpacing: '1px', marginBottom: '6px' } }, '熱量明細'),
        kvRow('已吃', `${n0(totals.kcal)} kcal`, TK.accentInk),
        kvRow('基礎上限', `${n0(ceil.base)} kcal`),
        // 2026-12-22 起只回補一半，所以這裡要寫「加回去的那個數」而不是「有氧本身」——
        // 寫 ＋300 而上限只多了 150，三個數字加起來對不上，而沒有任何測試會紅。
        kvRow('有氧回補一半', ceil.cardio ? `＋${n0(ceil.refund)} kcal（有氧 ${n0(ceil.cardio)}）` : '無',
          ceil.cardio ? TK.ink : TK.ink62),
        kvRow('今日上限', `${n0(ceil.ceiling)} kcal`),
        kvRow('還可以吃', `${n0(ceil.ceiling - totals.kcal)} kcal`),
        rows.length
          ? E('div', { style: { marginTop: '10px' } },
              E('div', { style: { fontSize: '13px', color: TK.ink62, letterSpacing: '2px', marginBottom: '2px' } }, '各餐分佈'),
              ...rows)
          : E('div', { style: { marginTop: '10px', fontSize: '13px', color: TK.ink62 } }, '今天還沒有任何一筆。'),
        E('div', { style: { marginTop: '12px', fontSize: '14px', color: TK.ink70, lineHeight: '1.7' } },
          '上限不是目標。壓在上限以下就算做到，刻度上方的斜線區是不要進去的地方。'));
    }

    function proteinDetail(totals, profile, lib) {
      const gap = proteinGap(profile, totals);
      const head = E('div', { style: { fontSize: '15px', fontWeight: '700', letterSpacing: '1px', marginBottom: '6px' } },
        gap > 0 ? `蛋白缺口 ${n1(gap)} g` : '蛋白已填滿');
      if (gap <= 0) {
        return panel(head,
          kvRow('已吃', `${n1(totals.protein)} g`),
          kvRow('目標', `${n0(profile.proteinTargetG)} g`),
          E('div', { style: { marginTop: '10px', fontSize: '14px', color: TK.ink70, lineHeight: '1.7' } },
            '目標是下限不是上限，超過沒關係。'));
      }
      const picks = lib
        .filter((f) => f.protein > 0 && f.kcal > 0)
        .map((f) => {
          const unit = f.basis === 'per100g' ? 'g' : 'serving';
          const perUnit = f.basis === 'per100g' ? f.protein / 100 : f.protein;
          const need = gap / perUnit;
          const amount = f.basis === 'per100g' ? Math.ceil(need / 5) * 5 : Math.ceil(need);
          let hit = null;
          try { hit = scaleFood(f, amount, unit); } catch (_) { return null; }
          return { f, amount, unit, hit, cp: f.protein / f.kcal };
        })
        .filter(Boolean)
        .sort((a, b) => b.cp - a.cp)
        .slice(0, 4);

      const table = E('table', { style: { width: '100%', borderCollapse: 'collapse', marginTop: '8px' } },
        E('thead', {}, E('tr', {},
          th('補這個'), th('份量', 'right'), th('蛋白', 'right'), th('熱量', 'right'))),
        E('tbody', {}, ...picks.map((p) => E('tr', {},
          td(p.f.name),
          td(`${n0(p.amount)} ${p.unit === 'g' ? 'g' : (p.f.servingLabel || '份')}`, 'right', { color: TK.ink70, fontFamily: MONO, fontSize: '13px' }),
          td(`${n1(p.hit.protein)} g`, 'right', { fontFamily: MONO }),
          td(n0(p.hit.kcal), 'right', { fontFamily: MONO, color: TK.accentInk })))));

      return panel(head,
        E('div', { style: { fontSize: '14px', color: TK.ink70, lineHeight: '1.7' } },
          `目標 ${n0(profile.proteinTargetG)} g 是下限，盡量每天吃滿。`),
        picks.length ? table : E('div', { style: { marginTop: '10px', fontSize: '13px', color: TK.ink62 } }, '食物庫還沒有可以補蛋白的項目。'),
        E('div', { style: { marginTop: '10px', fontSize: '13px', color: TK.ink62, lineHeight: '1.7' } },
          '依蛋白 CP 值（蛋白 g / kcal）排序，份量是補滿缺口所需的量。'));
    }

    // 碳水明細要回答的是「這個數字怎麼來的」。它不是設定裡的一個固定值，
    // 而是熱量上限扣掉蛋白質與脂肪之後剩下的那塊，所以一定要把算式攤開——
    // 不然有氧那天看到額度沒跟著熱量一起漲，只會以為程式算錯了。
    function carbDetail(totals, macro) {
      const c = macro.carb;
      const side = bandSide(totals.carb, c.lo, c.hi);
      // 回顧用的「實際結構佔比」。分母是實際吃進去的熱量，與上面那條量柱的刻度
      // （分母是當日上限）刻意不同——兩個數字各回答一個問題，所以兩個都要在。
      const share = carbSharePct(totals);
      const rows = [
        kvRow('已吃', `${n1(totals.carb)} g`, TK.ink),
        kvRow('基礎上限', `${n0(c.base)} kcal`),
        kvRow('有氧回補一半', c.cardio ? `＋${n0(c.refund)} kcal（有氧 ${n0(c.cardio)}）` : '無',
          c.cardio ? TK.ink : TK.ink62),
        kvRow('今日熱量上限', `${n0(c.ceiling)} kcal`),
        kvRow(`下界 ${n0(c.pctLo)} %`, `${n1(c.lo)} g`),
        kvRow(`上界 ${n0(c.pctHi)} %`, `${n1(c.hi)} g`, TK.accentInk),
      ];
      if (side === 'over') {
        rows.push(kvRow('已超出上界', `${n1(totals.carb - c.hi)} g`, TK.alertInk));
      } else if (side === 'under') {
        rows.push(kvRow('還差到下界', `${n1(c.lo - totals.carb)} g`, TK.ink));
      } else {
        rows.push(kvRow('還可以吃', `${n1(c.hi - totals.carb)} g`, TK.ink));
      }
      rows.push(kvRow('實際結構佔比', share === null ? '還沒吃東西' : `${n1(share)} %`,
        share === null ? TK.ink62 : TK.ink));
      return panel(
        E('div', { style: { fontSize: '15px', fontWeight: '700', letterSpacing: '1px', marginBottom: '6px' } }, '碳水區間'),
        ...rows,
        E('div', { style: { marginTop: '12px', fontSize: '14px', color: TK.ink70, lineHeight: '1.7' } },
          `碳水是區間不是上限：${n0(c.pctLo)}~${n0(c.pctHi)} % 之間算正常，太低也不對。`
          + '上面那個區間的分母是「今日熱量上限」，所以它整天固定不動，看得出晚餐還能吃多少飯。'),
        E('div', { style: { marginTop: '8px', fontSize: '13px', color: TK.ink62, lineHeight: '1.7' } },
          '「實際結構佔比」的分母換成你今天真的吃下去的熱量，是回顧用的——'
          + '超出熱量上限那天，這兩個數字會給出不同答案，而減脂看的是絕對量那個。'));
    }

    function fatDetail(totals, macro) {
      const f = macro.fat;
      const c = macro.carb;
      const side = bandSide(totals.fat, f.lo, f.hi);
      const rows = [
        kvRow('已吃', `${n1(totals.fat)} g`, TK.ink),
        kvRow('碳水吃到上界時', `${n1(f.lo)} g`),
        kvRow('碳水吃到下界時', `${n1(f.hi)} g`, TK.accentInk),
      ];
      if (side === 'over') {
        rows.push(kvRow('已超出', `${n1(totals.fat - f.hi)} g`, TK.alertInk));
      } else if (side === 'under') {
        rows.push(kvRow('還差到下界', `${n1(f.lo - totals.fat)} g`, TK.ink));
      } else {
        rows.push(kvRow('還可以吃', `${n1(f.hi - totals.fat)} g`, TK.ink));
      }
      if (f.floor !== null) {
        rows.push(kvRow('最低不要低於', `${n0(f.floor)} g`,
          totals.fat < f.floor ? TK.accentInk : TK.ink62));
      }
      return panel(
        E('div', { style: { fontSize: '15px', fontWeight: '700', letterSpacing: '1px', marginBottom: '6px' } }, '脂肪區間'),
        ...rows,
        E('div', { style: { marginTop: '12px', fontSize: '14px', color: TK.ink70, lineHeight: '1.7' } },
          '脂肪不用自己設，是推算出來的：今日熱量上限 '
          + `${n0(c.ceiling)} kcal 扣掉蛋白 ${n0(c.proteinKcal)} kcal、再扣掉碳水之後剩下的那塊。`
          + '所以它也是一個區間——碳水吃得多，脂肪就剩得少，兩者在搶同一塊空間。'),
        f.floor !== null && totals.fat < f.floor
          ? E('div', { style: { marginTop: '8px', fontSize: '13px', color: TK.ink62, lineHeight: '1.7' } },
              '低於最低線只是提醒，不是錯。但不要天天如此——荷爾蒙與必需脂肪酸靠它。')
          : E('span', {}));
    }

    // ---------- 表格 ----------
    function th(text, align) {
      return E('th', {
        style: {
          fontSize: '12px', fontWeight: '500', color: TK.ink62, textAlign: align || 'left',
          padding: '6px 0', borderBottom: `1px solid ${TK.lineStrong}`, letterSpacing: '1px',
        },
      }, text);
    }

    function td(content, align, extra) {
      const style = Object.assign(
        { fontSize: '14px', padding: '9px 0', borderBottom: `1px solid ${TK.lineFaint}`, textAlign: align || 'left' },
        extra || {});
      return E('td', { style }, content);
    }

    function foodTable(totals, cols) {
      const cellText = (v, key) => (Number.isFinite(v) ? fmt.num(v, TRACKS[key].dec) : '—');
      const body = E('tbody', {});
      MEALS.forEach((m) => {
        const items = day.meals[m.key] || [];
        const sub = mealTotals(items);
        body.appendChild(E('tr', { dataset: { testid: `meal-${m.key}` } },
          E('td', {
            colSpan: '2',
            style: { padding: '12px 0 7px', borderBottom: `1px solid ${TK.line}` },
          }, E('span', { style: pill() }, m.label)),
          ...cols.map((k) => subTd(items.length ? cellText(sub[k], k) : '—'))));
        if (!items.length) {
          body.appendChild(E('tr', {},
            E('td', { colSpan: String(2 + cols.length), style: { fontSize: '13px', color: TK.ink62, padding: '9px 0', borderBottom: `1px solid ${TK.lineFaint}` } }, '尚未記錄')));
        }
        items.forEach((item) => body.appendChild(itemRow(m.key, item, cols, cellText)));
      });
      body.appendChild(E('tr', { dataset: { testid: 'grand-total' } },
        totalTd('合計', 'left', { fontWeight: '700' }),
        totalTd('', 'left'),
        ...cols.map((k) => totalTd(cellText(totals[k], k), 'right', {
          fontWeight: '700', fontFamily: MONO, ...(k === 'kcal' ? { color: TK.accentInk } : null),
        }))));

      // 有量柱的項目才有一欄，最多三欄（tracks.js 決定）。食物名那欄讓出最多：
      // 它有 ellipsis 接得住，其餘是數字，窄到換行就讀不成一個數。
      const widths = [
        ['70%', '30%'], ['50%', '25%', '25%'], ['42%', '22%', '18%', '18%'], ['32%', '20%', '17%', '15%', '16%'],
      ][cols.length];
      return E('div', { style: card({ padding: '4px 14px 10px' }) },
        E('table', { dataset: { testid: 'food-table' }, style: { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' } },
          E('colgroup', {}, ...widths.map((w) => E('col', { style: { width: w } }))),
          E('thead', {}, E('tr', {},
            th('食物'), th('份量', 'right'), ...cols.map((k) => th(TRACKS[k].label, 'right')))),
          body));
    }

    function subTd(text) {
      return E('td', {
        style: {
          fontFamily: MONO, fontSize: '13px', fontWeight: '700', color: TK.ink, textAlign: 'right',
          padding: '12px 0 7px', borderBottom: `1px solid ${TK.line}`,
        },
      }, text);
    }

    function totalTd(text, align, extra) {
      return E('td', {
        style: Object.assign({
          fontSize: '14px', padding: '11px 0 9px', textAlign: align,
          borderTop: `2px solid ${TK.ink}`, borderBottom: 'none',
        }, extra || {}),
      }, text);
    }

    // 一列：左滑或長按解除保險後刪除，點擊編輯，桌面永遠看得到刪除鈕。
    function itemRow(mealKey, item, cols, cellText) {
      const wraps = [];
      const cellWrap = (content, align, extra) => {
        const w = E('span', { style: Object.assign({ display: 'block', textAlign: align || 'left' }, extra || {}) }, content);
        wraps.push(w);
        return w;
      };

      const delBtn = E('button', {
        type: 'button',
        dataset: { testid: `del-${item.id}` },
        'aria-label': `刪除 ${item.name}`,
        onclick: (ev) => { ev.stopPropagation(); removeItem(mealKey, item.id); },
        // 樣式在 app.css 的 .item-del：看起來還是那顆小方塊，但 ::after 把可點區
        // 撐到 44px 高（tokens 的 --tap-min）。只長縱向，不往左擠掉食物名。
        class: 'item-del',
      }, '刪');

      const nameText = E('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: '0' } }, item.name);
      const nameCell = cellWrap(
        E('span', { style: { display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: '0' } },
          nameText, delBtn),
        'left');

      const amountText = `${n0(item.amount)} ${unitWord(item)}`;
      const nameTd = td(nameCell, 'left');
      const row = E('tr', {
        dataset: { testid: `item-${item.id}` },
        style: { cursor: 'pointer', background: 'transparent' },
      },
        nameTd,
        td(cellWrap(amountText, 'right', { fontFamily: MONO, fontSize: '13px', color: TK.ink70 }), 'right'),
        ...cols.map((k) => td(cellWrap(cellText(item[k], k), 'right', {
          fontFamily: MONO, ...(k === 'kcal' ? { color: TK.accentInk } : null),
        }), 'right')));

      // 解除保險是這一列自己的事：就地改樣式，不整屏重繪，否則手勢中途節點會被換掉。
      let startX = 0;
      let moved = 0;
      let dragging = false;
      let armedHere = false;
      let longTimer = null;

      const shift = (dx) => wraps.forEach((w) => { w.style.transform = `translateX(${dx}px)`; });
      const clearLong = () => { if (longTimer) { clearTimeout(longTimer); timers.delete(longTimer); longTimer = null; } };
      const paintArmed = (on) => {
        if (armedHere === on) return;
        armedHere = on;
        row.style.background = on ? TK.alertSoft : 'transparent';
        nameTd.style.color = on ? TK.alertInk : '';
        nameTd.style.fontWeight = on ? '700' : '';
        nameText.textContent = on ? '放開以刪除' : item.name;
      };

      row.addEventListener('pointerdown', (ev) => {
        if (ev.target.closest('button')) return;
        dragging = true;
        startX = ev.clientX;
        moved = 0;
        if (row.setPointerCapture) { try { row.setPointerCapture(ev.pointerId); } catch (_) { /* 沒有指標捕獲就算了 */ } }
        longTimer = setTimeout(() => paintArmed(true), 600);
        timers.add(longTimer);
      });

      row.addEventListener('pointermove', (ev) => {
        if (!dragging) return;
        const dx = ev.clientX - startX;
        moved = Math.abs(dx);
        if (moved > 6) clearLong();
        shift(Math.min(0, Math.max(dx, -96)));
        paintArmed(dx <= -60);
      });

      const finish = () => {
        if (!dragging) return;
        dragging = false;
        clearLong();
        shift(0);
        if (armedHere) { paintArmed(false); removeItem(mealKey, item.id); return; }
        if (moved <= 6) { editing = { mealKey, item }; render(); }
      };
      row.addEventListener('pointerup', finish);
      row.addEventListener('pointercancel', () => {
        dragging = false;
        clearLong();
        shift(0);
        paintArmed(false);
      });
      return row;
    }

    async function removeItem(mealKey, itemId) {
      const list = day.meals[mealKey] || [];
      const hit = list.find((x) => x.id === itemId);
      const ok = await persist((d) => { d.meals[mealKey] = (d.meals[mealKey] || []).filter((x) => x.id !== itemId); });
      if (ok) toast(`已刪除 ${hit ? hit.name : '一筆'}`, 'info');
    }

    // ---------- 吃一樣的 ----------
    //
    // 複製到**今天**，不是複製到畫面上停的那一天。這兩個常常不一樣：她會翻到
    // 上週去找「上次那個便當」，而她要加的是今天這一餐。而且「今天」要問
    // todayKey——凌晨兩點吃的宵夜算前一天（profile.dayRolloverHour 預設 4 點），
    // 直接用 new Date() 的日期會把那一筆丟到明天去。
    async function copyToToday(targetMeal) {
      const { item } = editing;
      const target = todayKey(ctx.profile, new Date());
      const copy = copyDayItem(item);

      // 讀新的那一份再寫：她可能在別的分頁加過東西，拿記憶體裡的 day 會蓋掉。
      try {
        const fresh = await ctx.store.strict.getDay(target);
        fresh.meals[targetMeal] = (fresh.meals[targetMeal] || []).concat([copy]);
        fresh.updatedAt = new Date().toISOString();
        await ctx.store.strict.setDay(target, stampTargets(fresh, ctx.profile));
      } catch (err) {
        notSaved(err);
        return;
      }

      // 食物庫裡那一筆要記一次：分層（常吃／很少吃）就是靠 useCount 與
      // lastUsedAt（契約 §2.5）。這次就好的東西不在庫裡，bumpFoodUse 會找不到。
      if (item.foodId && foods.some((f) => f.id === item.foodId)) {
        await ctx.store.bumpFoodUse(item.foodId);
        foods = await ctx.store.listFoods();
      }

      if (target === ctx.date) day = await ctx.store.getDay(target);
      editing = null;
      editBasis = null;
      render();
      const label = (MEALS.find((m) => m.key === targetMeal) || {}).label || targetMeal;
      toast(`已加到 ${fmt.dateShort(target)} 的${label}：${copy.name}`, 'info');
    }

    // ---------- 加入食物庫 ----------
    //
    // 撞名一律擋下，不覆蓋也不重複（2026-12-16 Tess 裁決 C）：這一筆的數字可能
    // 是 AI 猜的，蓋掉她以前核對過的那一筆不會報錯，而之後每一次吃到它都算錯。
    async function addItemToLibrary() {
      const { item } = editing;
      let food;
      try {
        food = foodFromPortion(item, { basis: editBasis });
      } catch (err) {
        toast(err && err.message ? err.message : String(err), 'error');
        return;
      }
      // 讀新的：撞名的依據必須是按下去當下的食物庫，不是開表單當時的快照。
      try {
        const fresh = await ctx.store.strict.listFoods();
        if (fresh.some((f) => foodIdentityKey(f) === foodIdentityKey(food))) {
          toast(`食物庫裡已經有「${food.name}」了，這次沒有動它。要改就去食物庫自己改。`, 'error');
          return;
        }
        await ctx.store.strict.upsertFood(food);
      } catch (err) {
        notSaved(err);
        return;
      }
      foods = await ctx.store.listFoods();
      editing = null;
      editBasis = null;
      render();
      toast(`已加入食物庫：${food.name}`, 'info');
    }

    // ---------- 改克數 ----------
    function editSheet() {
      const { mealKey, item } = editing;
      const food = item.foodId ? foods.find((f) => f.id === item.foodId) : null;
      const canScale = !!food || item.amount > 0;
      let next = item.amount;
      const out = E('div', { dataset: { testid: 'edit-preview' }, style: { fontFamily: MONO, fontSize: '14px', color: TK.ink70, marginTop: '10px' } });

      const recalc = (amount) => {
        next = amount;
        const r = scaled(amount);
        out.textContent = r
          ? `${n0(r.kcal)} kcal · 蛋白 ${n1(r.protein)} g · 脂肪 ${n1(r.fat)} g · 碳水 ${n1(r.carb)} g`
          : '這一筆的份量是 0，無法等比換算，請刪掉重打。';
      };

      const scaled = (amount) => {
        if (food) {
          try { return scaleFood(food, amount, item.unit); } catch (_) { /* 落回等比 */ }
        }
        if (!(item.amount > 0)) return null;
        const k = amount / item.amount;
        return {
          kcal: item.kcal * k, protein: item.protein * k, fat: item.fat * k,
          carb: item.carb * k,
          ...Object.fromEntries(EXTRA_KEYS.map((x) => [x, item[x] == null ? null : item[x] * k])),
        };
      };

      const close = () => { editing = null; render(); };
      recalc(item.amount);

      const control = canScale
        ? numberStepper({
            value: item.amount,
            step: item.unit === 'g' ? 50 : 1,
            min: 0,
            unit: unitWord(item),
            onChange: recalc,
          })
        : E('div', { style: { fontSize: '14px', color: TK.alertInk } }, '這一筆無法改份量。');

      const body = E('div', {},
        E('div', { style: { fontSize: '13px', color: TK.ink62, marginBottom: '8px' } },
          `原本 ${n0(item.amount)} ${unitWord(item)}`),
        control,
        out);

      const save = E('button', {
        type: 'button',
        dataset: { testid: 'edit-save' },
        onclick: async () => {
          const r = scaled(next);
          if (!r || !(next > 0)) { toast('份量要大於 0', 'error'); return; }
          const ok = await persist((d) => {
            const list = d.meals[mealKey] || [];
            const i = list.findIndex((x) => x.id === item.id);
            if (i < 0) return;
            list[i] = Object.assign({}, list[i], {
              amount: next, kcal: r.kcal, protein: r.protein, fat: r.fat, carb: r.carb,
              sodium: r.sodium, fiber: r.fiber, sugar: r.sugar,
            });
          });
          if (!ok) return;
          editing = null;
          render();
          toast('已改份量', 'info');
        },
        style: solidBtn(),
      }, '存起來');

      return sheet(`${item.name}`, close, body,
        E('div', { style: { display: 'flex', gap: '10px', marginTop: '16px' } },
          save,
          E('button', { type: 'button', onclick: close, style: ghostBtn() }, '取消')),
        copyBlock(item),
        libraryBlock(item));
    }

    function editDivider() {
      return E('div', { style: { height: '1px', background: TK.line, margin: '20px 0 14px' } });
    }

    function editNote(text) {
      return E('div', { style: { fontSize: '13px', color: TK.ink62, lineHeight: '1.6', marginBottom: '10px' } }, text);
    }

    // 「吃一樣的」：五顆餐次鈕，按哪顆就複製到今天的那一餐。
    // 不做「複製到某一天」——她講的是「加入今天的哪一餐」，多一個日期選擇器
    // 只會讓這張表變成第二個「打食物」。
    function copyBlock(item) {
      const target = todayKey(ctx.profile, new Date());
      return E('div', { dataset: { testid: 'edit-copy' } },
        editDivider(),
        sectionLabel('吃一樣的'),
        editNote(target === ctx.date
          ? `原封不動複製一筆（${n0(item.amount)} ${unitWord(item)}）到今天的：`
          : `原封不動複製一筆（${n0(item.amount)} ${unitWord(item)}）到` +
            `今天（${fmt.dateShort(target)}）的哪一餐——不是你現在看的 ${fmt.dateShort(ctx.date)}：`),
        E('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
          ...MEALS.map((m) => E('button', {
            type: 'button',
            dataset: { testid: 'copy-to-' + m.key },
            onclick: () => copyToToday(m.key),
            style: ghostBtn({ width: 'auto', padding: '8px 12px', fontSize: '14px' }),
          }, m.label))));
    }

    // 「加入食物庫」：已經是庫裡的東西就不要再加一次（裁決 C 的另一面——
    // 那會多出一筆同名的，而分層與使用次數會被切成兩半）。
    function libraryBlock(item) {
      const live = item.foodId ? foods.find((f) => f.id === item.foodId) : null;
      const wrap = E('div', { dataset: { testid: 'edit-to-library' } },
        editDivider(),
        sectionLabel('加入食物庫'));

      if (live) {
        wrap.appendChild(editNote(
          `這一筆就是食物庫裡的「${live.name}」，不用再加一次。` +
          '要改它的數字請到「打食物」那一屏編輯。'));
        return wrap;
      }

      const allowed = allowedBasis(item);
      if (!editBasis || !allowed.includes(editBasis)) editBasis = allowed[0];

      wrap.appendChild(editNote(allowed.length > 1
        ? `把這一筆（${n0(item.amount)} ${unitWord(item)}）存成一樣新食物。要存成哪一種：`
        : `把這一筆存成一樣新食物。用「${unitWord(item)}」記的東西不知道一份幾克，` +
          '所以只能存成「每份」。'));

      if (allowed.length > 1) {
        wrap.appendChild(E('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' } },
          basisChoice('per100g', '每 100 公克'),
          basisChoice('perServing', `每份（這次的 ${n0(item.amount)} ${unitWord(item)} 算一份）`)));
      }

      wrap.appendChild(E('button', {
        type: 'button',
        dataset: { testid: 'to-library' },
        onclick: addItemToLibrary,
        style: solidBtn(),
      }, '加入食物庫'));
      return wrap;
    }

    function basisChoice(basis, label) {
      const on = editBasis === basis;
      return E('button', {
        type: 'button',
        'aria-pressed': on ? 'true' : 'false',
        dataset: { testid: 'basis-' + basis },
        onclick: () => { editBasis = basis; render(); },
        style: on
          ? solidBtn({ width: 'auto', padding: '8px 12px', fontSize: '14px' })
          : ghostBtn({ width: 'auto', padding: '8px 12px', fontSize: '14px' }),
      }, label);
    }

    function sheet(title, onClose, ...kids) {
      return E('div', {
        dataset: { testid: 'sheet' },
        style: { position: 'fixed', inset: '0', zIndex: '40', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' },
      },
        E('div', { onclick: onClose, style: { position: 'absolute', inset: '0', background: 'rgba(8,9,7,0.72)' } }),
        E('div', { style: { position: 'relative', background: TK.card, borderRadius: '24px 24px 0 0', maxHeight: '80%', overflow: 'auto' } },
          E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '14px 18px 10px', borderBottom: `1px solid ${TK.line}` } },
            E('div', { style: { fontSize: '17px', fontWeight: '700', letterSpacing: '1px' } }, title),
            E('button', { type: 'button', onclick: onClose, style: ghostBtn({ width: 'auto', padding: '4px 10px', background: 'transparent', boxShadow: 'none', color: TK.ink62, fontSize: '14px' }) }, '關閉')),
          E('div', { style: { padding: '14px 18px 22px' } }, ...kids)));
    }

    // ---------- 飲水 ----------
    function waterBlock() {
      // 目標留空就只顯示喝了多少，不補一個預設值：需要限水的人看到 2000 會喝錯。
      const target = Number(profileOn(ctx.profile, day).waterTargetMl) || 0;
      const got = day.waterMl || 0;
      const pct = Math.min(100, target > 0 ? got / target * 100 : 0);
      // 直接改總量，手指移開就存。清空等於 0。
      const saveWater = () => {
        const v = Number(input.value.trim());
        const now = day.waterMl || 0;   // 打字的時候，前一下 ＋250 可能剛存好
        // 打了「-」「1e」這種不是數字的，瀏覽器給的是空字串，不能當成清空。
        if (input.validity.badInput || !Number.isFinite(v) || v < 0 || v > WATER_MAX) {
          toast(`喝水請填 0 到 ${n0(WATER_MAX)} 之間的數字`, 'alert');
          input.value = String(now);
          return;
        }
        if (waiting || Math.round(v) !== now) persist((d) => { d.waterMl = Math.round(v); });
      };
      const input = E('input', {
        type: 'number', inputmode: 'numeric', min: '0', step: '10', value: String(got),
        dataset: { testid: 'water-input' }, 'aria-label': '今天喝了多少 ml',
        onchange: saveWater,
        onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); } },
        style: sunkInput({ width: '96px', minHeight: '44px', fontFamily: MONO, fontSize: '17px', padding: '9px 10px', textAlign: 'right' }),
      });
      return E('div', { style: card() },
        E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
          E('span', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            input,
            E('span', { dataset: { testid: 'water-readout' }, style: { fontFamily: MONO, fontSize: '16px' } }, target ? `/ ${n0(target)} ml` : 'ml')),
          E('span', { style: { fontSize: '13px', color: target && got >= target ? TK.ink70 : TK.ink62 } },
            !target ? noGoalText(ctx.profile) : got >= target ? '已達標' : `還差 ${n0(target - got)} ml`)),
        !target ? null : E('div', { style: { height: '12px', background: TK.cardSunk, marginTop: '10px', borderRadius: '999px', boxShadow: SUNK } },
          E('div', { style: { height: '12px', width: `${pct}%`, background: TK.accent, borderRadius: '999px' } })),
        E('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
          ...WATER_STEPS.map((ml) => E('button', {
            type: 'button',
            dataset: { testid: `water-plus-${ml}` },
            // iPhone 按按鈕時輸入框不會自己離開，先讓它把打好的數字存起來。
            onclick: () => { input.blur(); persist((d) => { d.waterMl = (d.waterMl || 0) + ml; }); },
            style: Object.assign(ghostBtn(), { fontSize: '15px', padding: '11px 0', minHeight: '44px' }),
          }, `＋${ml}`))));
    }

    // ---------- 生理期 ----------
    function periodBlock() {
      const box = E('input', {
        type: 'checkbox', id: 'today-period', dataset: { testid: 'period' },
        checked: day.period ? 'checked' : null,
        onchange: (ev) => persist((d) => { d.period = !!ev.target.checked; }),
        style: { width: '20px', height: '20px', accentColor: TK.ink, margin: '0' },
      });
      if (day.period) box.checked = true;
      return E('div', { style: card({ padding: '6px 16px' }) },
        E('label', { for: 'today-period', style: { display: 'flex', alignItems: 'center', gap: '10px', minHeight: '44px', fontSize: '15px', cursor: 'pointer' } },
          box, isToday() ? '今天是生理期' : '這一天是生理期'));
    }

    // ---------- 運動 ----------
    function exerciseBlock(ceil, noCeiling) {
      const cardio = day.cardioKcal;
      const box = E('input', {
        type: 'checkbox',
        id: 'today-resistance',
        dataset: { testid: 'resistance' },
        checked: day.didResistance ? 'checked' : null,
        onchange: (ev) => persist((d) => { d.didResistance = !!ev.target.checked; }),
        style: { width: '20px', height: '20px', accentColor: TK.ink, margin: '0' },
      });
      if (day.didResistance) box.checked = true;

      // 打字不寫入，按「存」才寫入——不然在手機上打完收鍵盤，根本不知道存了沒。
      const saveCardio = () => {
        if (input.validity.badInput) { toast('有氧消耗要填數字', 'alert'); return; }
        const raw = input.value.trim();
        const saved = (ok) => { if (ok && cardioDraft === raw) cardioDraft = null; };
        if (raw === '') {
          persist((d) => { d.cardioKcal = null; }).then(saved);
          toast(noCeiling ? '有氧消耗已清掉' : '有氧消耗已清掉，今日上限回到基礎值', 'info');
          return;
        }
        const v = Number(raw);
        if (!Number.isFinite(v) || v < 0) { toast('有氧消耗要填 0 以上的數字', 'alert'); return; }
        persist((d) => { d.cardioKcal = v; }).then(saved);
        toast(`有氧 ${n0(v)} kcal 已存${noCeiling ? '' : `，今日上限加回一半 ${n0(v * CARDIO_REFUND)}`}`, 'ok');
      };

      const input = E('input', {
        type: 'number',
        inputmode: 'numeric',
        min: '0',
        step: '10',
        placeholder: '0',
        value: cardioDraft !== null ? cardioDraft : cardio == null ? '' : String(cardio),
        // 打了不是數字的，瀏覽器給的是空字串，記下來會變成「清掉」
        oninput: () => { cardioDraft = input.validity.badInput ? null : input.value.trim(); },
        dataset: { testid: 'cardio-input' },
        'aria-label': '有氧消耗 kcal',
        onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveCardio(); } },
        style: sunkInput({
          width: '84px', fontFamily: MONO, fontSize: '17px', padding: '9px 10px', textAlign: 'right',
        }),
      });

      return E('div', { style: card() },
        E('label', { for: 'today-resistance', style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '2px 0 12px', cursor: 'pointer', fontSize: '15px' } },
          box, E('span', {}, '今日有重訓')),
        E('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
          E('span', { style: { fontSize: '15px' } }, '有氧消耗'),
          input,
          E('span', { style: { fontFamily: MONO, fontSize: '14px', color: TK.ink62 } }, 'kcal'),
          E('button', {
            type: 'button',
            dataset: { testid: 'cardio-save' },
            onclick: saveCardio,
            style: solidBtn({ width: 'auto', padding: '8px 14px', fontSize: '14px' }),
          }, '存')),
        E('div', { style: { fontSize: '12px', color: TK.ink62, marginTop: '8px', lineHeight: '1.6' } }, '填機台顯示的數字'),
        noCeiling ? null : E('div', {
          dataset: { testid: 'ceiling-explain' },
          style: { fontSize: '14px', color: ceil.cardio ? TK.ink : TK.ink62, marginTop: '6px', lineHeight: '1.6' },
        }, ceil.cardio
          ? `今日熱量上限 ${n0(ceil.ceiling)} ＝ 基礎 ${n0(ceil.base)} ＋ 有氧 ${n0(ceil.cardio)} 的一半 ${n0(ceil.refund)}`
          : `今日熱量上限 ${n0(ceil.ceiling)}，沒有有氧可以加回`));
    }

    function footer() {
      return E('div', { style: { padding: '8px 18px 30px' } },
        E('button', {
          type: 'button',
          dataset: { testid: 'go-add' },
          onclick: () => ctx.navigate('add', { date: ctx.date }),
          style: solidBtn(),
        }, '打一樣食物'));
    }

    function sectionLabel(text) {
      return E('div', { style: sectionLabelStyle() }, text);
    }

    render();
    loadRecap();

    return function unmount() {
      alive = false;
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      container.removeEventListener('focusin', onType);
      container.removeEventListener('input', onType);
      container.removeEventListener('focusout', onLeave);
      clearTimeout(lift);
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
      clear(container);
    };
  },
};

async function latestWeight(store, date) {
  const list = await store.listMetrics(addDays(date, -400), date);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i] && list[i].weightKg != null) return list[i];
  }
  return null;
}
