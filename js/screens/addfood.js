// 打食物 · 搜尋、份量、加進去之前先看會不會超。
// 契約：.claude/architecture.md §2 store、§3 nutrition、§4 ui、§5 畫面、§6 克數輸入。
import { MEALS, newId } from '../schema.js';
import { scaleFood, dayTotals, kcalCeiling, todayKey, addDays } from '../nutrition.js';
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
    let picked = null;
    let unit = 'g';
    let amount = 0;
    let meal = MEALS.some((m) => m.key === ctx.params.meal) ? ctx.params.meal : guessMeal(new Date().getHours());
    let date = ctx.params.date || ctx.date || today;
    let targetDay = await ctx.store.getDay(date);
    let mode = 'pick';          // 'pick' | 'new'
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
        if (highlight >= 0 && hits[highlight]) choose(hits[highlight]);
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

    function choose(food) {
      picked = food;
      unit = food.basis === 'per100g' ? 'g' : 'serving';
      amount = food.defaultAmount > 0 ? food.defaultAmount : (unit === 'g' ? 100 : 1);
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
        const on = picked && picked.id === f.id;
        const lit = i === highlight;
        const row = E('div', {
          dataset: { testid: `hit-${i}`, foodname: f.name },
          onclick: () => choose(f),
          style: {
            display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px',
            padding: '11px 18px', borderBottom: `1px solid ${TK.lineFaint}`, cursor: 'pointer',
            background: lit || on ? TK.card : 'transparent',
            borderLeft: `3px solid ${on ? TK.ink : (lit ? TK.ink62 : 'transparent')}`,
          },
        },
          E('span', { style: { fontSize: '15px', fontWeight: on ? '700' : '400' } },
            f.brand ? `${f.brand} · ${f.name}` : f.name),
          E('span', { style: { fontFamily: MONO, fontSize: '13px', color: TK.ink70, textAlign: 'right' } },
            `${basisLabel(f)} ${n0(f.kcal)} kcal · 蛋白 ${n1(f.protein)} g · 用過 ${n0(f.useCount || 0)} 次`));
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
      if (!picked) {
        detailEl.appendChild(E('div', { style: { padding: '16px 18px', fontSize: '14px', color: TK.ink62, borderTop: `1px solid ${TK.lineStrong}` } },
          '先選一樣食物，份量與預覽會出現在這裡。'));
        return;
      }
      const canSwitchUnit = picked.basis === 'perServing' && picked.servingGrams > 0;
      const unitSwitch = canSwitchUnit
        ? E('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } },
            ...[{ u: 'serving', t: picked.servingLabel || '份' }, { u: 'g', t: '公克' }].map((o) => E('button', {
              type: 'button',
              dataset: { testid: `unit-${o.u}` },
              onclick: () => {
                if (unit === o.u) return;
                amount = o.u === 'g' ? Math.round(amount * picked.servingGrams) : Math.max(1, Math.round(amount / picked.servingGrams));
                unit = o.u;
                renderDetail();
              },
              style: chip(unit === o.u),
            }, `按${o.t}算`)))
        : null;

      const stepper = numberStepper({
        value: amount,
        step: unit === 'g' ? GRAM_STEP : 1,
        min: 0,
        unit: unitWord(picked, unit),
        onChange: (v) => { amount = v; syncLive(); },
      });

      detailEl.append(
        sectionLabel(unit === 'g' ? '克數' : '份量', true),
        E('div', { style: { padding: '0 18px' } }, ...(unitSwitch ? [unitSwitch] : []), stepper),
        E('div', { style: { padding: '8px 18px 0', fontSize: '12px', color: TK.ink62, lineHeight: '1.6' } },
          unit === 'g'
            ? `左右鈕與方向鍵一次 ${GRAM_STEP} g，按住 Shift 一次 ${GRAM_STEP / 5} g，也可以直接打數字。`
            : '左右鈕與方向鍵一次 1 份，也可以直接打數字。'),
        sectionLabel('這一筆', false),
        liveEl,
        sectionLabel('餐次', false),
        mealPicker(),
        sectionLabel('加進去之後', true),
        previewEl,
        hintEl,
        E('div', { style: { padding: '16px 18px 28px' } }, submitEl));
      syncLive();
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

    function entry() {
      if (!picked) return null;
      try { return scaleFood(picked, amount, unit); } catch (err) { return { error: err.message || '無法換算' }; }
    }

    function syncLive() {
      if (!picked) return;
      const r = entry();
      clear(liveEl);
      clear(previewEl);
      clear(hintEl);

      if (!r || r.error) {
        liveEl.appendChild(E('div', { style: { fontSize: '14px', color: TK.alert, padding: '4px 0' } }, r ? r.error : '無法換算'));
        submitEl.disabled = true;
        submitEl.style.opacity = '0.45';
        return;
      }
      submitEl.disabled = false;
      submitEl.style.opacity = '1';

      liveEl.appendChild(E('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' } },
        E('span', { dataset: { testid: 'live-kcal' }, style: { fontFamily: COND, fontSize: '40px', fontWeight: '700', lineHeight: '1', color: TK.accentInk } }, n0(r.kcal)),
        E('span', { style: { fontFamily: MONO, fontSize: '14px', color: TK.ink62 } }, 'kcal')));
      liveEl.appendChild(E('div', { dataset: { testid: 'live-macros' }, style: { fontFamily: MONO, fontSize: '14px', color: TK.ink70, marginTop: '6px' } },
        `蛋白 ${n1(r.protein)} g · 脂肪 ${n1(r.fat)} g · 碳水 ${n1(r.carb)} g${r.sodium == null ? '' : ` · 鈉 ${n0(r.sodium)} mg`}`));

      const before = dayTotals(targetDay);
      const ceil = kcalCeiling(ctx.profile, targetDay);
      const afterK = before.kcal + r.kcal;
      const afterP = before.protein + r.protein;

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
        ? `這一筆會讓熱量超出上限 ${n0(over)} kcal${pGap > 0 ? `，而且蛋白還差 ${n1(pGap)} g。` : '，但蛋白會填滿。'}`
        : `兩軌都在範圍內，吃完還剩 ${n0(-over)} kcal 額度${pGap > 0 ? `，蛋白還差 ${n1(pGap)} g。` : '，蛋白已填滿。'}`;
    }

    function deltaRow(k, v, tone, testid) {
      return E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '9px 0', borderBottom: `1px solid ${TK.lineFaint}` } },
        E('span', { style: { fontSize: '14px', color: TK.ink70 } }, k),
        E('span', { dataset: { testid }, style: { fontFamily: MONO, fontSize: '15px', color: tone } }, v));
    }

    async function submit() {
      const r = entry();
      if (!picked || !r || r.error) { toast('還不能加，先選食物並填好份量', 'error'); return; }
      if (!(amount > 0)) { toast('份量要大於 0', 'error'); return; }

      const item = {
        id: newId('item'),
        foodId: picked.id,
        name: picked.name,
        amount,
        unit,
        servingLabel: unit === 'serving' ? (picked.servingLabel || null) : null,
        kcal: r.kcal,
        protein: r.protein,
        fat: r.fat,
        carb: r.carb,
        sodium: r.sodium == null ? null : r.sodium,
        source: picked.source,
        addedAt: new Date().toISOString(),
      };

      const fresh = await ctx.store.getDay(date);
      fresh.meals[meal] = (fresh.meals[meal] || []).concat([item]);
      fresh.updatedAt = new Date().toISOString();
      await ctx.store.setDay(date, fresh);
      await ctx.store.bumpFoodUse(picked.id);

      const mealLabel = (MEALS.find((m) => m.key === meal) || {}).label || '';
      toast(`${fmt.dateShort(date)} ${mealLabel} 已加入 ${picked.name}`, 'info');
      if (date !== ctx.date) ctx.setDate(date);
      ctx.navigate('today', { date });
    }

    // ---------- 新增一筆食物 ----------
    function renderNewFood() {
      clear(newFoodEl);
      if (mode === 'pick') {
        newFoodEl.appendChild(E('div', { style: { padding: '0 18px 28px' } },
          E('button', {
            type: 'button',
            dataset: { testid: 'open-new' },
            onclick: () => { mode = 'new'; renderNewFood(); },
            style: ghostBtn(),
          }, '新增一筆食物')));
        return;
      }

      const draft = {
        name: query.trim(), brand: '', basis: 'per100g', servingLabel: '', servingGrams: '',
        kcal: '', protein: '', fat: '', carb: '', sodium: '', defaultAmount: '', source: 'label',
      };

      const field = (key, label, opts) => {
        const i = E('input', {
          type: opts && opts.number ? 'number' : 'text',
          inputmode: opts && opts.number ? 'decimal' : null,
          value: draft[key],
          dataset: { testid: `nf-${key}` },
          'aria-label': label,
          oninput: (ev) => { draft[key] = ev.target.value; },
          style: {
            width: '100%', background: 'transparent', border: `1px solid ${TK.lineStrong}`, color: TK.ink,
            fontFamily: opts && opts.number ? MONO : SANS, fontSize: '15px', padding: '9px 10px',
          },
        });
        return E('label', { style: { display: 'block', marginBottom: '10px' } },
          E('span', { style: { display: 'block', fontSize: '12px', color: TK.ink62, marginBottom: '4px', letterSpacing: '1px' } }, label),
          i);
      };

      const basisRow = E('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } });
      const servingWrap = E('div', {});
      const paintBasis = () => {
        clear(basisRow);
        [{ k: 'per100g', t: '每 100 g' }, { k: 'perServing', t: '每一份' }].forEach((o) => {
          basisRow.appendChild(E('button', {
            type: 'button',
            dataset: { testid: `nf-basis-${o.k}` },
            onclick: () => { draft.basis = o.k; paintBasis(); },
            style: Object.assign(chip(draft.basis === o.k), { flex: '1', padding: '10px 0' }),
          }, o.t));
        });
        clear(servingWrap);
        if (draft.basis === 'perServing') {
          servingWrap.append(
            field('servingLabel', '一份叫什麼（個、顆、ml、份）'),
            field('servingGrams', '一份等於幾克（不知道就留空）', { number: true }));
        }
      };
      paintBasis();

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
          if (errors.length) { errEl.textContent = errors.join('、'); return; }
          errEl.textContent = '';

          const saved = await ctx.store.upsertFood({
            name: draft.name.trim(),
            brand: draft.brand.trim() || null,
            basis: draft.basis,
            servingLabel: draft.basis === 'perServing' ? draft.servingLabel.trim() : null,
            servingGrams: String(draft.servingGrams).trim() === '' ? null : Number(draft.servingGrams),
            kcal: num(draft.kcal, 0),
            protein: num(draft.protein, 0),
            fat: num(draft.fat, 0),
            carb: num(draft.carb, 0),
            sodium: String(draft.sodium).trim() === '' ? null : Number(draft.sodium),
            defaultAmount: num(draft.defaultAmount, draft.basis === 'per100g' ? 100 : 1),
            source: draft.source,
            useCount: 0,
            updatedAt: new Date().toISOString(),
          });
          foods = await ctx.store.listFoods();
          if (!alive) return;
          mode = 'pick';
          query = saved.name;
          input.value = saved.name;
          hits = rank(foods, query);
          highlight = hits.length ? 0 : -1;
          renderNewFood();
          choose(foods.find((f) => f.id === saved.id) || saved);
          toast(`已把 ${saved.name} 存進食物庫`, 'info');
        },
        style: solidBtn(),
      }, '存進食物庫');

      newFoodEl.appendChild(E('div', { style: { borderTop: `1px solid ${TK.lineStrong}`, marginTop: '8px' } },
        sectionLabel('新增一筆食物', false),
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
          field('defaultAmount', '預設份量', { number: true }),
          E('div', { style: { fontSize: '12px', color: TK.ink62, marginBottom: '4px', letterSpacing: '1px' } }, '來源'),
          sourceRow,
          errEl,
          E('div', { style: { display: 'flex', gap: '10px', marginTop: '12px' } },
            save,
            E('button', { type: 'button', onclick: () => { mode = 'pick'; renderNewFood(); }, style: ghostBtn() }, '取消')))));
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
