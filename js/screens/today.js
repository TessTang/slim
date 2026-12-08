// 今日 · 主屏。雙軌量柱 + 真的表格。
// 契約：.claude/architecture.md §2 store、§3 nutrition、§4 ui、§5 畫面。
import { MEALS, SOURCES } from '../schema.js';
import { dayTotals, mealTotals, kcalCeiling, proteinGap, scaleFood, addDays, todayKey } from '../nutrition.js';
import { el, clear, fmt, gauge, numberStepper, toast } from '../ui.js';
import { TK, SANS, MONO, COND } from '../tokens.js';

const WATER_STEPS = [100, 250, 500];
const CARDIO_DEFAULT = 200;

const E = el;

const n1 = (v) => fmt.num(v, 1);
const n0 = (v) => fmt.num(v, 0);

// 份數計價那幾樣要顯示「個」「顆」而不是籠統的「份」。
// 舊資料沒有 servingLabel（契約 2026-12-07 才補進來），退回「份」。
const unitWord = (item) => (item.unit === 'g' ? 'g' : (item.servingLabel || '份'));

export default {
  id: 'today',
  label: '今日',

  async mount(container, ctx) {
    const timers = new Set();
    let day = await ctx.store.getDay(ctx.date);
    let foods = await ctx.store.listFoods();
    let lastMetric = await latestWeight(ctx.store, ctx.date);
    let expanded = null;      // null | 'kcal' | 'protein'
    let editing = null;       // {mealKey, item} | null
    let alive = true;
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

    function render() {
      if (!alive) return;
      const box = scroller();
      const keep = box ? box.scrollTop : 0;
      clear(container);
      container.appendChild(build());
      if (box) box.scrollTop = keep;
    }

    async function persist(mutate) {
      mutate(day);
      day.updatedAt = new Date().toISOString();
      day = await ctx.store.setDay(ctx.date, day);
      render();
    }

    function build() {
      const totals = dayTotals(day);
      const ceil = kcalCeiling(ctx.profile, day);
      const root = E('div', { style: { background: TK.paper, color: TK.ink, fontFamily: SANS, minHeight: '100%' } });

      root.appendChild(header(lastMetric, ctx.date));
      root.appendChild(twinReadout(totals, ceil, ctx.profile, (which) => {
        expanded = expanded === which ? null : which;
        render();
      }));
      root.appendChild(twinGauges(totals, ceil, ctx.profile, (which) => {
        expanded = expanded === which ? null : which;
        render();
      }));
      if (expanded === 'kcal') root.appendChild(kcalDetail(totals, ceil));
      if (expanded === 'protein') root.appendChild(proteinDetail(totals, ctx.profile, foods));
      root.appendChild(sectionLabel(isToday() ? '今日食物' : '那一天的食物', true));
      root.appendChild(foodTable(totals));
      root.appendChild(sectionLabel('飲水', true));
      root.appendChild(waterBlock());
      root.appendChild(sectionLabel('運動', true));
      root.appendChild(exerciseBlock(ceil));
      root.appendChild(footer());
      if (editing) root.appendChild(editSheet());
      return root;
    }

    // ---------- 頂部 ----------
    function header(metric, dateStr) {
      const right = metric
        ? [
            E('div', { class: 'mono', style: { fontSize: '15px', fontFamily: MONO } }, `${n1(metric.weightKg)} kg`),
            E('div', { style: { fontSize: '12px', color: TK.ink62, marginTop: '2px' } },
              `${SOURCES[metric.source] || metric.source} · ${fmt.dateShort(metric.date)}`),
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

    // ---------- 雙軌讀數 ----------
    function twinReadout(totals, ceil, profile, onOpen) {
      const left = Math.round(ceil.ceiling - totals.kcal);
      const gap = proteinGap(profile, totals);
      const cell = (opts) => {
        const c = E('div', {
          onclick: () => onOpen(opts.which),
          dataset: { testid: `readout-${opts.which}` },
          style: {
            flex: '1', padding: '12px 18px 11px', cursor: 'pointer',
            borderRight: opts.divider ? `1px solid ${TK.line}` : 'none',
            background: expanded === opts.which ? TK.card : 'transparent',
          },
        },
          E('div', { style: { fontSize: '13px', color: TK.ink70, letterSpacing: '2px' } }, opts.cap),
          E('div', { style: { display: 'flex', alignItems: 'baseline', gap: '5px' } },
            E('span', { style: { fontFamily: COND, fontSize: '42px', fontWeight: '700', lineHeight: '1', color: opts.tone } }, opts.big),
            E('span', {
              dataset: { testid: opts.limitTestid },
              style: { fontFamily: MONO, fontSize: '14px', color: TK.ink62 },
            }, opts.small)),
          E('div', { style: { fontSize: '13px', color: opts.noteTone || TK.ink70, marginTop: '3px' } }, opts.note));
        return c;
      };
      return E('div', { style: { display: 'flex', borderBottom: `1px solid ${TK.line}` } },
        cell({
          which: 'kcal', divider: true, cap: '熱量', tone: TK.accentInk,
          big: n0(totals.kcal), small: `/ ${n0(ceil.ceiling)}`, limitTestid: 'kcal-ceiling',
          note: left >= 0 ? `還可以吃 ${n0(left)} kcal` : `已超出上限 ${n0(-left)} kcal`,
          noteTone: left >= 0 ? TK.ink70 : TK.alert,
        }),
        cell({
          which: 'protein', divider: false, cap: '蛋白', tone: TK.ink,
          big: n0(totals.protein), small: `/ ${n0(profile.proteinTargetG)} g`, limitTestid: 'protein-target',
          note: gap > 0 ? `還差 ${n1(gap)} g 才填滿` : '已填滿',
        }));
    }

    function twinGauges(totals, ceil, profile, onOpen) {
      const wrap = (which, svg) => E('div', {
        onclick: () => onOpen(which),
        dataset: { testid: `gauge-${which}` },
        style: { flex: '1', cursor: 'pointer' },
      }, svg);
      return E('div', { style: { display: 'flex', padding: '8px 10px 0' } },
        wrap('kcal', gauge({ kind: 'ceiling', value: totals.kcal, target: ceil.ceiling, unit: 'kcal', label: 'kcal', height: 164 })),
        E('div', { style: { width: '1px', background: TK.line, margin: '6px 0 40px' } }),
        wrap('protein', gauge({ kind: 'floor', value: totals.protein, target: profile.proteinTargetG, unit: 'g', label: '蛋白 g', height: 164 })));
    }

    // ---------- 展開的明細 ----------
    function panel(...kids) {
      return E('div', {
        dataset: { testid: 'detail-panel' },
        style: { background: TK.card, borderTop: `1px solid ${TK.lineStrong}`, borderBottom: `1px solid ${TK.lineStrong}`, padding: '12px 18px 16px', marginTop: '8px' },
      }, ...kids);
    }

    function kvRow(k, v, tone) {
      return E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '8px 0', borderBottom: `1px solid ${TK.lineFaint}` } },
        E('span', { style: { fontSize: '14px', color: TK.ink70 } }, k),
        E('span', { style: { fontFamily: MONO, fontSize: '15px', color: tone || TK.ink } }, v));
    }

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
        kvRow('有氧加回', ceil.cardio ? `＋${n0(ceil.cardio)} kcal` : '無', ceil.cardio ? TK.ink : TK.ink62),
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
          `目標 ${n0(profile.proteinTargetG)} g 是下限。肌肉已在理想下緣，這條線不能欠。`),
        picks.length ? table : E('div', { style: { marginTop: '10px', fontSize: '13px', color: TK.ink62 } }, '食物庫還沒有可以補蛋白的項目。'),
        E('div', { style: { marginTop: '10px', fontSize: '13px', color: TK.ink62, lineHeight: '1.7' } },
          '依蛋白 CP 值（蛋白 g / kcal）排序，份量是補滿缺口所需的量。'));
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

    function foodTable(totals) {
      const body = E('tbody', {});
      MEALS.forEach((m) => {
        const items = day.meals[m.key] || [];
        const sub = mealTotals(items);
        body.appendChild(E('tr', { dataset: { testid: `meal-${m.key}` }, style: { background: TK.lineFaint } },
          E('td', {
            colSpan: '2',
            style: {
              fontSize: '13px', fontWeight: '700', color: TK.ink, letterSpacing: '2px',
              padding: '9px 0 9px 8px', borderBottom: `1px solid ${TK.lineStrong}`,
            },
          }, m.label),
          subTd(items.length ? n0(sub.kcal) : '—'),
          subTd(items.length ? n1(sub.protein) : '—')));
        if (!items.length) {
          body.appendChild(E('tr', {},
            E('td', { colSpan: '4', style: { fontSize: '13px', color: TK.ink62, padding: '9px 0', borderBottom: `1px solid ${TK.lineFaint}` } }, '尚未記錄')));
        }
        items.forEach((item) => body.appendChild(itemRow(m.key, item)));
      });
      body.appendChild(E('tr', { dataset: { testid: 'grand-total' } },
        totalTd('合計', 'left', { fontWeight: '700' }),
        totalTd('', 'left'),
        totalTd(n0(totals.kcal), 'right', { fontWeight: '700', color: TK.accentInk, fontFamily: MONO }),
        totalTd(n1(totals.protein), 'right', { fontWeight: '700', fontFamily: MONO })));

      return E('div', { style: { padding: '0 18px' } },
        E('table', { dataset: { testid: 'food-table' }, style: { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' } },
          E('colgroup', {},
            E('col', { style: { width: '38%' } }), E('col', { style: { width: '24%' } }),
            E('col', { style: { width: '19%' } }), E('col', { style: { width: '19%' } })),
          E('thead', {}, E('tr', {}, th('食物'), th('份量', 'right'), th('熱量', 'right'), th('蛋白', 'right'))),
          body));
    }

    function subTd(text) {
      return E('td', {
        style: {
          fontFamily: MONO, fontSize: '13px', color: TK.ink70, textAlign: 'right',
          padding: '9px 8px 9px 0', borderBottom: `1px solid ${TK.lineStrong}`,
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
    function itemRow(mealKey, item) {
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
        td(cellWrap(n0(item.kcal), 'right', { fontFamily: MONO, color: TK.accentInk }), 'right'),
        td(cellWrap(n1(item.protein), 'right', { fontFamily: MONO }), 'right'));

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
        nameTd.style.color = on ? TK.alert : '';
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
      await persist((d) => { d.meals[mealKey] = (d.meals[mealKey] || []).filter((x) => x.id !== itemId); });
      toast(`已刪除 ${hit ? hit.name : '一筆'}`, 'info');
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
          carb: item.carb * k, sodium: item.sodium == null ? null : item.sodium * k,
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
        : E('div', { style: { fontSize: '14px', color: TK.alert } }, '這一筆無法改份量。');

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
          await persist((d) => {
            const list = d.meals[mealKey] || [];
            const i = list.findIndex((x) => x.id === item.id);
            if (i < 0) return;
            list[i] = Object.assign({}, list[i], {
              amount: next, kcal: r.kcal, protein: r.protein, fat: r.fat, carb: r.carb, sodium: r.sodium,
            });
          });
          editing = null;
          render();
          toast('已改份量', 'info');
        },
        style: solidBtn(),
      }, '存起來');

      return sheet(`改 ${item.name} 的份量`, close, body,
        E('div', { style: { display: 'flex', gap: '10px', marginTop: '16px' } },
          save,
          E('button', { type: 'button', onclick: close, style: ghostBtn() }, '取消')));
    }

    function sheet(title, onClose, ...kids) {
      return E('div', {
        dataset: { testid: 'sheet' },
        style: { position: 'fixed', inset: '0', zIndex: '40', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' },
      },
        E('div', { onclick: onClose, style: { position: 'absolute', inset: '0', background: 'rgba(8,9,7,0.72)' } }),
        E('div', { style: { position: 'relative', background: TK.card, borderTop: `3px solid ${TK.ink}`, maxHeight: '80%', overflow: 'auto' } },
          E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '14px 18px 10px', borderBottom: `1px solid ${TK.line}` } },
            E('div', { style: { fontSize: '17px', fontWeight: '700', letterSpacing: '1px' } }, title),
            E('button', { type: 'button', onclick: onClose, style: Object.assign(ghostBtn(), { width: 'auto', padding: '4px 10px', border: 'none', color: TK.ink62, fontSize: '14px' }) }, '關閉')),
          E('div', { style: { padding: '14px 18px 22px' } }, ...kids)));
    }

    // ---------- 飲水 ----------
    function waterBlock() {
      const target = ctx.profile.waterTargetMl || 2000;
      const got = day.waterMl || 0;
      const pct = Math.min(100, target > 0 ? got / target * 100 : 0);
      return E('div', { style: { padding: '0 18px 4px' } },
        E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' } },
          E('span', { dataset: { testid: 'water-readout' }, style: { fontFamily: MONO, fontSize: '16px' } }, `${n0(got)} / ${n0(target)} ml`),
          E('span', { style: { fontSize: '13px', color: got >= target ? TK.ink70 : TK.ink62 } },
            got >= target ? '已達標' : `還差 ${n0(target - got)} ml`)),
        E('div', { style: { height: '8px', background: TK.lineFaint, marginTop: '8px' } },
          E('div', { style: { height: '8px', width: `${pct}%`, background: TK.ink } })),
        E('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
          ...WATER_STEPS.map((ml) => E('button', {
            type: 'button',
            dataset: { testid: `water-plus-${ml}` },
            onclick: () => persist((d) => { d.waterMl = (d.waterMl || 0) + ml; }),
            style: Object.assign(ghostBtn(), { fontSize: '15px', padding: '11px 0' }),
          }, `＋${ml}`))));
    }

    // ---------- 運動 ----------
    function exerciseBlock(ceil) {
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
        const raw = input.value.trim();
        if (raw === '') {
          persist((d) => { d.cardioKcal = null; });
          toast('有氧消耗已清掉，今日上限回到基礎值', 'info');
          return;
        }
        const v = Math.max(0, Number(raw));
        if (!Number.isFinite(v)) { toast('有氧消耗要填數字', 'error'); return; }
        persist((d) => { d.cardioKcal = v; });
        toast(`有氧 ${n0(v)} kcal 已存，今日上限加回去了`, 'ok');
      };

      const input = E('input', {
        type: 'number',
        inputmode: 'numeric',
        min: '0',
        step: '10',
        placeholder: String(CARDIO_DEFAULT),
        value: cardio == null ? '' : String(cardio),
        dataset: { testid: 'cardio-input' },
        'aria-label': '有氧消耗 kcal',
        onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveCardio(); } },
        style: {
          width: '96px', background: 'transparent', border: `1px solid ${TK.ink62}`, color: TK.ink,
          fontFamily: MONO, fontSize: '17px', padding: '8px 10px', textAlign: 'right',
        },
      });

      return E('div', { style: { padding: '0 18px 4px' } },
        E('label', { for: 'today-resistance', style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '2px 0 12px', cursor: 'pointer', fontSize: '15px' } },
          box, E('span', {}, '今日有重訓')),
        E('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
          E('span', { style: { fontSize: '15px' } }, '有氧消耗'),
          input,
          E('span', { style: { fontFamily: MONO, fontSize: '14px', color: TK.ink62 } }, 'kcal'),
          E('button', {
            type: 'button',
            dataset: { testid: 'cardio-save' },
            onclick: saveCardio,
            style: Object.assign(solidBtn(), { width: 'auto', padding: '8px 16px', fontSize: '14px' }),
          }, '存'),
          E('button', {
            type: 'button',
            dataset: { testid: 'cardio-default' },
            onclick: () => {
              input.value = String(CARDIO_DEFAULT);
              saveCardio();
            },
            style: Object.assign(ghostBtn(), { width: 'auto', padding: '8px 12px', fontSize: '14px' }),
          }, `填 ${CARDIO_DEFAULT}`)),
        E('div', { style: { fontSize: '12px', color: TK.ink62, marginTop: '8px', lineHeight: '1.6' } }, '填機台顯示的數字'),
        E('div', {
          dataset: { testid: 'ceiling-explain' },
          style: { fontSize: '14px', color: ceil.cardio ? TK.ink : TK.ink62, marginTop: '6px', lineHeight: '1.6' },
        }, ceil.cardio
          ? `今日熱量上限 ${n0(ceil.ceiling)} ＝ 基礎 ${n0(ceil.base)} ＋ 有氧 ${n0(ceil.cardio)}`
          : `今日熱量上限 ${n0(ceil.ceiling)}，沒有有氧可以加回`));
    }

    function footer() {
      return E('div', { style: { padding: '18px 18px 28px' } },
        E('button', {
          type: 'button',
          dataset: { testid: 'go-add' },
          onclick: () => ctx.navigate('add', { date: ctx.date }),
          style: solidBtn(),
        }, '打一樣食物'));
    }

    function sectionLabel(text, ruled) {
      return E('div', {
        style: {
          fontSize: '13px', fontWeight: '700', color: TK.ink70, letterSpacing: '2px',
          padding: '16px 18px 9px', borderTop: ruled ? `1px solid ${TK.lineStrong}` : 'none', marginTop: '8px',
        },
      }, text);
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

    render();

    return function unmount() {
      alive = false;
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
