// 打食物 · 搜尋、份量、加進去之前先看會不會超。
// 契約：.claude/architecture.md §2 store、§3 nutrition、§4 ui、§5 畫面、§6 克數輸入。
import { MEALS, newId, EXTRA_KEYS } from '../schema.js';
import { profileOn, stampTargets } from '../snapshot.js';
import {
  scaleFood, dayTotals, mealTotals, todayKey, addDays,
  defaultPortion, portionAsDefault,
} from '../nutrition.js';
import { el, clear, fmt, trackGauge, numberStepper, toast } from '../ui.js';
import { displayOf, tracksOf, isOver, lowBy, sideOf, limitText } from '../tracks.js';
import { TK, SANS, MONO, COND } from '../tokens.js';
import { card, cardFlush, solidBtn, ghostBtn, sunkInput, pill, sectionLabelStyle } from '../skin.js';
import { rankFoods, splitFoodsByUse, isOneOff, ONCE_PREFIX } from '../foodlist.js';
import { viewPref, setViewPref } from '../view-prefs.js';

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
    // 這三個要宣告在第一次呼叫 rank 之前：rank 會寫 rareCount，let 在那之前碰它會擲 TDZ，
    // 而那是在 mount 裡面 ⇒ 整個「打食物」畫面會變成「mount 失敗」。
    // 展開了沒要活過切日期（mount 會整支重跑，原因見 view-prefs.js 檔頭）。
    let showRare = viewPref('addfood.showRare', false, [true, false]);
    let scrollToRare = false;   // 只在「剛剛按下展開」的那一次為真
    let rareCount = 0;          // 收起來的有幾樣，給那顆展開鈕用
    let rareFrom = -1;          // hits 裡從第幾個開始是很少吃的（-1＝沒分段）
    let hits = rank(foods, query);
    // 高亮是給鍵盤用的游標：有打字才落在第一筆（按 Enter 就選它）。
    // 沒打字、或用手指點的人不需要游標，不然第一筆沒選也一直有底色。
    const firstHit = () => (String(query || '').trim() && hits.length ? 0 : -1);
    let highlight = firstHit();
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
    // position: relative 是載重的，不是裝飾：下面兩處捲動都拿子元素的 offsetTop 跟
    // 這個容器的 scrollTop 比，而 offsetTop 是相對 offsetParent 算的。沒有 relative
    // 的話 offsetParent 會是 body（2026-12-11 實測），兩個基準差了「容器離頁面頂端
    // 多遠」那一段，於是每次都多捲那麼多、直接捲到底。
    const resultsEl = E('div', {
      dataset: { testid: 'results' },
      style: Object.assign(cardFlush(), { overflowY: 'auto', maxHeight: '38vh', position: 'relative' }),
    });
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
      style: sunkInput({
        flex: '1', minWidth: '0', fontFamily: SANS, fontSize: '20px', fontWeight: '700',
      }),
    });

    input.addEventListener('input', () => {
      query = input.value;
      hits = rank(foods, query);
      highlight = firstHit();
      renderResults();
    });

    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (!hits.length) return;
        ev.preventDefault();
        const dir = ev.key === 'ArrowDown' ? 1 : -1;
        highlight = highlight < 0 ? (dir > 0 ? 0 : hits.length - 1) : (highlight + dir + hits.length) % hits.length;
        renderResults();
        return;
      }
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (highlight >= 0 && hits[highlight]) toggle(hits[highlight]);
      }
    });

    // hits 的順序就是畫面上的順序——鍵盤高亮與捲動都用索引，兩者不可以不一致。
    // 打了字就不分段：搜尋是要把東西找出來，這時候再藏一半會讓人以為沒有。
    function rank(list, q) {
      if (String(q || '').trim()) {
        rareCount = 0;
        rareFrom = -1;
        return rankFoods(list, q);
      }
      const { often, rare } = splitFoodsByUse(list, { now: new Date() });
      rareCount = rare.length;
      rareFrom = showRare && rare.length ? often.length : -1;
      return showRare ? often.concat(rare) : often;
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
            style: sunkInput({
              color: TK.ink70, fontFamily: MONO, fontSize: '13px', padding: '6px 10px',
              colorScheme: 'light', minWidth: '0', flex: '1',
            }),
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
      searchEl.appendChild(E('div', { style: card({ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 14px' }) },
        E('span', { style: { fontSize: '13px', color: TK.ink62, letterSpacing: '2px', flex: '0 0 auto' } }, '搜尋'),
        input));
    }

    // 這顆鈕在展開時是一條分隔線（留在原地），沒展開時就是清單的最後一列。
    function rareToggle() {
      return E('button', {
        type: 'button',
        dataset: { testid: 'rare-toggle' },
        onclick: () => {
          showRare = !showRare;
          setViewPref('addfood.showRare', showRare);
          hits = rank(foods, query);
          // 收起來的時候 hits 變短，原本的高亮可能落在範圍外。
          if (highlight >= hits.length) highlight = hits.length ? hits.length - 1 : -1;
          scrollToRare = showRare;
          renderResults();
        },
        style: {
          display: 'block', width: '100%', border: 'none', background: 'transparent',
          color: TK.ink70, fontFamily: SANS, fontSize: '13px', letterSpacing: '1px',
          padding: '12px 18px', cursor: 'pointer', textAlign: 'left',
          borderBottom: showRare ? `1px solid ${TK.lineStrong}` : 'none',
        },
      }, showRare ? `收起很少吃的 ${rareCount} 樣 ▴` : `很少吃的還有 ${rareCount} 樣 ▾`);
    }

    function renderResults() {
      clear(resultsEl);
      // 索引 → 那一列的 DOM。不可以用 resultsEl.children[i] 回推：展開鈕就插在清單
      // 中間，用位置算的話每一列都會差一格，鍵盤高亮會跳到別人身上。
      const rowEls = [];
      if (!hits.length && !rareCount) {
        resultsEl.appendChild(E('div', { style: { padding: '14px 18px', fontSize: '14px', color: TK.ink62 } },
          query.trim() ? `食物庫沒有「${query.trim()}」，往下可以新增一筆。` : '食物庫還是空的，往下可以新增一筆。'));
        return;
      }
      if (!hits.length) {
        resultsEl.appendChild(E('div', { style: { padding: '14px 18px', fontSize: '14px', color: TK.ink62 } },
          '最近 30 天都沒吃過庫裡的東西。按下面那顆可以把全部叫出來。'));
      }
      hits.forEach((f, i) => {
        // 展開時那顆鈕要留在原地，很少吃的那幾列長在它下面（2026-12-11 Tess）。
        // 放最後的話，點開的瞬間新項目會插在鈕上面、鈕被推出畫面，想收起來還得去追它。
        if (rareFrom >= 0 && i === rareFrom) resultsEl.appendChild(rareToggle());
        const on = !!lineOf(f.id);
        const lit = i === highlight;
        // 名稱與營養摘要分成上下兩行。擠在同一條 flex 上的話，390 寬的手機會把
        // 名稱壓成一行一個字的直書（2026-12-08 實測 nameW=30px）。
        const row = E('div', {
          dataset: { testid: `hit-${i}`, foodname: f.name, picked: on ? '1' : '0' },
          onclick: () => { highlight = -1; toggle(f); },
          style: {
            padding: '11px 18px', borderBottom: `1px solid ${TK.lineFaint}`, cursor: 'pointer',
            background: lit || on ? TK.cardSunk : 'transparent',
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
                borderRadius: '10px',
              },
            }, '編輯')),
          E('div', {
            style: {
              fontFamily: MONO, fontSize: '13px', color: TK.ink70, marginTop: '5px',
              paddingLeft: '24px', lineHeight: '1.6',
            },
          }, `${basisLabel(f)} ${n0(f.kcal)} kcal · 蛋白 ${n1(f.protein)} g · 用過 ${n0(f.useCount || 0)} 次`
            + (rareFrom >= 0 && i >= rareFrom ? ' · 很少吃' : '')));
        rowEls.push(row);
        resultsEl.appendChild(row);
      });
      // 沒展開（或搜尋中）的時候，鈕就是清單的最後一列。
      if (rareCount && rareFrom < 0) resultsEl.appendChild(rareToggle());

      // 剛按下展開：把視野往下帶到那顆鈕，讓第一個「很少吃」直接進畫面
      // （2026-12-11 Tess 裁決：要帶過去，不要停在原地）。留 24px 上文，
      // 她還看得到最後一個常吃的，知道自己捲到哪裡了。
      if (scrollToRare) {
        scrollToRare = false;
        const btn = resultsEl.querySelector('[data-testid="rare-toggle"]');
        if (btn) resultsEl.scrollTop = Math.max(0, btn.offsetTop - 24);
        return;
      }

      // 不用 scrollIntoView，自己把高亮列拉進可視範圍。
      const lit = rowEls[highlight];
      if (lit) {
        const top = lit.offsetTop;
        const bottom = top + lit.offsetHeight;
        if (top < resultsEl.scrollTop) resultsEl.scrollTop = top;
        else if (bottom > resultsEl.scrollTop + resultsEl.clientHeight) resultsEl.scrollTop = bottom - resultsEl.clientHeight;
      }
    }

    // ---------- 選定之後 ----------
    const liveEl = E('div', { dataset: { testid: 'live' }, style: card() });
    const previewEl = E('div', { dataset: { testid: 'preview' }, style: card() });
    const hintEl = E('div', { dataset: { testid: 'hint' }, style: card({ fontSize: '14px', lineHeight: '1.6' }) });
    const submitEl = E('button', { type: 'button', dataset: { testid: 'submit' }, onclick: submit, style: solidBtn() }, '加進去');

    function renderDetail() {
      clear(detailEl);
      if (!basket.length) {
        detailEl.appendChild(E('div', { dataset: { testid: 'basket-empty' }, style: card({ fontSize: '14px', color: TK.ink62, lineHeight: '1.7' }) },
          '上面的清單點一下就會進到這一餐，想加幾樣就點幾樣。再點一次是取消。'));
        return;
      }

      const rows = E('div', { dataset: { testid: 'basket' }, style: cardFlush() });
      basket.forEach((line, idx) => rows.appendChild(basketRow(line, idx)));

      detailEl.append(
        sectionLabel(`這一餐（${basket.length} 樣）`),
        rows,
        sectionLabel('合計'),
        liveEl,
        sectionLabel('餐次'),
        mealPicker(),
        sectionLabel('加進去之後'),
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
          fontFamily: SANS, fontSize: '12px', padding: '6px 9px', cursor: 'pointer', borderRadius: '10px',
        },
      }, defaultBtnText(line));
      // 這次就好的東西不在食物庫裡，沒有「以後的預設份量」這回事。
      line.defBtn = isOneOff(f) ? null : defBtn;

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
        isOneOff(f) ? E('div', {
          style: { marginTop: '9px', fontSize: '12px', color: TK.ink62, letterSpacing: '1px' },
        }, '這次就好 · 不會存進食物庫') : defBtn);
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
      let saved;
      try {
        saved = await ctx.store.strict.upsertFood({ ...line.food, ...patch });
      } catch (err) {
        toast(`沒有存成預設，請再試一次。${(err && err.message) || err}`, 'alert');
        return;
      }
      foods = await ctx.store.listFoods();
      if (!alive) return;
      line.food = foods.find((f) => f.id === saved.id) || saved;
      hits = rank(foods, query);
      renderResults();
      renderDetail();
      toast(`${saved.name} 以後預設 ${tidyNum(line.amount)} ${unitWord(saved, line.unit)}`, 'info');
    }

    function mealPicker() {
      return E('div', { style: card({ display: 'flex', gap: '8px' }) },
        ...MEALS.map((m) => E('button', {
          type: 'button',
          dataset: { testid: `meal-${m.key}` },
          onclick: () => { meal = m.key; renderDetail(); },
          style: chip(meal === m.key, { flex: '1', padding: '10px 0' }),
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
        e.line.liveEl.style.color = e.error ? TK.alertInk : TK.ink70;
        e.line.liveEl.textContent = e.error
          ? e.error
          : `${n0(e.r.kcal)} kcal · 蛋白 ${n1(e.r.protein)} g · 脂肪 ${n1(e.r.fat)} g · 碳水 ${n1(e.r.carb)} g`;
      });

      if (bad.length) {
        liveEl.appendChild(E('div', { dataset: { testid: 'basket-error' }, style: { fontSize: '14px', color: TK.alertInk, padding: '4px 0', lineHeight: '1.6' } },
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
        `蛋白 ${n1(sum.protein)} g · 脂肪 ${n1(sum.fat)} g · 碳水 ${n1(sum.carb)} g${sum.sodium == null ? '' : ` · 鈉 ${n0(sum.sodium)} mg`}${sum.fiber == null ? '' : ` · 纖維 ${n1(sum.fiber)} g`}${sum.sugar == null ? '' : ` · 糖 ${n1(sum.sugar)} g`}`));

      const before = dayTotals(targetDay);
      // 額度跟著那一天的有氧浮動，所以要帶 targetDay 去算，不能用固定值。
      const show = displayOf(ctx.profile);
      const after = tracksOf(profileOn(ctx.profile, targetDay), targetDay, before, { items: list.map((e) => e.r), totals: sum });

      // 數字在上、量柱在下：會不會超是不用捲動就該答得出來的事。
      // 只有**超出上限**才轉紅。還沒到下界不轉——這裡算的是「加進去之後」的整日累計，
      // 早餐打完第一樣東西時碳水當然離下界還很遠，那不是做錯事。（今日頁同一個決定。）
      previewEl.append(
        E('div', {}, ...show.num.map((key) => {
          const t = after[key];
          const num = (v) => fmt.num(v, t.dec);
          const tone = isOver(t) ? TK.alertInk : (key === 'kcal' ? TK.accentInk : TK.ink);
          return deltaRow(t.label, `${num(before[key])} → ${num(t.value)} ${limitText(t)}`, tone, `delta-${key}`);
        })),
        // 每列最多三根、等寬。超過三項就換下一列，擠在同一列的話刻度的字會疊在一起。
        show.bar.length ? E('div', {
          style: {
            display: 'grid', gridTemplateColumns: `repeat(${Math.min(3, show.bar.length)}, 1fr)`,
            justifyContent: 'center', gap: '10px 18px', padding: '10px 0 0',
          },
        }, ...show.bar.map((key) => E('div', { dataset: { testid: `after-gauge-${key}` }, style: { minWidth: '0' } },
          trackGauge(after[key], 132, true)))) : '');

      renderHint(show, after);
    }

    // 沒設目標或被隱藏的項目不出提醒。
    function renderHint(show, after) {
      const use = (key) => (show.visible.includes(key) && after[key].kind !== 'plain' ? after[key] : null);
      const kcal = use('kcal');
      const prot = use('protein');
      const pGap = prot ? prot.target - prot.value : 0;
      const over = kcal ? kcal.value - kcal.target : 0;
      let line = '';
      if (kcal && over > 0) {
        line = `這一餐會讓熱量超出上限 ${n0(over)} kcal`
          + (!prot ? '。' : pGap > 0 ? `，而且蛋白還差 ${n1(pGap)} g。` : '，但蛋白會填滿。');
      } else if (kcal) {
        line = `${prot ? '熱量與蛋白都' : '熱量'}在範圍內，吃完還剩 ${n0(-over)} kcal 額度`
          + (!prot ? '。' : pGap > 0 ? `，蛋白還差 ${n1(pGap)} g。` : '，蛋白已填滿。');
      } else if (prot) {
        line = pGap > 0 ? `吃完蛋白還差 ${n1(pGap)} g。` : '吃完蛋白就填滿了。';
      }
      hintEl.style.color = over > 0 ? TK.alertInk : TK.ink70;
      hintEl.textContent = line;

      // 其餘的另起一行：混進上一句會讓最重要的那句變長到讀不完。
      // 碳水與脂肪是區間，兩端都要講得出來——「還剩」只對「會超」成立，低於下界時要講的是
      // 「還差多少才到下界」，不能沿用「還剩」（那會讀成離上界還有空間，語意反了）。
      const bandGapText = (t) => {
        const side = sideOf(t);
        if (side === 'over') return `會超 ${n1(t.value - t.hi)} g`;
        if (side === 'under') return `還差 ${n1(t.lo - (t.value || 0))} g 才到下界`;
        return `還有 ${n1(t.hi - t.value)} g 到上界`;
      };
      const bands = ['carb', 'fat'].map(use).filter(Boolean);
      const sodium = use('sodium');
      const parts = bands.map((t) => t.label + bandGapText(t));
      if (kcal && lowBy(kcal)) parts.push(`熱量離最低的 ${n0(kcal.floorMin)} kcal 還差 ${n0(lowBy(kcal))}`);
      if (sodium && isOver(sodium)) parts.push(`鈉會超 ${n0(sodium.value - sodium.target)} mg`);
      if (!parts.length) return;
      hintEl.appendChild(E('div', {
        dataset: { testid: 'hint-macros' },
        style: { marginTop: '6px', color: bands.concat(sodium || []).some(isOver) ? TK.alertInk : TK.ink70 },
      }, `${parts.join('、')}。`));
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
        foodId: isOneOff(e.line.food) ? null : e.line.food.id,
        name: e.line.food.name,
        amount: e.line.amount,
        unit: e.line.unit,
        servingLabel: e.line.unit === 'serving' ? (e.line.food.servingLabel || null) : null,
        kcal: e.r.kcal,
        protein: e.r.protein,
        fat: e.r.fat,
        carb: e.r.carb,
        ...Object.fromEntries(EXTRA_KEYS.map((k) => [k, e.r[k] == null ? null : e.r[k]])),
        source: e.line.food.source,
        addedAt: now,
      }));

      // 讀不到當天就不寫：拿空白的一天去加，會把那天原本的紀錄全部蓋掉。
      // 停在這個畫面，選好的東西都還在，再按一次就好。
      try {
        const fresh = await ctx.store.strict.getDay(date);
        fresh.meals[meal] = (fresh.meals[meal] || []).concat(items);
        fresh.updatedAt = now;
        await ctx.store.strict.setDay(date, stampTargets(fresh, ctx.profile));
      } catch (err) {
        toast(`這一餐沒有存，選好的東西還在，請再試一次。${(err && err.message) || err}`, 'alert');
        return;
      }
      // 這次就好的東西不在庫裡，bumpFoodUse 會找不到；而且它本來就不該累積使用次數。
      for (const e of list) {
        if (!isOneOff(e.line.food)) await ctx.store.bumpFoodUse(e.line.food.id);
      }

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
          kcal: '', protein: '', fat: '', carb: '', sodium: '', fiber: '', sugar: '', defaultAmount: '',
          defaultUnit: 'g', source: 'label',
        };
      }
      return {
        name: blank(food.name), brand: blank(food.brand), basis: food.basis,
        servingLabel: blank(food.servingLabel), servingGrams: blank(food.servingGrams),
        kcal: blank(food.kcal), protein: blank(food.protein), fat: blank(food.fat),
        carb: blank(food.carb), sodium: blank(food.sodium), fiber: blank(food.fiber), sugar: blank(food.sugar),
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
          style: sunkInput({
            width: '100%', fontFamily: opts && opts.number ? MONO : SANS, fontSize: '15px',
          }),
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
            style: chip(draft.defaultUnit === o.u, { flex: '1', padding: '10px 0' }),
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
            style: chip(draft.basis === o.k, { flex: '1', padding: '10px 0' }),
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
          style: chip(draft.source === o.key, { flex: '1', padding: '10px 0' }),
        }, o.label)));
      };
      paintSource();

      const errEl = E('div', { dataset: { testid: 'nf-error' }, style: { fontSize: '14px', color: TK.alertInk, minHeight: '20px', lineHeight: '1.6' } });

      // 「這次就好」：外食、別人請的那種這輩子不會再打第二次的東西。
      // 打開＝不寫進食物庫，直接進這一餐。編輯既有食物時不給這個選項。
      let onceOnly = false;
      const onceRow = E('div', { style: { marginBottom: '12px' } });
      const paintOnce = () => {
        clear(onceRow);
        onceRow.appendChild(E('button', {
          type: 'button',
          dataset: { testid: 'nf-once', on: onceOnly ? '1' : '0' },
          'aria-pressed': onceOnly ? 'true' : 'false',
          onclick: () => { onceOnly = !onceOnly; paintOnce(); save.textContent = saveText(); },
          style: chip(onceOnly, { width: '100%', padding: '11px 0' }),
        }, onceOnly ? '■ 這次就好，不存進食物庫' : '□ 這次就好，不存進食物庫'));
        onceRow.appendChild(E('div', {
          style: { fontSize: '12px', color: TK.ink62, marginTop: '6px', lineHeight: '1.6' },
        }, onceOnly
          ? '這一筆只會留在今天的紀錄裡，食物庫不會多一樣東西（之後再吃要重打一次）。'
          : '偶爾才吃一次的東西可以打開這個，食物庫就不會被撐長。'));
      };
      const saveText = () => (isEdit ? '存檔' : (onceOnly ? '加進這一餐' : '存進食物庫'));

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
          EXTRA_KEYS.forEach((k) => {
            const v = num(draft[k], 0);
            if (!Number.isFinite(v) || v < 0) errors.push(`${{ sodium: '鈉', fiber: '膳食纖維', sugar: '糖' }[k]}要填 0 以上的數字，不知道就留空`);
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
            ...Object.fromEntries(EXTRA_KEYS.map((k) => [k, num(draft[k], null)])),
            defaultAmount: num(draft.defaultAmount, draft.basis === 'per100g' ? 100 : 1),
            defaultUnit: unitOk ? draft.defaultUnit : (draft.basis === 'perServing' ? 'serving' : 'g'),
            source: draft.source,
            updatedAt: new Date().toISOString(),
          };
          if (isEdit) {
            patch.id = editing.id;
            patch.useCount = editing.useCount || 0;
            // 這張表單不管「最後一次吃到」，但 upsertFood 是白名單：不帶過去就會被清掉，
            // 改個名字那樣東西就掉進「很少吃」被收起來了。
            patch.lastUsedAt = editing.lastUsedAt || null;
          } else {
            patch.useCount = 0;
          }

          // 這次就好：不進食物庫，直接丟進籃子。當天紀錄本來就是完整快照，
          // 而 today.js:418 對「沒有對應食物」的項目早就有按比例換算的退路。
          if (!isEdit && onceOnly) {
            const once = {
              ...patch,
              id: ONCE_PREFIX + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
              oneOff: true,
            };
            mode = 'pick';
            editing = null;
            renderNewFood();
            choose(once);
            toast(`已把 ${once.name} 加進這一餐（沒有存進食物庫）`, 'info');
            return;
          }

          let saved;
          try {
            saved = await ctx.store.strict.upsertFood(patch);
          } catch (err) {
            errEl.textContent = `這次沒有存，填的內容還在，請再試一次。${(err && err.message) || err}`;
            return;
          }
          foods = await ctx.store.listFoods();
          if (!alive) return;
          const fresh = foods.find((f) => f.id === saved.id) || saved;
          mode = 'pick';
          editing = null;
          query = saved.name;
          input.value = saved.name;
          hits = rank(foods, query);
          highlight = firstHit();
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
      }, saveText());
      paintOnce();

      // 刪除只動食物庫。記過的每一天都存著當時的數字，不受影響。
      const removeEl = E('div', { style: { marginTop: '10px' } });
      function renderRemove(asking) {
        clear(removeEl);
        if (asking) {
          removeEl.appendChild(E('p', { style: { fontSize: '14px', lineHeight: '1.7', color: TK.ink70, margin: '0 0 8px' } },
            `要把「${editing.name}」從食物庫刪除嗎？已經記過的紀錄不會變。`));
        }
        removeEl.appendChild(E('button', {
          type: 'button',
          dataset: { testid: asking ? 'nf-delete-yes' : 'nf-delete' },
          onclick: asking ? (ev) => removeFood(editing, ev.currentTarget) : () => { renderRemove(true); removeEl.querySelector('button').focus(); },
          style: ghostBtn({ color: TK.alertInk, minHeight: '44px' }),
        }, asking ? '確定刪除' : '從食物庫刪除'));
      }
      if (isEdit) renderRemove(false);

      newFoodEl.appendChild(E('div', { dataset: { testid: isEdit ? 'editform' : 'newform' }, style: card() },
        sectionLabel(isEdit ? `編輯「${editing.name}」` : '新增一筆食物'),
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
          field('fiber', '膳食纖維 g（可空白）', { number: true }),
          field('sugar', '糖 g（標示上的糖，可空白）', { number: true }),
          field('defaultAmount', '預設份量（選這樣東西時自動帶的數字）', { number: true }),
          defUnitRow,
          E('div', { style: { fontSize: '12px', color: TK.ink62, marginBottom: '4px', letterSpacing: '1px' } }, '來源'),
          sourceRow,
          ...(isEdit ? [] : [onceRow]),
          errEl,
          E('div', { style: { display: 'flex', gap: '10px', marginTop: '12px' } },
            save,
            E('button', {
              type: 'button',
              dataset: { testid: 'nf-cancel' },
              onclick: () => { mode = 'pick'; editing = null; renderNewFood(); },
              style: ghostBtn(),
            }, '取消')),
          isEdit ? removeEl : null)));
    }

    async function removeFood(food, btn) {
      btn.disabled = true;
      try {
        await ctx.store.strict.deleteFood(food.id);
      } catch (err) {
        btn.disabled = false;
        toast(`沒有刪除，請再試一次。${(err && err.message) || err}`, 'alert');
        return;
      }
      // 已選清單裡也要拿掉：留著的話，加入那一餐時會更新使用次數，在雲端生出一筆沒有名稱的食物。
      basket = basket.filter((b) => b.foodId !== food.id);
      foods = foods.filter((f) => f.id !== food.id);
      if (!alive) return;
      mode = 'pick';
      editing = null;
      hits = rank(foods, query);
      highlight = firstHit();
      renderNewFood();
      renderResults();
      renderDetail();
      toast(`已從食物庫刪除 ${food.name}`, 'info');
    }

    // ---------- 小零件 ----------
    function sectionLabel(text) {
      return E('div', { style: sectionLabelStyle() }, text);
    }

    function chip(on, extra) {
      return pill(Object.assign({
        border: `1px solid ${on ? TK.ink : TK.lineStrong}`, background: on ? TK.cardSunk : 'transparent',
        color: on ? TK.ink : TK.ink70, fontWeight: on ? '700' : '400',
        padding: '7px 11px', cursor: 'pointer', textAlign: 'center',
      }, extra || {}));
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
