import { el, clear, fmt, toast } from '../ui.js';
import { SOURCES } from '../schema.js';

const STYLE_ID = 'slim-body-style';

const CSS = `
.sb { color: var(--ink); background: var(--paper); font-family: var(--font-sans); }
.sb-head { padding: 10px 18px 12px; border-bottom: 1px solid var(--line); }
.sb-h1 { font-size: 19px; font-weight: 700; letter-spacing: 0.5px; }
.sb-sub { font-size: 13px; color: var(--ink-70); margin-top: 2px; }
.sb-pad { padding: 0 18px; }
.sb-tabs { display: flex; }
.sb-tab { flex: 1; padding: 11px 14px; text-align: left; background: transparent; border: 0; border-bottom: 1px solid var(--line); color: var(--ink-70); font-family: inherit; cursor: pointer; }
.sb-tab + .sb-tab { border-left: 1px solid var(--line); }
.sb-tab[aria-selected="true"] { background: var(--card); color: var(--ink); border-bottom: 3px solid var(--ink); }
.sb-tab-t { display: block; font-size: 14px; font-weight: 400; line-height: 1.4; }
.sb-tab[aria-selected="true"] .sb-tab-t { font-weight: 700; }
.sb-tab-s { display: block; font-size: 12px; color: var(--ink-62); margin-top: 2px; font-variant-numeric: tabular-nums; }
.sb-alert { margin: 0; padding: 13px 18px; background: var(--alert-soft); border-top: 3px solid var(--alert); border-bottom: 1px solid var(--alert); }
.sb-alert-t { font-size: 15px; font-weight: 700; color: var(--alert-ink); }
.sb-alert-b { font-size: 14px; line-height: 1.75; color: var(--ink); margin-top: 4px; }
.sb-table { width: 100%; border-collapse: collapse; }
.sb-table th { font-size: 12px; font-weight: 500; color: var(--ink-62); text-align: left; padding: 7px 0; border-bottom: 1px solid var(--line-strong); letter-spacing: 1px; }
.sb-table td { font-size: 14px; padding: 9px 0; border-bottom: 1px solid var(--line-faint); }
.sb-r { text-align: right; }
.sb-num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
.sb-range { color: var(--ink-62); font-size: 13px; }
.sb-st { font-size: 13px; }
.sb-st-ok { color: var(--ink-62); }
.sb-st-warn { color: var(--accent-ink); font-weight: 700; }
.sb-st-alert { color: var(--alert-ink); font-weight: 700; }
.sb-st-mute { color: var(--line-strong); }
.sb-note { font-size: 14px; line-height: 1.8; color: var(--ink-70); }
.sb-lead { border-top: 2px solid var(--ink); margin-top: 14px; padding-top: 12px; }
.sb-sec { font-size: 13px; font-weight: 700; color: var(--ink-70); letter-spacing: 2px; padding: 18px 0 8px; }
.sb-btn, .sb-btn-solid { display: block; width: 100%; border: 1px solid var(--ink); font-family: inherit; font-size: 15px; font-weight: 700; padding: 13px 0; letter-spacing: 1px; cursor: pointer; }
.sb-btn { background: transparent; color: var(--ink); }
.sb-btn-solid { background: var(--ink); color: var(--paper); }
.sb-actions { padding: 16px 0 26px; display: grid; gap: 10px; }
.sb-form { border-top: 3px solid var(--ink); background: var(--card); padding: 14px 18px 22px; }
.sb-form-h { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; }
.sb-form-t { font-size: 17px; font-weight: 700; letter-spacing: 1px; }
.sb-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
.sb-row label { font-size: 14px; }
.sb-row .sb-unit { font-size: 13px; color: var(--ink-62); width: 34px; }
.sb-in { width: 104px; background: transparent; border: 0; border-bottom: 1px solid var(--line-strong); color: var(--ink); font-family: var(--font-mono); font-size: 15px; text-align: right; padding: 5px 2px; }
.sb-in:focus { outline: 2px solid var(--ink); outline-offset: 2px; }
.sb-sel { background: var(--paper); color: var(--ink); border: 1px solid var(--line-strong); font-family: inherit; font-size: 14px; padding: 7px 8px; }
.sb-foot { font-size: 13px; color: var(--ink-62); padding: 8px 0 0; line-height: 1.7; }
.sb-hint { font-size: 13px; line-height: 1.7; color: var(--ink-70); margin: 10px 0 0; }
`;

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

const r1 = (n) => Math.round(n * 10) / 10;

const SPECS = {
  weightKg: { min: 51.6, max: 66.9, dir: 'band', unit: 'kg' },
  bmi: { min: 18.5, max: 24, dir: 'band', unit: '' },
  bodyFatPct: { min: 21, max: 35, dir: 'ceiling', pct: true },
  fatMassKg: { min: 11.0, max: 22.2, dir: 'ceiling', unit: 'kg' },
  muscleKg: { min: 38.5, max: 43.8, dir: 'floor', unit: 'kg' },
  smmKg: { min: 20.5, max: 25.8, dir: 'floor', unit: 'kg' },
  visceral: { min: null, max: 10, dir: 'ceiling', unit: '' },
  ecwRatio: { min: 35, max: 40, dir: 'ceiling', pct: true },
};

const NEAR_FLOOR = 0.08;

// 體內年齡沒有「理想區間」，它的基準就是實際年齡，所以不走 SPECS 那套帶上下界的判定。
function metabolicAgeStatus(value, profile) {
  const actual = profile && Number.isFinite(profile.age) ? profile.age : null;
  if (value == null || actual == null) return { text: '—', tone: 'mute' };
  const gap = r1(value - actual);
  if (gap > 0) return { text: '比實際大 ' + gap + ' 歲', tone: 'alert' };
  if (gap < 0) return { text: '比實際小 ' + r1(-gap) + ' 歲', tone: 'ok' };
  return { text: '與實際相符', tone: 'ok' };
}

export function statusOf(value, spec) {
  if (value == null || !spec || (spec.min == null && spec.max == null)) {
    return { text: '—', tone: 'mute' };
  }
  const unit = spec.pct ? '點' : spec.unit;
  const tail = unit ? ' ' + unit : '';
  if (spec.max != null && value > spec.max) {
    const verb = spec.pct ? '超標 ' : '超出 ';
    return { text: verb + r1(value - spec.max) + tail, tone: 'alert' };
  }
  if (spec.min != null && value < spec.min) {
    return { text: '低於下緣 ' + r1(spec.min - value) + tail, tone: 'alert' };
  }
  if (spec.dir === 'floor' && spec.min != null && spec.max != null) {
    if (value - spec.min <= (spec.max - spec.min) * NEAR_FLOOR) {
      return { text: '貼在下緣', tone: 'warn' };
    }
  }
  return { text: '範圍內', tone: 'ok' };
}

function rangeText(spec) {
  if (!spec) return '—';
  if (spec.min == null && spec.max != null) return '< ' + spec.max;
  if (spec.min != null && spec.max == null) return '> ' + spec.min;
  if (spec.min == null) return '—';
  return spec.min + '–' + spec.max;
}

const d1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

const GYM_ROWS = [
  { label: '體重', unit: 'kg', dec: 1, spec: SPECS.weightKg, get: (m) => m.weightKg },
  { label: 'BMI', unit: '', dec: 1, spec: SPECS.bmi, get: (m, p) => (m.weightKg == null || !p.heightCm ? null : d1(m.weightKg / Math.pow(p.heightCm / 100, 2))) },
  { label: '體脂率', unit: '%', dec: 1, spec: SPECS.bodyFatPct, get: (m) => m.bodyFatPct },
  { label: '體脂肪量', unit: 'kg', dec: 1, spec: SPECS.fatMassKg, get: (m) => (m.weightKg == null || m.bodyFatPct == null ? null : d1(m.weightKg * m.bodyFatPct / 100)) },
  { label: '肌肉量', unit: 'kg', dec: 1, spec: SPECS.muscleKg, get: (m) => m.muscleKg },
  { label: '骨骼肌 SMM', unit: 'kg', dec: 1, spec: SPECS.smmKg, get: (m) => m.smmKg },
  { label: '除脂體重', unit: 'kg', dec: 1, spec: null, get: (m) => m.ffmKg },
  { label: '基礎代謝率', unit: 'kcal', dec: 0, spec: null, get: (m) => m.bmrKcal },
  { label: '內臟脂肪指數', unit: '', spec: SPECS.visceral, get: (m) => m.visceral },
  { label: '細胞外液比例', unit: '%', dec: 1, spec: SPECS.ecwRatio, get: (m) => m.ecwRatio },
  {
    label: '體內年齡',
    unit: '歲',
    dec: 0,
    spec: null,
    get: (m) => m.metabolicAge,
    ideal: (p) => (Number.isFinite(p.age) ? String(p.age) : '—'),
    status: metabolicAgeStatus,
  },
];

const HOME_ROWS = [
  { label: '體重', unit: 'kg', dec: 1, get: (m) => m.weightKg },
  { label: '體脂率', unit: '%', dec: 1, get: (m) => m.bodyFatPct },
];

const GIRTHS = [
  { key: 'waistCm', label: '腰圍' },
  { key: 'armCm', label: '臂圍' },
  { key: 'hipCm', label: '臀圍' },
  { key: 'thighCm', label: '大腿圍' },
  { key: 'calfCm', label: '小腿圍' },
];

const GYM_FIELDS = [
  { key: 'weightKg', label: '體重', unit: 'kg', step: 0.1 },
  { key: 'bodyFatPct', label: '體脂率', unit: '%', step: 0.1 },
  { key: 'muscleKg', label: '肌肉量', unit: 'kg', step: 0.1 },
  { key: 'smmKg', label: '骨骼肌 SMM', unit: 'kg', step: 0.1 },
  { key: 'ffmKg', label: '除脂體重', unit: 'kg', step: 0.1 },
  { key: 'bmrKcal', label: '基礎代謝率', unit: 'kcal', step: 1 },
  { key: 'visceral', label: '內臟脂肪指數', unit: '', step: 1 },
  { key: 'ecwRatio', label: '細胞外液比例', unit: '%', step: 0.1 },
  { key: 'metabolicAge', label: '體內年齡', unit: '歲', step: 1 },
];

const HOME_FIELDS = [
  { key: 'weightKg', label: '體重', unit: 'kg', step: 0.1 },
  { key: 'bodyFatPct', label: '體脂率', unit: '%', step: 0.1 },
];

const GIRTH_FIELDS = GIRTHS.map((g) => ({ key: g.key, label: g.label, unit: 'cm', step: 0.1 }));

export function muscleDrop(series) {
  const pts = series.filter((m) => m.muscleKg != null);
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  if (last.muscleKg >= prev.muscleKg) return null;
  return { from: prev, to: last, delta: r1(prev.muscleKg - last.muscleKg) };
}

function kg(n) {
  return n == null ? '—' : fmt.kg(n) + ' kg';
}

function valueCell(v, unit, dec) {
  if (v == null) return '—';
  const n = dec == null ? v : v.toFixed(dec);
  return n + (unit ? ' ' + unit : '');
}

export default {
  id: 'body',
  label: '身體',

  async mount(container, ctx) {
    ensureStyle();

    const state = {
      source: 'gym',
      formOpen: false,
      formSource: 'gym',
      formDate: ctx.date,
      draft: {},
      metrics: [],
    };

    async function load() {
      state.metrics = await ctx.store.listMetrics('2000-01-01', ctx.date);
    }

    function seriesOf(source) {
      return state.metrics.filter((m) => m.source === source);
    }

    function latestOf(source) {
      const s = seriesOf(source);
      return s.length ? s[s.length - 1] : null;
    }

    async function loadDraft() {
      const got = await ctx.store.getMetrics(state.formDate);
      const existing = got ? got[state.formSource] : null;
      const draft = {};
      const fields = (state.formSource === 'gym' ? GYM_FIELDS : HOME_FIELDS).concat(GIRTH_FIELDS);
      fields.forEach((f) => {
        draft[f.key] = existing && existing[f.key] != null ? String(existing[f.key]) : '';
      });
      state.draft = draft;
    }

    function parseDraft() {
      const out = {
        date: state.formDate,
        source: state.formSource,
        weightKg: null, bodyFatPct: null, muscleKg: null, smmKg: null,
        ffmKg: null, bmrKcal: null, visceral: null, ecwRatio: null, metabolicAge: null,
        waistCm: null, armCm: null, hipCm: null, thighCm: null, calfCm: null,
        note: '',
      };
      Object.keys(state.draft).forEach((k) => {
        const raw = String(state.draft[k]).trim();
        if (raw === '') return;
        const n = Number(raw);
        if (Number.isFinite(n)) out[k] = n;
      });
      return out;
    }

    function machineTabs() {
      return el('div', { class: 'sb-tabs', role: 'tablist' },
        ...['gym', 'home'].map((id) => {
          const latest = latestOf(id);
          const count = seriesOf(id).length;
          return el('button', {
            class: 'sb-tab',
            role: 'tab',
            'aria-selected': String(id === state.source),
            dataset: { machine: id },
            onclick: () => { state.source = id; render(); },
          },
            el('span', { class: 'sb-tab-t' }, SOURCES[id]),
            el('span', { class: 'sb-tab-s' }, latest ? latest.date + ' · 共 ' + count + ' 筆' : '尚無資料'));
        }));
    }

    function alertBlock() {
      const gym = muscleDrop(seriesOf('gym'));
      const home = gym ? null : muscleDrop(seriesOf('home'));
      const drop = gym || home;
      if (!drop) return null;
      const where = gym ? SOURCES.gym : SOURCES.home;
      return el('div', { class: 'sb-alert', dataset: { muscleAlert: '1' }, role: 'alert' },
        el('div', { class: 'sb-alert-t' }, '肌肉量下降 ' + drop.delta + ' kg'),
        el('div', { class: 'sb-alert-b' },
          where + '：' + drop.from.date + ' ' + kg(drop.from.muscleKg) + ' → ' + drop.to.date + ' ' + kg(drop.to.muscleKg) +
          '。不管體重掉得多漂亮，先把熱量拉回去、蛋白吃滿 ' + (ctx.profile.proteinTargetG || 99) + ' g。要減的是脂肪，肌肉一公斤都不能掉。'));
    }

    function metricTable(rows, metric) {
      return el('table', { class: 'sb-table' },
        el('thead', {},
          el('tr', {},
            el('th', {}, '項目'),
            el('th', { class: 'sb-r' }, '實測'),
            el('th', { class: 'sb-r' }, '理想'),
            el('th', { class: 'sb-r' }, '狀態'))),
        el('tbody', {},
          ...rows.map((row) => {
            const v = metric ? row.get(metric, ctx.profile) : null;
            const st = row.status ? row.status(v, ctx.profile)
              : row.spec ? statusOf(v, row.spec) : { text: '—', tone: 'mute' };
            return el('tr', { dataset: { metricRow: row.label } },
              el('td', {}, row.label),
              el('td', { class: 'sb-r sb-num' }, valueCell(v, row.unit, row.dec)),
              el('td', { class: 'sb-r sb-num sb-range' }, row.ideal ? row.ideal(ctx.profile) : rangeText(row.spec)),
              el('td', { class: 'sb-r sb-st sb-st-' + st.tone, dataset: { status: row.label } }, st.text));
          })));
    }

    function girthBlock(metric) {
      const waist = metric ? metric.waistCm : null;
      const hip = metric ? metric.hipCm : null;
      const whr = waist != null && hip ? (waist / hip).toFixed(2) : null;
      const whtr = waist != null && ctx.profile.heightCm ? (waist / ctx.profile.heightCm).toFixed(2) : null;
      return el('div', {},
        el('div', { class: 'sb-sec' }, '圍度'),
        el('table', { class: 'sb-table' },
          el('tbody', {},
            ...GIRTHS.map((g) => el('tr', {},
              el('td', {}, g.label),
              el('td', { class: 'sb-r sb-num' }, metric && metric[g.key] != null ? metric[g.key].toFixed(1) + ' cm' : '待量'))),
            el('tr', {},
              el('td', {}, '腰臀比 · 腰圍 ÷ 臀圍'),
              el('td', { class: 'sb-r sb-num', dataset: { derived: 'whr' } }, whr == null ? '需要腰圍與臀圍' : whr)),
            el('tr', {},
              el('td', {}, '腰高比 · 身高 ' + ctx.profile.heightCm + ' cm'),
              el('td', { class: 'sb-r sb-num', dataset: { derived: 'whtr' } }, whtr == null ? '需要腰圍' : whtr)))));
    }

    function field(f) {
      return el('div', { class: 'sb-row' },
        el('label', { for: 'sb-f-' + f.key }, f.label),
        el('div', { style: 'display:flex;align-items:baseline;gap:6px' },
          el('input', {
            class: 'sb-in',
            id: 'sb-f-' + f.key,
            type: 'number',
            step: String(f.step),
            inputmode: 'decimal',
            placeholder: '留白不存',
            value: state.draft[f.key] || '',
            oninput: (e) => { state.draft[f.key] = e.target.value; },
          }),
          el('span', { class: 'sb-unit' }, f.unit)));
    }

    function machineSelect() {
      const sel = el('select', {
        class: 'sb-sel', id: 'sb-f-src',
        onchange: async (e) => { state.formSource = e.target.value; await loadDraft(); render(); },
      },
        ...['gym', 'home'].map((id) => el('option', { value: id }, SOURCES[id])));
      sel.value = state.formSource;
      return sel;
    }

    function formBlock() {
      const fields = (state.formSource === 'gym' ? GYM_FIELDS : HOME_FIELDS).concat(GIRTH_FIELDS);
      return el('div', { class: 'sb-form', dataset: { form: '1' } },
        el('div', { class: 'sb-form-h' },
          el('div', { class: 'sb-form-t' }, '記一次量測'),
          el('button', { class: 'sb-btn', style: 'width:auto;border:0;font-size:14px;font-weight:400;color:var(--ink-62)', onclick: () => { state.formOpen = false; render(); } }, '關閉')),
        el('div', { class: 'sb-row' },
          el('label', { for: 'sb-f-src' }, '機器'),
          machineSelect()),
        el('div', { class: 'sb-row' },
          el('label', { for: 'sb-f-date' }, '日期'),
          el('input', {
            class: 'sb-sel', id: 'sb-f-date', type: 'date', max: ctx.date, value: state.formDate,
            onchange: async (e) => { state.formDate = e.target.value || ctx.date; await loadDraft(); render(); },
          })),
        ...fields.map(field),
        el('p', { class: 'sb-hint' }, '留白的欄位不會寫入（存成 null），不會變成 0。日期可以往前選，補記過去的量測。'),
        el('div', { class: 'sb-actions' },
          el('button', {
            class: 'sb-btn-solid', dataset: { save: '1' },
            onclick: async (e) => {
              e.target.disabled = true;
              await ctx.store.setMetric(parseDraft());
              state.formOpen = false;
              state.source = state.formSource;
              await load();
              render();
              toast('已存入 ' + SOURCES[state.formSource] + ' ' + state.formDate, 'ok');
            },
          }, '存檔')));
    }

    function verdictText(metric) {
      const bf = statusOf(metric.bodyFatPct, SPECS.bodyFatPct);
      const mu = statusOf(metric.muscleKg, SPECS.muscleKg);
      const w = statusOf(metric.weightKg, SPECS.weightKg);
      const hidden = bf.tone === 'alert' && w.tone === 'ok';
      const fat = metric.weightKg != null && metric.bodyFatPct != null
        ? r1(metric.weightKg * metric.bodyFatPct / 100 - SPECS.fatMassKg.max) : null;
      return (hidden ? '體重' + w.text + '、體脂' + bf.text + '、肌肉' + mu.text + '：這是隱性肥胖型的形狀。' : '體重' + w.text + '、體脂' + bf.text + '、肌肉' + mu.text + '。')
        + (fat != null && fat > 0 ? '要掉的是那 ' + fat + ' kg 脂肪，' : '要掉的是脂肪，')
        + (metric.muscleKg != null ? metric.muscleKg + ' kg 肌肉一公斤都不能動。' : '肌肉一公斤都不能動。');
    }

    function gymBody(metric) {
      if (!metric) {
        return el('div', { class: 'sb-pad', style: 'padding-top:18px' },
          el('p', { class: 'sb-note' }, SOURCES.gym + ' 還沒有任何一筆。這台是大目標的基準，看絕對值；家裡那台的數值和它有系統性偏差，兩台分開存、分開看。'));
      }
      return el('div', { class: 'sb-pad' },
        el('p', { class: 'sb-note', style: 'padding:10px 0 2px' }, '量測日 ' + metric.date + ' · 這台看絕對值與目標達成'),
        metricTable(GYM_ROWS, metric),
        el('div', { class: 'sb-lead' },
          el('p', { class: 'sb-note' }, verdictText(metric))),
        girthBlock(metric));
    }

    function homeBody(metric) {
      return el('div', { class: 'sb-pad' },
        el('p', { class: 'sb-note', style: 'padding:12px 0 2px' },
          '這台只看趨勢，不看絕對值。它和 ' + SOURCES.gym + ' 有系統性偏差，所以兩台分開存、圖上也是兩條獨立的線，數字不能互相比較，也不能拿來對第一階段目標。'),
        metric
          ? metricTable(HOME_ROWS.map((r) => Object.assign({}, r, { spec: null })), metric)
          : el('p', { class: 'sb-note', style: 'padding-top:10px' }, '還沒有任何一筆。'),
        girthBlock(metric));
    }

    function render() {
      clear(container);
      const metric = latestOf(state.source);
      const alertEl = alertBlock();
      container.appendChild(el('section', { class: 'sb' },
        el('div', { class: 'sb-head' },
          el('div', { class: 'sb-h1' }, '身體'),
          el('div', { class: 'sb-sub' }, '兩台機器分開存、分開看，數值不互通')),
        machineTabs(),
        alertEl || el('span', { style: 'display:none' }),
        state.source === 'gym' ? gymBody(metric) : homeBody(metric),
        state.formOpen
          ? formBlock()
          : el('div', { class: 'sb-pad' },
            el('div', { class: 'sb-actions' },
              el('button', {
                class: 'sb-btn-solid', dataset: { openForm: '1' },
                onclick: async () => {
                  state.formOpen = true;
                  state.formSource = state.source;
                  state.formDate = ctx.date;
                  await loadDraft();
                  render();
                },
              }, '記一次量測'),
              el('button', { class: 'sb-btn', onclick: () => ctx.navigate('trend', { metric: 'weight' }) }, '看趨勢圖')))));
    }

    await load();
    render();
  },
};
