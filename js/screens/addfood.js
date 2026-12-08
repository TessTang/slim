// 打食物 · 搜尋、份量、加進去之前先看會不會超。
// 契約：.claude/architecture.md §2 store、§3 nutrition、§4 ui、§5 畫面、§6 克數輸入。
import { MEALS, newId } from '../schema.js';
import {
  scaleFood, dayTotals, mealTotals, kcalCeiling, todayKey, addDays,
  defaultPortion, portionAsDefault,
} from '../nutrition.js';
import { el, clear, fmt, gauge, numberStepper, toast } from '../ui.js';
import { TK, SANS, MONO, COND } from '../tokens.js';

const SOURCE_OPTIONS = [
  { key: 'label', label: '營養標示' },
  { key: 'ai', label: 'AI 估算' },
  { key: 'manual', label: '手動輸入' },
];
const GRAM_STEP = 50;

const E = el;

const n1 = (v) => fmt.num(v, 1);
const n0 = (v) => fmt.num(v, 0);

function basisLabel(food) {
  return food.basis === 'per100g' ? '每 100 g' : `每${food.servingLabel || '份'}`;
}

function unitWord(food, unit) {
  if (unit === 'g') return 'g';
  return food.servingLabel || '份';
}

function guessMeal(hour) {
  if (hour < 10) return 'breakfast';
  if (hour < 15) return 'lunch';
  if (hour < 21) return 'dinner';
  return 'snack';
}

export default {
  id: 'add',
  label: '打食物',

  async mount(container, ctx) {
    const today = todayKey(ctx.profile, new Date());
    let foods = await ctx.store.listFoods();
    let query = '';
    let hits = rank(foods, query);
    let highlight = hits.length ? 0 : -1;
    // 一次可以選好幾樣（早餐＝優酪乳 95 ml ＋ 奇芽籽 10 g ＋ 藍莓 50 g）。
    // basket 的每一列各自有份量與單位，餐次與日期是整批一次決定。
    let basket = [];            // [{ foodId, food, amount, unit }]
    let meal = MEALS.some((m) => m.key === ctx.params.meal) ? ctx.params.meal : guessMeal(new Date().getHours());
    let date = ctx.params.date || ctx.date || today;
    let targetDay = await ctx.store.getDay(date);
    let mode = 'pick';          // 'pick' | 'new' | 'edit'
    let editing = null;         // mode === 'edit' 時，正在編輯的那樣食物
    let alive = true;

    // 穩定節點：搜尋輸入框不隨每次打字重建，否則焦點與游標會掉。
    const root = E('div', { style: { background: TK.paper, color: TK.ink, fontFamily: SANS, minHeight: '100%' } });
    const headEl = E('div', {});
    const searchEl = E('div', {});
    const resultsEl = E('div', { dataset: { testid: 'results' }, style: { borderTop: `1px solid ${TK.lineStrong}`, maxHeight: '38vh', overflowY: 'auto' } });
    const detailEl = E('div', { dataset: { testid: 'detail' } });
    const newFoodEl = E('div', { dataset: { testid: 'newfood' } });
    root.append(headEl, searchEl, resultsEl, detailEl, newFoodEl);
    container.appendChild(root);

    const input = E('input', {
      type: 'search',
      dataset: { testid: 'search' },
      placeholder: '打名稱就出，例如 饅',
      'aria-label': '搜尋食物',
      autocomplete: 'off',
      style: {
        flex: '1', minWidth: '0', background: 'transparent', border: 'none', outline: 'none',
        color: TK.ink, fontFamily: SANS, fontSize: '20px', fontWeight: '700', padding: '0',
      },
    });

    input.addEventListener('input', () => {
      query = input.value;
      hits = rank(foods, query);
      highlight = hits.length ? 0 : -1;
      renderResults();
    });

    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (!hits.length) return;
        ev.preventDefault();
        const dir = ev.key === 'ArrowDown' ? 1 : -1;
        highlight = (highlight + dir + hits.length) % hits.length;
        renderResults();
        return;
      }
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (highlight >= 0 && hits[highlight]) toggle(hits[highlight]);
      }
    });

    function rank(list, q) {
      const needle = q.trim().toLowerCase();
      return list
        .filter((f) => {
          if (!needle) return true;
          return (f.name || '').toLowerCase().includes(needle)
            || (f.brand || '').toLowerCase().includes(needle);
        })
        .slice()
        .sort((a, b) => (b.useCount || 0) - (a.useCount || 0) || (a.name || '').localeCompare(b.name || '', 'zh-Hant'));
    }

    const lineOf = (id) => basket.find((b) => b.foodId === id) || null;

    // 點一列＝加進這一餐／再點一次＝拿掉。份量先帶那樣食物自己的預設。
    function toggle(food) {
      const hit = lineOf(food.id);
      if (hit) basket = basket.filter((b) => b.foodId !== food.id);
      else basket = basket.concat([{ foodId: food.id, food, ...defaultPortion(food) }]);
      renderResults();
      renderDetail();
    }

    // 從別處（新增、編輯完）回來時，確保它在籃子裡且份量重新取預設。
    function choose(food) {
      basket = basket.filter((b) => b.foodId !== food.id)
        .concat([{ foodId: food.id, food, ...defaultPortion(food) }]);
      renderResults();
      renderDetail();
    }

    // ---------- 頂部與搜尋 ----------
    function renderHead() {
      clear(headEl);
      const quick = [
        { label: '今天', value: today },
        { label: '昨天', value: addDays(today, -1) },
        { label: '前天', value: addDays(today, -2) },
      ];
      headEl.append(
        E('div', {
          style: {
            padding: '10px 18px 12px', borderBottom: `1px solid ${TK.line}`,
            display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px',
          },
        },
          E('div', {},
            E('div', { style: { fontSize: '19px', fontWeight: '700', letterSpacing: '0.5px' } }, '打食物'),
            E('div', { style: { fontSize: '13px', color: TK.ink62 } }, '打字即出，依使用次數排序')),
          E('div', { dataset: { testid: 'date-shown' }, style: { fontFamily: MONO, fontSize: '14px', color: date === today ? TK.ink70 : TK.accentInk, textAlign: 'right' } },
            date === today ? `今天 ${fmt.dateShort(date)}` : `補記 ${fmt.dateShort(date)}`)),
        E('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '12px 18px 0', flexWrap: 'wrap' } },
          E('span', { style: { fontSize: '13px', color: TK.ink62, letterSpacing: '2px' } }, '記到'),
          ...quick.map((q) => E('button', {
            type: 'button',
            dataset: { testid: `date-${q.label}` },
            onclick: () => setWorkingDate(q.value),
            style: chip(date === q.value),
          }, q.label)),
          E('input', {
            type: 'date',
            value: date,
            max: today,
            dataset: { testid: 'date-input' },
            'aria-label': '選擇日期',
            onchange: (ev) => { if (ev.target.value) setWorkingDate(ev.target.value); },
            style: {
              background: 'transparent', border: `1px solid ${TK.lineStrong}`, color: TK.ink70,
              fontFamily: MONO, fontSize: '13px', padding: '6px 8px', colorScheme: 'dark',
              borderRadius: '0', minWidth: '0', flex: '1',
            },
          })));
    }

    async function setWorkingDate(next) {
      date = next;
      targetDay = await ctx.store.getDay(date);
      if (!alive) return;
      renderHead();
      syncLive();
    }

    function renderSearch() {
      clear(searchEl);
      searchEl.appendChild(E('div', { style: { padding: '14px 18px 10px' } },
        E('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px', borderBottom: `2px solid ${TK.ink}`, paddingBottom: '7px' } },
          E('span', { style: { fontSize: '13px', color: TK.ink62, letterSpacing: '2px', flex: '0 0 auto' } }, '搜尋'),
          input)));
    }

    function renderResults() {
      clear(resultsEl);
      if (!hits.length) {
        resultsEl.appendChild(E('div', { style: { padding: '14px 18px', fontSize: '14px', color: TK.ink62 } },
          query.trim() ? `食物庫沒有「${query.trim()}」，往下可以新增一筆。` : '食物庫還是空的，往下可以新增一筆。'));
        return;
      }
      hits.forEach((f, i) => {
        const on = !!lineOf(f.id);
        const lit = i === highlight;
        // 名稱與營養摘要分成上下兩行。擠在同一條 flex 上的話，390 寬的手機會把
        // 名稱壓成一行一個字的直書（2026-12-08 實測 nameW=30px）。
        const row = E('div', {
          dataset: { testid: `hit-${i}`, foodname: f.name, picked: on ? '1' : '0' },
          onclick: () => toggle(f),
          style: {
            padding: '11px 18px', borderBottom: `1px solid ${TK.lineFaint}`, cursor: 'pointer',
            background: lit || on ? TK.card : 'transparent',
            borderLeft: `3px solid ${on ? TK.ink : (lit ? TK.ink62 : 'transparent')}`,
          },
        },
          E('div', { style: { display: 'flex', alignItems: 'center', gap: '9px' } },
            E('span', {
              'aria-hidden': 'true',
              style: { fontFamily: MONO, fontSize: '15px', color: on ? TK.ink : TK.ink40, flex: '0 0 auto' },
            }, on ? '■' : '□'),
            E('span', {
              dataset: { testid: `hitname-${i}` },
              style: { flex: '1 1 auto', minWidth: '0', fontSize: '15px', fontWeight: on ? '700' : '400', lineHeight: '1.5' },
            }, f.brand ? `${f.brand} · ${f.name}` : f.name),
            E('button', {
              type: 'button',
              dataset: { testid: `edit-${i}` },
              'aria-label': `編輯 ${f.name}`,
              onclick: (ev) => { ev.stopPropagation(); openEditor(f); },
              style: {
                border: `1px solid ${TK.lineStrong}`, background: 'transparent', color: TK.ink70,
                fontFamily: SANS, fontSize: '12px', padding: '5px 8px', cursor: 'pointer', flex: '0 0 auto',
              },
            }, '編輯')),
          E('div', {
            style: {
              fontFamily: MONO, fontSize: '13px', color: TK.ink70, marginTop: '5px',
              paddingLeft: '24px', lineHeight: '1.6',
            },
          }, `${basisLabel(f)} ${n0(f.kcal)} kcal · 蛋白 ${n1(f.protein)} g · 用過 ${n0(f.useCount || 0)} 次`));
        resultsEl.appendChild(row);
      });
      // 不用 scrollIntoView，自己把高亮列拉進可視範圍。
      const lit = resultsEl.children[highlight];
      if (lit) {
        const top = lit.offsetTop;
        const bottom = top + lit.offsetHeight;
        if (top < resultsEl.scrollTop) resultsEl.scrollTop = top;
        else if (bottom > resultsEl.scrollTop + resultsEl.clientHeight) resultsEl.scrollTop = bottom - resultsEl.clientHeight;
      }
    }

    // ---------- 選定之後 ----------
    const liveEl = E('div', { dataset: { testid: 'live' }, style: { padding: '0 18px' } });
    const previewEl = E('div', { dataset: { testid: 'preview' } });
    const hintEl = E('div', { dataset: { testid: 'hint' }, style: { padding: '10px 18px 0', fontSize: '14px', lineHeight: '1.6' } });
    const submitEl = E('button', { type: 'button', dataset: { testid: 'submit' }, onclick: submit, style: solidBtn() }, '加進去');

    function renderDetail() {
      clear(detailEl);
      if (!basket.length) {
        detailEl.appendChild(E('div', { dataset: { testid: 'basket-empty' }, style: { padding: '16px 18px', fontSize: '14px', color: TK.ink62, borderTop: `1px solid ${TK.lineStrong}`, lineHeight: '1.7' } },
          '上面的清單點一下就會進到這一餐，想加幾樣就點幾樣。再點一次是取消。'));
        return;
      }

      const rows = E('div', { dataset: { testid: 'basket' } });
      basket.forEach((line, idx) => rows.appendChild(basketRow(line, idx)));

      detailEl.append(
        sectionLabel(`這一餐（${basket.length} 樣）`, true),
        rows,
        sectionLabel('合計', false),
        liveEl,
        sectionLabel('餐次', false),
        mealPicker(),
        sectionLabel('加進去之後', true),
        previewEl,
        hintEl,
        E('div', { style: { padding: '16px 18px 28px' } }, submitEl));
      syncLive();
    }

    const tidyNum = (v) => String(Math.round(Number(v) * 10) / 10);

    function defaultBtnText(line) {
      return `把 ${tidyNum(line.amount)} ${unitWord(line.food, line.unit)} 設成這樣東西的預設`;
    }

    // 籃子裡的一列：名稱、單位、份量、把這次的份量設成預設、移除。
    function basketRow(line, idx) {
      const f = line.food;
      const canSwitchUnit = Number.isFinite(f.servingGrams) && f.servingGrams > 0;
      const lineLive = E('div', {
        dataset: { testid: `line-live-${idx}` },
        style: { fontFamily: MONO, fontSize: '13px', color: TK.ink70, marginTop: '7px' },
      });
      line.liveEl = lineLive;

      const unitSwitch = canSwitchUnit
        ? E('div', { style: { display: 'flex', gap: '8px' } },
            ...[{ u: 'serving', t: f.servingLabel || '份' }, { u: 'g', t: '公克' }].map((o) => E('button', {
              type: 'button',
              dataset: { testid: `unit-${idx}-${o.u}` },
              onclick: () => {
                if (line.unit === o.u) return;
                // 換單位不改「吃了多少」，只換表示法。
                line.amount = o.u === 'g'
                  ? Math.round(line.amount * f.servingGrams)
                  : Math.max(1, Math.round(line.amount / f.servingGrams));
                line.unit = o.u;
                renderDetail();
              },
              style: chip(line.unit === o.u),
            }, `按${o.t}算`)))
        : null;

      const stepper = numberStepper({
        value: line.amount,
        step: line.unit === 'g' ? GRAM_STEP : 1,
        min: 0,
        unit: unitWord(f, line.unit),
        onChange: (v) => { line.amount = v; syncLive(); },
      });

      // 字樣要跟著份量走，不然按鈕會說一個數字、做另一個數字。syncLive 負責刷新。
      const defBtn = E('button', {
        type: 'button',
        dataset: { testid: `setdefault-${idx}` },
        onclick: () => saveAsDefault(line),
        style: {
          marginTop: '9px', border: `1px solid ${TK.lineStrong}`, background: 'transparent', color: TK.ink70,
          fontFamily: SANS, fontSize: '12px', padding: '6px 9px', cursor: 'pointer',
        },
      }, defaultBtnText(line));
      line.defBtn = defBtn;

      return E('div', {
        dataset: { testid: `basket-${idx}`, foodname: f.name },
        style: { padding: '13px 18px', borderBottom: `1px solid ${TK.lineFaint}` },
      },
        E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px', marginBottom: '9px' } },
          E('span', { style: { fontSize: '15px', fontWeight: '700' } }, f.brand ? `${f.brand} · ${f.name}` : f.name),
          E('button', {
            type: 'button',
            dataset: { testid: `drop-${idx}` },
            'aria-label': `把 ${f.name} 從這一餐拿掉`,
            onclick: () => { basket = basket.filter((b) => b.foodId !== line.foodId); renderResults(); renderDetail(); },
            style: { border: 'none', background: 'transparent', color: TK.ink62, fontFamily: SANS, fontSize: '13px', cursor: 'pointer', padding: '2px 0' },
          }, '移除')),
        ...(unitSwitch ? [unitSwitch, E('div', { style: { height: '9px' } })] : []),
        stepper,
        lineLive,
        defBtn);
    }

    // 「我每天奇芽籽都 10 g」——按一下就寫回食物庫，下次選它直接帶 10 g。
    async function saveAsDefault(line) {
      let patch;
      try {
        patch = portionAsDefault(line.amount, line.unit);
      } catch (err) {
        toast(err.message || '份量不對，沒有存成預設', 'error');
        return;
      }
      const saved = await ctx.store.upsertFood({ ...line.food, ...patch });
      foods = await ctx.store.listFoods();
      if (!alive) return;
      line.food = foods.find((f) => f.id === saved.id) || saved;
      hits = rank(foods, query);
      renderResults();
      renderDetail();
      toast(`${saved.name} 以後預設 ${tidyNum(line.amount)} ${unitWord(saved, line.unit)}`, 'info');
    }

    function mealPicker() {
      return E('div', { style: { padding: '0 18px', display: 'flex', gap: '8px' } },
        ...MEALS.map((m) => E('button', {
          type: 'button',
          dataset: { testid: `meal-${m.key}` },
          onclick: () => { meal = m.key; renderDetail(); },
          style: Object.assign(chip(meal === m.key), { flex: '1', padding: '10px 0' }),
        }, m.label)));
    }

    // 把籃子換算成「要寫進去的那幾筆」。任何一列換算不出來就整批擋下，
    // 不要讓一餐只寫進去一半。
    function entries() {
      return basket.map((line) => {
        try {
          if (!(line.amount > 0)) return { line, error: '份量要大於 0' };
          const r = scaleFood(line.food, line.amount, line.unit);
          return { line, r };
        } catch (err) {
          return { line, error: err.message || '無法換算' };
        }
      });
    }

    function syncLive() {
      const list = entries();
      const bad = list.filter((e) => e.error);
      clear(liveEl);
      clear(previewEl);
      clear(hintEl);

      list.forEach((e) => {
        if (e.line.defBtn) e.line.defBtn.textContent = defaultBtnText(e.line);
        if (!e.line.liveEl) return;
        clear(e.line.liveEl);
        e.line.liveEl.style.color = e.error ? TK.alert : TK.ink70;
        e.line.liveEl.textContent = e.error
          ? e.error
          : `${n0(e.r.kcal)} kcal · 蛋白 ${n1(e.r.protein)} g · 脂肪 ${n1(e.r.fat)} g · 碳水 ${n1(e.r.carb)} g`;
      });

      if (bad.length) {
        liveEl.appendChild(E('div', { dataset: { testid: 'basket-error' }, style: { fontSize: '14px', color: TK.alert, padding: '4px 0', lineHeight: '1.6' } },
          `${bad.map((e) => e.line.food.name).join('、')}：${bad[0].error}。修好才能整餐加進去。`));
        submitEl.disabled = true;
        submitEl.style.opacity = '0.45';
        submitEl.textContent = '加進去';
        return;
      }
      submitEl.disabled = false;
      submitEl.style.opacity = '1';
      submitEl.textContent = `把這 ${basket.length} 樣加進去`;

      const sum = mealTotals(list.map((e) => e.r));
      liveEl.appendChild(E('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' } },
        E('span', { dataset: { testid: 'live-kcal' }, style: { fontFamily: COND, fontSize: '40px', fontWeight: '700', lineHeight: '1', color: TK.accentInk } }, n0(sum.kcal)),
        E('span', { style: { fontFamily: MONO, fontSize: '14px', color: TK.ink62 } }, 'kcal')));
      liveEl.appendChild(E('div', { dataset: { testid: 'live-macros' }, style: { fontFamily: MONO, fontSize: '14px', color: TK.ink70, marginTop: '6px' } },
        `蛋白 ${n1(sum.protein)} g · 脂肪 ${n1(sum.fat)} g · 碳水 ${n1(sum.carb)} g${sum.sodium == null ? '' : ` · 鈉 ${n0(sum.sodium)} mg`}`));

      const before = dayTotals(targetDay);
      const ceil = kcalCeiling(ctx.profile, targetDay);
      const afterK = before.kcal + sum.kcal;
      const afterP = before.protein + sum.protein;

      // 數字在上、量柱在下：會不會超是不用捲動就該答得出來的事。
      previewEl.append(
        E('div', { style: { padding: '0 18px' } },
          deltaRow('熱量', `${n0(before.kcal)} → ${n0(afterK)} / ${n0(ceil.ceiling)}`, afterK > ceil.ceiling ? TK.alert : TK.accentInk, 'delta-kcal'),
          deltaRow('蛋白', `${n1(before.protein)} → ${n1(afterP)} / ${n0(ctx.profile.proteinTargetG)} g`, TK.ink, 'delta-protein')),
        E('div', { style: { display: 'flex', justifyContent: 'center', gap: '18px', padding: '10px 18px 0' } },
          E('div', { style: { width: '96px' } }, gauge({ kind: 'ceiling', value: afterK, target: ceil.ceiling, unit: 'kcal', label: 'kcal', height: 132, compact: true })),
          E('div', { style: { width: '1px', background: TK.line, margin: '6px 0 40px' } }),
          E('div', { style: { width: '96px' } }, gauge({ kind: 'floor', value: afterP, target: ctx.profile.proteinTargetG, unit: 'g', label: '蛋白 g', height: 132, compact: true }))));

      const over = afterK - ceil.ceiling;
      const pGap = ctx.profile.proteinTargetG - afterP;
      hintEl.style.color = over > 0 ? TK.alert : TK.ink70;
      hintEl.textContent = over > 0
        ? `這一餐會讓熱量超出上限 ${n0(over)} kcal${pGap > 0 ? `，而且蛋白還差 ${n1(pGap)} g。` : '，但蛋白會填滿。'}`
        : `兩軌都在範圍內，吃完還剩 ${n0(-over)} kcal 額度${pGap > 0 ? `，蛋白還差 ${n1(pGap)} g。` : '，蛋白已填滿。'}`;
    }

    function deltaRow(k, v, tone, testid) {
      return E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '9px 0', borderBottom: `1px solid ${TK.lineFaint}` } },
        E('span', { style: { fontSize: '14px', color: TK.ink70 } }, k),
        E('span', { dataset: { testid }, style: { fontFamily: MONO, fontSize: '15px', color: tone } }, v));
    }

    // 一次寫入一整餐：全部換算完才動資料，中途有錯就一筆都不寫。
    async function submit() {
      const list = entries();
      if (!list.length) { toast('先點幾樣食物', 'error'); return; }
      const bad = list.find((e) => e.error);
      if (bad) { toast(`${bad.line.food.name}：${bad.error}`, 'error'); return; }

      const now = new Date().toISOString();
      const items = list.map((e) => ({
        id: newId('item'),
        foodId: e.line.food.id,
        name: e.line.food.name,
        amount: e.line.amount,
        unit: e.line.unit,
        servingLabel: e.line.unit === 'serving' ? (e.line.food.servingLabel || null) : null,
        kcal: e.r.kcal,
        protein: e.r.protein,
        fat: e.r.fat,
        carb: e.r.carb,
        sodium: e.r.sodium == null ? null : e.r.sodium,
        source: e.line.food.source,
        addedAt: now,
      }));

      const fresh = await ctx.store.getDay(date);
      fresh.meals[meal] = (fresh.meals[meal] || []).concat(items);
      fresh.updatedAt = now;
      await ctx.store.setDay(date, fresh);
      for (const e of list) await ctx.store.bumpFoodUse(e.line.food.id);

      const mealLabel = (MEALS.find((m) => m.key === meal) || {}).label || '';
      const names = items.map((it) => it.name);
      toast(`${fmt.dateShort(date)} ${mealLabel} 已加入 ${names.length > 2 ? (names.length + ' 樣') : names.join('、')}`, 'info');
      if (date !== ctx.date) ctx.setDate(date);
      ctx.navigate('today', { date });
    }

    // ---------- 新增／編輯一筆食物 ----------
    // 兩件事共用同一張表：新增是空白的，編輯是把既有食物填進去。
    // 編輯存在的意義就是「預設份量」——她要的是「選奇芽籽就直接帶 10 g」。
    function openEditor(food) {
      mode = 'edit';
      editing = food;
      renderNewFood();
      newFoodEl.scrollIntoView({ block: 'start' });
    }

    function draftFrom(food) {
      const blank = (v) => (v == null ? '' : String(v));
      if (!food) {
        return {
          name: query.trim(), brand: '', basis: 'per100g', servingLabel: '', servingGrams: '',
          kcal: '', protein: '', fat: '', carb: '', sodium: '', defaultAmount: '',
          defaultUnit: 'g', source: 'label',
        };
      }
      return {
        name: blank(food.name), brand: blank(food.brand), basis: food.basis,
        servingLabel: blank(food.servingLabel), servingGrams: blank(food.servingGrams),
        kcal: blank(food.kcal), protein: blank(food.protein), fat: blank(food.fat),
        carb: blank(food.carb), sodium: blank(food.sodium),
        defaultAmount: blank(food.defaultAmount),
        defaultUnit: food.defaultUnit === 'g' ? 'g' : 'serving',
        source: food.source,
      };
    }

    function renderNewFood() {
      clear(newFoodEl);
      if (mode === 'pick') {
        newFoodEl.appendChild(E('div', { style: { padding: '0 18px 28px' } },
          E('button', {
            type: 'button',
            dataset: { testid: 'open-new' },
            onclick: () => { mode = 'new'; editing = null; renderNewFood(); },
            style: ghostBtn(),
          }, '新增一筆食物')));
        return;
      }

      const isEdit = mode === 'edit' && !!editing;
      const draft = draftFrom(isEdit ? editing : null);

      const field = (key, label, opts) => {
        const i2 = E('input', {
          type: opts && opts.number ? 'number' : 'text',
          inputmode: opts && opts.number ? 'decimal' : null,
          value: draft[key],
          dataset: { testid: `nf-${key}` },
          'aria-label': label,
          oninput: (ev) => { draft[key] = ev.target.value; if (opts && opts.onInput) opts.onInput(); },
          style: {
            width: '100%', background: 'transparent', border: `1px solid ${TK.lineStrong}`, color: TK.ink,
            fontFamily: opts && opts.number ? MONO : SANS, fontSize: '15px', padding: '9px 10px',
          },
        });
        return E('label', { style: { display: 'block', marginBottom: '10px' } },
          E('span', { style: { display: 'block', fontSize: '12px', color: TK.ink62, marginBottom: '4px', letterSpacing: '1px' } }, label),
          i2);
      };

      // 預設份量要連單位一起記。知道「一份幾克」時才給選，不然換算不出來。
      const defUnitRow = E('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } });
      const paintDefUnit = () => {
        clear(defUnitRow);
        const grams = Number(draft.servingGrams);
        const canChoose = Number.isFinite(grams) && grams > 0;
        if (!canChoose) {
          draft.defaultUnit = draft.basis === 'perServing' ? 'serving' : 'g';
          defUnitRow.appendChild(E('div', { style: { fontSize: '12px', color: TK.ink62, lineHeight: '1.7' } },
            draft.basis === 'perServing'
              ? '這樣東西沒填「一份幾克」，所以預設份量只能用份算。'
              : '預設份量用克（或毫升）算。'));
          return;
        }
        [{ u: 'g', t: '公克' }, { u: 'serving', t: draft.servingLabel.trim() || '份' }].forEach((o) => {
          defUnitRow.appendChild(E('button', {
            type: 'button',
            dataset: { testid: `nf-defunit-${o.u}` },
            onclick: () => { draft.defaultUnit = o.u; paintDefUnit(); },
            style: Object.assign(chip(draft.defaultUnit === o.u), { flex: '1', padding: '10px 0' }),
          }, `預設按${o.t}算`));
        });
      };

      const basisRow = E('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } });
      const servingWrap = E('div', {});
      const paintBasis = () => {
        clear(basisRow);
        [{ k: 'per100g', t: '每 100 g' }, { k: 'perServing', t: '每一份' }].forEach((o) => {
          basisRow.appendChild(E('button', {
            type: 'button',
            dataset: { testid: `nf-basis-${o.k}` },
            onclick: () => { draft.basis = o.k; paintBasis(); paintDefUnit(); },
            style: Object.assign(chip(draft.basis === o.k), { flex: '1', padding: '10px 0' }),
          }, o.t));
        });
        clear(servingWrap);
        if (draft.basis === 'perServing') {
          servingWrap.append(
            field('servingLabel', '一份叫什麼（個、顆、ml、份）', { onInput: paintDefUnit }),
            field('servingGrams', '一份等於幾克（不知道就留空）', { number: true, onInput: paintDefUnit }));
        } else {
          servingWrap.append(
            field('servingGrams', '一份等於幾克（可空白；填了才能用份算）', { number: true, onInput: paintDefUnit }));
        }
      };
      paintBasis();
      paintDefUnit();

      const sourceRow = E('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } });
      const paintSource = () => {
        clear(sourceRow);
        SOURCE_OPTIONS.forEach((o) => sourceRow.appendChild(E('button', {
          type: 'button',
          dataset: { testid: `nf-source-${o.key}` },
          onclick: () => { draft.source = o.key; paintSource(); },
          style: Object.assign(chip(draft.source === o.key), { flex: '1', padding: '10px 0' }),
        }, o.label)));
      };
      paintSource();

      const errEl = E('div', { dataset: { testid: 'nf-error' }, style: { fontSize: '14px', color: TK.alert, minHeight: '20px', lineHeight: '1.6' } });

      const save = E('button', {
        type: 'button',
        dataset: { testid: 'nf-save' },
        onclick: async () => {
          const num = (v, fallback) => (String(v).trim() === '' ? fallback : Number(v));
          const errors = [];
          if (!draft.name.trim()) errors.push('名稱不能空白');
          ['kcal', 'protein', 'fat', 'carb'].forEach((k) => {
            const v = num(draft[k], NaN);
            if (!Number.isFinite(v) || v < 0) errors.push(`${k} 要填 0 以上的數字`);
          });
          if (draft.basis === 'perServing' && !draft.servingLabel.trim()) errors.push('每一份要填單位名稱');
          const def = num(draft.defaultAmount, NaN);
          if (String(draft.defaultAmount).trim() !== '' && (!Number.isFinite(def) || def <= 0)) {
            errors.push('預設份量要大於 0');
          }
          if (errors.length) { errEl.textContent = errors.join('、'); return; }
          errEl.textContent = '';

          const grams = String(draft.servingGrams).trim() === '' ? null : Number(draft.servingGrams);
          const unitOk = Number.isFinite(grams) && grams > 0;
          const patch = {
            name: draft.name.trim(),
            brand: draft.brand.trim() || null,
            basis: draft.basis,
            servingLabel: draft.basis === 'perServing' ? draft.servingLabel.trim() : (draft.servingLabel.trim() || null),
            servingGrams: grams,
            kcal: num(draft.kcal, 0),
            protein: num(draft.protein, 0),
            fat: num(draft.fat, 0),
            carb: num(draft.carb, 0),
            sodium: String(draft.sodium).trim() === '' ? null : Number(draft.sodium),
            defaultAmount: num(draft.defaultAmount, draft.basis === 'per100g' ? 100 : 1),
            defaultUnit: unitOk ? draft.defaultUnit : (draft.basis === 'perServing' ? 'serving' : 'g'),
            source: draft.source,
            updatedAt: new Date().toISOString(),
          };
          if (isEdit) {
            patch.id = editing.id;
            patch.useCount = editing.useCount || 0;
          } else {
            patch.useCount = 0;
          }

          const saved = await ctx.store.upsertFood(patch);
          foods = await ctx.store.listFoods();
          if (!alive) return;
          const fresh = foods.find((f) => f.id === saved.id) || saved;
          mode = 'pick';
          editing = null;
          query = saved.name;
          input.value = saved.name;
          hits = rank(foods, query);
          highlight = hits.length ? 0 : -1;
          renderNewFood();
          // 編輯過的東西如果正在這一餐裡，份量照它的新預設重新帶一次。
          if (isEdit && lineOf(fresh.id)) {
            basket = basket.map((b) => (b.foodId === fresh.id ? { foodId: fresh.id, food: fresh, ...defaultPortion(fresh) } : b));
            renderResults();
            renderDetail();
          } else if (!isEdit) {
            choose(fresh);
          } else {
            renderResults();
            renderDetail();
          }
          toast(isEdit ? `已更新 ${saved.name}` : `已把 ${saved.name} 存進食物庫`, 'info');
        },
        style: solidBtn(),
      }, isEdit ? '存檔' : '存進食物庫');

      newFoodEl.appendChild(E('div', { dataset: { testid: isEdit ? 'editform' : 'newform' }, style: { borderTop: `1px solid ${TK.lineStrong}`, marginTop: '8px' } },
        sectionLabel(isEdit ? `編輯「${editing.name}」` : '新增一筆食物', false),
        E('div', { style: { padding: '0 18px 28px' } },
          field('name', '名稱'),
          field('brand', '品牌（可空白）'),
          E('div', { style: { fontSize: '12px', color: TK.ink62, marginBottom: '4px', letterSpacing: '1px' } }, '營養素以什麼為單位'),
          basisRow,
          servingWrap,
          field('kcal', '熱量 kcal', { number: true }),
          field('protein', '蛋白 g', { number: true }),
          field('fat', '脂肪 g', { number: true }),
          field('carb', '碳水 g', { number: true }),
          field('sodium', '鈉 mg（可空白）', { number: true }),
          field('defaultAmount', '預設份量（選這樣東西時自動帶的數字）', { number: true }),
          defUnitRow,
          E('div', { style: { fontSize: '12px', color: TK.ink62, marginBottom: '4px', letterSpacing: '1px' } }, '來源'),
          sourceRow,
          errEl,
          E('div', { style: { display: 'flex', gap: '10px', marginTop: '12px' } },
            save,
            E('button', {
              type: 'button',
              dataset: { testid: 'nf-cancel' },
              onclick: () => { mode = 'pick'; editing = null; renderNewFood(); },
              style: ghostBtn(),
            }, '取消')))));
    }

    // ---------- 小零件 ----------
    function sectionLabel(text, ruled) {
      return E('div', {
        style: {
          fontSize: '13px', fontWeight: '700', color: TK.ink70, letterSpacing: '2px',
          padding: '16px 18px 9px', borderTop: ruled ? `1px solid ${TK.lineStrong}` : 'none', marginTop: ruled ? '8px' : '0',
        },
      }, text);
    }

    function chip(on) {
      return {
        border: `1px solid ${on ? TK.ink : TK.lineStrong}`, background: on ? TK.card : 'transparent',
        color: on ? TK.ink : TK.ink70, fontFamily: SANS, fontSize: '14px', fontWeight: on ? '700' : '400',
        padding: '7px 11px', cursor: 'pointer', textAlign: 'center',
      };
    }

    function solidBtn() {
      return {
        display: 'block', width: '100%', border: `1px solid ${TK.ink}`, background: TK.ink, color: TK.paper,
        fontFamily: SANS, fontSize: '15px', fontWeight: '700', padding: '13px 0', letterSpacing: '1px', cursor: 'pointer',
      };
    }

    function ghostBtn() {
      return {
        display: 'block', width: '100%', border: `1px solid ${TK.ink62}`, background: 'transparent', color: TK.ink,
        fontFamily: SANS, fontSize: '15px', fontWeight: '700', padding: '13px 0', letterSpacing: '1px', cursor: 'pointer',
      };
    }

    renderHead();
    renderSearch();
    renderResults();
    renderDetail();
    renderNewFood();

    return function unmount() {
      alive = false;
      clear(container);
    };
  },
};
