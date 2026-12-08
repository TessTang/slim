// 屏 5 · AI 橋接。沒有後端，走剪貼簿。
// 照片永遠不經過這裡：App 只產生文字提示詞，照片由 Tess 自己拖進 AI 網頁。
import { MEALS } from '../schema.js';
import { el, clear, toast } from '../ui.js';
import { dayTotals, addDays, measuredTdee } from '../nutrition.js';
import {
  buildPhotoPrompt, buildReportPrompt,
  parseAiReply, coerceEnvelope, validatePayload, payloadToDayItems,
} from '../ai-prompts.js';

const NOTE_SAMPLE = '圖片中的是便當，炸雞腿有去皮';

// 拍照當下多半就是在吃那一餐，預設跟著時段走。選錯一次就會把晚餐記進早餐。
const MEAL_BY_HOUR = [
  [10, 'breakfast'], [14, 'lunch'], [17, 'snack'], [21, 'dinner'],
];

function mealForNow(now = new Date()) {
  const h = now.getHours();
  for (const [until, key] of MEAL_BY_HOUR) if (h < until) return key;
  return 'snack';
}
const PERIODS = [7, 14, 30, 90];
const CONF_LABEL = { high: '高', medium: '中', low: '低' };

const CSS = `
.ai-wrap { background:var(--paper); color:var(--ink); padding-bottom:28px;
  font-family:var(--font-sans); }
.ai-wrap * { box-sizing:border-box; }
.ai-head { padding:10px 18px 12px; border-bottom:1px solid var(--line); }
.ai-h1 { font-size:19px; font-weight:700; letter-spacing:.5px; }
.ai-sub { font-size:13px; color:var(--ink-70); margin-top:2px; }
.ai-sec { font-size:13px; font-weight:700; color:var(--ink-70); letter-spacing:2px;
  padding:14px 18px 8px; margin-top:14px; border-top:1px solid var(--line-strong); }
.ai-sec-1 { margin-top:0; border-top:0; }
.ai-pad { padding:0 18px; }
.ai-row { display:flex; gap:10px; margin-top:10px; }
.ai-row > * { flex:1; min-width:0; }
.ai-lab { display:block; font-size:12px; font-weight:700; color:var(--ink-70);
  letter-spacing:1px; margin-bottom:5px; }
.ai-lab-row { display:flex; justify-content:space-between; align-items:center; gap:10px; }
.ai-lab-row .ai-lab { margin-bottom:5px; }
.ai-next { font-size:13.5px; line-height:1.7; color:var(--ink); border-left:3px solid var(--accent);
  background:var(--card); padding:9px 12px; margin-top:12px; }
.ai-in, .ai-ta, .ai-sel { width:100%; background:var(--card); color:var(--ink);
  border:1px solid var(--line-strong); font-family:inherit; font-size:15px; padding:10px 11px;
  border-radius:0; -webkit-appearance:none; appearance:none; }
.ai-ta { min-height:76px; line-height:1.7; resize:vertical; }
.ai-in:focus, .ai-ta:focus, .ai-sel:focus { outline:2px solid var(--accent-ink); outline-offset:-1px; }
.ai-seg { display:flex; margin-top:2px; }
.ai-seg button { flex:1; background:transparent; color:var(--ink-70); border:1px solid var(--line-strong);
  border-right:0; font-family:inherit; font-size:14px; font-weight:700; padding:11px 0;
  letter-spacing:1px; cursor:pointer; }
.ai-seg button:last-child { border-right:1px solid var(--line-strong); }
.ai-seg button[aria-pressed="true"] { background:var(--ink); color:var(--paper); border-color:var(--ink); }
.ai-btn, .ai-btn-s { display:block; width:100%; border:1px solid var(--ink);
  background:transparent; color:var(--ink); font-family:inherit; font-size:15px;
  font-weight:700; padding:13px 0; letter-spacing:1px; cursor:pointer; border-radius:0; }
.ai-btn-s { background:var(--ink); color:var(--paper); }
.ai-btn:disabled, .ai-btn-s:disabled { opacity:.45; cursor:default; }
.ai-mini { background:transparent; border:1px solid var(--line-strong); color:var(--ink-70);
  font-family:inherit; font-size:12px; font-weight:700; padding:6px 10px; cursor:pointer;
  letter-spacing:1px; border-radius:0; }
.ai-pre { font-family:var(--font-mono); font-size:12.5px;
  line-height:1.75; color:var(--ink-70); white-space:pre-wrap; word-break:break-word;
  border:1px solid var(--line-strong); padding:12px; max-height:170px; overflow:auto; margin-top:10px; }
.ai-note { font-size:13px; color:var(--ink-70); line-height:1.75; margin-top:8px; }
.ai-bad { border-left:3px solid var(--alert); padding:10px 12px; margin-top:10px;
  background:var(--card); }
.ai-bad-h { font-size:14px; font-weight:700; color:var(--alert); }
.ai-bad ul { margin:7px 0 0; padding-left:20px; }
.ai-bad li { font-size:13.5px; line-height:1.8; color:var(--ink); }
.ai-ok { border-left:3px solid var(--accent); padding:10px 12px; margin-top:10px;
  background:var(--card); font-size:13.5px; line-height:1.75; color:var(--ink); }
.ai-tbl { width:100%; border-collapse:collapse; margin-top:10px; }
.ai-tbl th { font-size:12px; font-weight:500; color:var(--ink-70); text-align:left;
  padding:6px 0; border-bottom:1px solid var(--line-strong); letter-spacing:1px; }
.ai-tbl td { font-size:14px; padding:9px 0; border-bottom:1px solid var(--line-faint);
  vertical-align:top; }
.ai-tbl .r { text-align:right; white-space:nowrap; padding-left:10px; }
.ai-tbl th.r { padding-left:10px; }
.ai-mono { font-family:var(--font-mono);
  font-variant-numeric:tabular-nums; }
.ai-sum { display:flex; border:1px solid var(--line-strong); margin-top:14px; }
.ai-sum > div { flex:1; padding:11px 13px; }
.ai-sum > div + div { border-left:1px solid var(--line-strong); }
.ai-sum-k { font-size:12px; color:var(--ink-70); letter-spacing:1px; }
.ai-sum-v { font-family:var(--font-mono);
  font-variant-numeric:tabular-nums; font-size:17px; font-weight:700; margin-top:4px; }
.ai-arrow { color:var(--ink-70); font-size:14px; font-weight:400; }
.ai-delta { color:var(--accent-ink); }
.ai-empty { font-size:14px; color:var(--ink-70); line-height:1.75; }
.ai-acts { display:flex; gap:10px; margin-top:14px; }
.ai-acts > * { flex:1; }
.ai-cap { font-size:12px; color:var(--ink-70); letter-spacing:1px; margin-top:12px; }
.ai-mt3 { margin-top:3px; }
.ai-mt10 { margin-top:10px; }
.ai-mt12 { margin-top:12px; }
.ai-mt14 { margin-top:14px; }
`;

function ensureCss() {
  if (document.getElementById('ai-bridge-css')) return;
  document.head.appendChild(el('style', { id: 'ai-bridge-css' }, CSS));
}

const n0 = v => Math.round(Number(v) || 0);
const n1 = v => Math.round((Number(v) || 0) * 10) / 10;

export default {
  id: 'ai',
  label: 'AI 橋接',

  async mount(container, ctx) {
    ensureCss();

    const st = {
      mode: 'photo',
      meal: ctx.params && ctx.params.meal ? ctx.params.meal : mealForNow(),
      date: ctx.date,
      note: '',
      periodDays: 14,
      prompt: '',
      reply: '',
      errors: null,
      parseError: null,
      pending: null,
      writing: false,
    };

    const root = el('div', { class: 'ai-wrap' });
    container.appendChild(root);

    async function loadDay(date) {
      const day = await ctx.store.getDay(date);
      return { day, totals: dayTotals(day) };
    }

    async function generate() {
      if (st.mode === 'photo') {
        const { day, totals } = await loadDay(st.date);
        st.prompt = buildPhotoPrompt({
          profile: ctx.profile, day, totals,
          note: st.note, meal: st.meal, date: st.date,
        });
      } else {
        const from = addDays(st.date, -(st.periodDays - 1));
        const [days, metrics] = await Promise.all([
          ctx.store.listDays(from, st.date),
          ctx.store.listMetrics(from, st.date),
        ]);
        st.prompt = buildReportPrompt({
          profile: ctx.profile, days, metrics,
          measuredTdee: measuredTdee(days, metrics, Math.min(st.periodDays, 14)),
        });
      }
      // 先繪製，#ai-prompt 存在之後降級路徑才選得到全文。
      render();
      await copy(st.prompt);
    }

    async function copy(text) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          toast('指令已複製到剪貼簿。貼到任何 AI 對話裡，照片直接拖進去。', 'info');
          return;
        }
      } catch (err) {
        // 沒有剪貼簿權限就降級成手動複製，不要把錯誤丟給使用者。
      }
      selectPrompt();
    }

    function selectPrompt() {
      const pre = root.querySelector('#ai-prompt');
      if (!pre) return;
      try {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        if (document.execCommand && document.execCommand('copy')) {
          toast('指令已複製到剪貼簿（降級路徑）。', 'info');
          return;
        }
      } catch (err) {
        // 連選取都不行就只剩下文字提示。
      }
      toast('這個瀏覽器不給程式用剪貼簿。指令全文已選取，請自己按 Ctrl+C 或長按複製。', 'alert');
    }

    function parse() {
      st.errors = null;
      st.parseError = null;
      st.pending = null;
      st.fixes = null;

      const parsed = parseAiReply(st.reply);
      if (!parsed.ok) {
        st.parseError = { error: parsed.error, detail: parsed.detail };
        render();
        return;
      }

      // 形狀先扶正（只回一串食物、或把食物攤在最外層都還救得回來），
      // 營養數字照樣進嚴格驗證。扶正了什麼要讓她看到，不可以默默改。
      const fixed = coerceEnvelope(parsed.payload, { date: st.date, meal: st.meal });
      st.fixes = fixed.fixes;

      const checked = validatePayload(fixed.payload);
      if (!checked.ok) {
        st.errors = checked.errors;
        render();
        return;
      }
      preview(checked.normalized);
    }

    async function preview(payload) {
      const items = payloadToDayItems(payload);
      const { day, totals } = await loadDay(payload.date);
      const nextDay = withItems(day, payload.meal, items);
      st.pending = {
        payload, items, day,
        before: totals,
        after: dayTotals(nextDay),
      };
      render();
    }

    async function commit() {
      if (!st.pending || st.writing) return;
      st.writing = true;
      render();
      try {
        const { payload, items } = st.pending;
        const fresh = await ctx.store.getDay(payload.date);
        await ctx.store.setDay(payload.date, withItems(fresh, payload.meal, items));
        toast(`已寫入 ${items.length} 筆到 ${payload.date} 的${mealLabel(payload.meal)}。`, 'info');
        st.pending = null;
        st.reply = '';
        st.errors = null;
        st.parseError = null;
      } catch (err) {
        toast('寫入失敗：' + (err && err.message ? err.message : String(err)), 'alert');
      } finally {
        st.writing = false;
        render();
      }
    }

    /* ---------- 繪製 ---------- */

    function render() {
      clear(root);
      root.appendChild(el('div', { class: 'ai-head' },
        el('div', { class: 'ai-h1' }, 'AI 橋接'),
        el('div', { class: 'ai-sub' }, '沒有後端，走剪貼簿。照片留在你手機裡，不會上傳、不會存進資料庫。'),
      ));
      root.appendChild(sectionGenerate());
      root.appendChild(sectionPaste());
      root.appendChild(sectionDiff());
    }

    function sectionGenerate() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec ai-sec-1' }, '一 · 產生指令'));
      const pad = el('div', { class: 'ai-pad' });

      pad.appendChild(el('div', { class: 'ai-seg' },
        modeBtn('photo', '照片估熱量'),
        modeBtn('report', '期間分析報告'),
      ));

      if (st.mode === 'photo') {
        const mealSel = on(el('select', { class: 'ai-sel', id: 'ai-meal' },
          ...MEALS.map(m => el('option', { value: m.key }, m.label))),
          'change', e => { st.meal = e.target.value; });
        mealSel.value = st.meal;

        pad.appendChild(el('div', { class: 'ai-row' },
          el('label', {}, el('span', { class: 'ai-lab' }, '記在哪一餐'), mealSel),
          el('label', {}, el('span', { class: 'ai-lab' }, '日期'),
            dateInput()),
        ));

        const ta = on(el('textarea', {
          class: 'ai-ta', id: 'ai-note', rows: '3', placeholder: NOTE_SAMPLE,
        }), 'input', e => { st.note = e.target.value; });
        ta.value = st.note;
        pad.appendChild(el('div', { class: 'ai-mt12' },
          el('div', { class: 'ai-lab-row' },
            el('span', { class: 'ai-lab' }, '我的補充說明（會原樣寫進指令）'),
            el('button', {
              class: 'ai-mini', id: 'ai-note-sample', type: 'button',
              title: NOTE_SAMPLE,
              onclick: () => { st.note = NOTE_SAMPLE; render(); },
            }, '填入範例句')),
          ta,
        ));
      } else {
        const sel = on(el('select', { class: 'ai-sel', id: 'ai-period' },
          ...PERIODS.map(d => el('option', { value: String(d) }, `最近 ${d} 天`))),
          'change', e => { st.periodDays = Number(e.target.value); });
        sel.value = String(st.periodDays);
        pad.appendChild(el('div', { class: 'ai-row' },
          el('label', {}, el('span', { class: 'ai-lab' }, '分析區間'), sel),
          el('label', {}, el('span', { class: 'ai-lab' }, '截止日期'),
            dateInput()),
        ));
        pad.appendChild(el('div', { class: 'ai-note' },
          '報告模式的回覆是給你讀的文字，不會寫進資料庫。只有「照片估熱量」的 JSON 回覆會進下面的差異預覽。'));
      }

      pad.appendChild(el('div', { class: 'ai-mt14' },
        el('button', { class: 'ai-btn-s', id: 'ai-gen', type: 'button', onclick: generate },
          '產生指令並複製')));

      if (st.prompt) {
        pad.appendChild(el('div', { class: 'ai-next', id: 'ai-next' },
          st.mode === 'photo'
            ? '已複製。貼到任何 AI 對話、把照片拖進去，再把它回的 JSON 貼回下面「二 · 貼上 AI 回覆」。'
            : '已複製。貼到任何 AI 對話即可，這份報告用讀的，不會寫進資料庫。'));
        pad.appendChild(el('div', { class: 'ai-cap' },
          `指令全文 · ${st.prompt.length} 字 · 這就是你會送出去的內容`));
        pad.appendChild(el('pre', { class: 'ai-pre', id: 'ai-prompt' }, st.prompt));
        pad.appendChild(el('div', { class: 'ai-acts' },
          el('button', { class: 'ai-btn', id: 'ai-copy', type: 'button', onclick: () => copy(st.prompt) }, '再複製一次'),
          el('button', { class: 'ai-btn', id: 'ai-select', type: 'button', onclick: selectPrompt }, '選取全文'),
        ));
      }

      wrap.appendChild(pad);
      return wrap;
    }

    function dateInput() {
      return on(el('input', { class: 'ai-in', id: 'ai-date', type: 'date', value: st.date }),
        'change', e => { if (e.target.value) st.date = e.target.value; });
    }

    function modeBtn(mode, label) {
      return el('button', {
        type: 'button',
        'aria-pressed': st.mode === mode ? 'true' : 'false',
        id: 'ai-mode-' + mode,
        onclick: () => { if (st.mode !== mode) { st.mode = mode; st.prompt = ''; render(); } },
      }, label);
    }

    function sectionPaste() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec' }, '二 · 貼上 AI 回覆'));
      const pad = el('div', { class: 'ai-pad' });

      const ta = on(el('textarea', {
        class: 'ai-ta', id: 'ai-reply', rows: '6',
        placeholder: '把 AI 回的整段 JSON 貼進來。被三個反引號包住、前後有說明文字都沒關係。',
      }), 'input', e => { st.reply = e.target.value; });
      ta.value = st.reply;
      pad.appendChild(ta);

      pad.appendChild(el('div', { class: 'ai-mt10' },
        el('button', { class: 'ai-btn', id: 'ai-parse', type: 'button', onclick: parse }, '解析')));

      if (st.parseError) {
        pad.appendChild(el('div', { class: 'ai-bad', id: 'ai-errors' },
          el('div', { class: 'ai-bad-h' }, '讀不出 JSON：' + st.parseError.error),
          el('ul', {}, el('li', {}, st.parseError.detail)),
        ));
      } else if (st.errors) {
        pad.appendChild(el('div', { class: 'ai-bad', id: 'ai-errors' },
          el('div', { class: 'ai-bad-h' }, `驗證沒過，${st.errors.length} 條錯誤，一筆都不會寫入`),
          el('ul', {}, ...st.errors.map(m => el('li', {}, m))),
          el('div', { class: 'ai-note' }, '把這幾條貼回去叫 AI 重出一次，比自己手改快。'),
        ));
      } else if (st.pending && st.fixes && st.fixes.length) {
        pad.appendChild(el('div', { class: 'ai-ok', id: 'ai-parse-ok', dataset: { testid: 'ai-fixes' } },
          `驗證通過：${st.pending.items.length} 筆項目，` +
          `要記到 ${st.pending.payload.date} 的${mealLabel(st.pending.payload.meal)}。還沒寫入。`,
          el('ul', { style: { margin: '8px 0 0 18px' } },
            ...st.fixes.map(f => el('li', {}, f)))));
      } else if (st.pending) {
        pad.appendChild(el('div', { class: 'ai-ok', id: 'ai-parse-ok' },
          `驗證通過：${st.pending.items.length} 筆項目，` +
          `要記到 ${st.pending.payload.date} 的${mealLabel(st.pending.payload.meal)}。還沒寫入。`));
      }

      wrap.appendChild(pad);
      return wrap;
    }

    function sectionDiff() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec' }, '三 · 寫入前差異預覽'));
      const pad = el('div', { class: 'ai-pad' });

      if (!st.pending) {
        pad.appendChild(el('div', { class: 'ai-empty', id: 'ai-diff-empty' },
          '還沒有待寫入的差異。AI 回覆要先過驗證這一關，格式有問題一筆都不會進資料庫。'));
        wrap.appendChild(pad);
        return wrap;
      }

      const { payload, items, before, after } = st.pending;

      pad.appendChild(el('div', { class: 'ai-cap' },
        `${payload.date} · ${mealLabel(payload.meal)} · 新增 ${items.length} 筆`));

      const body = el('tbody', {}, ...payload.items.map(it => el('tr', {},
        el('td', {},
          it.name,
          el('div', { class: 'ai-note ai-mt3' },
            `${n0(it.grams)} g · 熱量區間 ${n0(it.kcal_low)}–${n0(it.kcal_high)} kcal · ` +
            `把握 ${CONF_LABEL[it.confidence] || '未標'}`),
          el('div', { class: 'ai-note ai-mt3' },
            `脂肪 ${n1(it.fat).toFixed(1)} g · 碳水 ${n1(it.carb).toFixed(1)} g · ` +
            `鈉 ${it.sodium == null ? '未估' : n0(it.sodium) + ' mg'}`)),
        el('td', { class: 'r ai-mono' }, String(n0(it.kcal))),
        el('td', { class: 'r ai-mono' }, n1(it.protein).toFixed(1)),
      )));

      pad.appendChild(el('table', { class: 'ai-tbl', id: 'ai-diff-table' },
        el('thead', {}, el('tr', {},
          el('th', {}, '要新增的項目'),
          el('th', { class: 'r' }, 'kcal'),
          el('th', { class: 'r' }, '蛋白 g'),
        )),
        body,
      ));

      pad.appendChild(el('div', { class: 'ai-sum' },
        sumCell('熱量加總', 'ai-sum-kcal', n0(before.kcal), n0(after.kcal), 'kcal'),
        sumCell('蛋白加總', 'ai-sum-protein', n1(before.protein).toFixed(1), n1(after.protein).toFixed(1), 'g'),
      ));

      if (payload.notes) {
        pad.appendChild(el('div', { class: 'ai-note' }, 'AI 的備註：' + payload.notes));
      }

      pad.appendChild(el('div', { class: 'ai-acts' },
        disableIf(el('button', {
          class: 'ai-btn-s', id: 'ai-commit', type: 'button', onclick: commit,
        }, st.writing ? '寫入中…' : `確認寫入 ${items.length} 筆`), st.writing),
        disableIf(el('button', {
          class: 'ai-btn', id: 'ai-cancel', type: 'button',
          onclick: () => { st.pending = null; render(); },
        }, '取消'), st.writing),
      ));

      wrap.appendChild(pad);
      return wrap;
    }

    function sumCell(label, id, beforeV, afterV, unit) {
      return el('div', {},
        el('div', { class: 'ai-sum-k' }, label),
        el('div', { class: 'ai-sum-v', id },
          el('span', { 'data-before': String(beforeV) }, String(beforeV)),
          el('span', { class: 'ai-arrow' }, ' → '),
          el('span', { class: 'ai-delta', 'data-after': String(afterV) }, String(afterV)),
          el('span', { class: 'ai-arrow' }, ' ' + unit),
        ));
    }

    render();
    return () => { clear(root); };
  },
};

function withItems(day, meal, items) {
  const meals = {};
  for (const m of MEALS) meals[m.key] = (day.meals && day.meals[m.key]) || [];
  meals[meal] = meals[meal].concat(items);
  return Object.assign({}, day, { meals });
}

function on(node, ev, fn) {
  node.addEventListener(ev, fn);
  return node;
}

function disableIf(node, flag) {
  if (flag) node.disabled = true;
  return node;
}

function mealLabel(key) {
  const hit = MEALS.find(m => m.key === key);
  return hit ? hit.label : key;
}
