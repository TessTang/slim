import { el, clear, fmt, toast } from '../ui.js';
import { emptyMetric } from '../schema.js';
import { rangeOf, personAge } from '../ranges.js';
import { TK, SANS, MONO } from '../tokens.js';
import { card, cardFlush, solidBtn, ghostBtn, sunkInput, pill, sectionLabelStyle, SUNK } from '../skin.js';
import { goalGaps } from '../goal-line.js';
import { machineName, primaryOf, sourcesOf, machinesOf, typeOf } from '../machines.js';
import { chosenOf, girthOf, putGirth } from '../girths.js';
import { refButton } from '../reflight.js';
import { reportImport } from '../report-import.js';
import { viewPref, setViewPref } from '../view-prefs.js';
import { syncProtein } from '../protein-sync.js';

const E = el;

const r1 = (n) => Math.round(n * 10) / 10;

const NEAR_FLOOR = 0.08;

// 體內年齡沒有「理想區間」，它的基準就是實際年齡，所以不走 ranges.js 那套帶上下界的判定。
function metabolicAgeStatus(value, profile, today) {
  const actual = personAge(profile, today);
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
  if (spec.whole) value = Math.round(value);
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
  { label: '體重', unit: 'kg', dec: 1, range: 'weightKg', get: (m) => m.weightKg },
  { label: 'BMI', unit: '', dec: 1, range: 'bmi', get: (m, p) => (m.weightKg == null || !p.heightCm ? null : d1(m.weightKg / Math.pow(p.heightCm / 100, 2))) },
  { label: '體脂率', unit: '%', dec: 1, range: 'bodyFatPct', get: (m) => m.bodyFatPct },
  { label: '體脂肪量', unit: 'kg', dec: 1, range: 'fatMassKg', get: (m) => (m.weightKg == null || m.bodyFatPct == null ? null : d1(m.weightKg * m.bodyFatPct / 100)) },
  { label: '肌肉量', unit: 'kg', dec: 1, range: 'muscleKg', get: (m) => m.muscleKg },
  { label: '骨骼肌 SMM', unit: 'kg', dec: 1, range: 'smmKg', get: (m) => m.smmKg },
  { label: '除脂體重', unit: 'kg', dec: 1, get: (m) => m.ffmKg },
  { label: '基礎代謝率', unit: 'kcal', dec: 0, get: (m) => m.bmrKcal },
  { label: '內臟脂肪指數', unit: '', range: 'visceral', get: (m) => m.visceral },
  { label: '細胞外液比例', unit: '%', dec: 1, range: 'ecwRatio', get: (m) => m.ecwRatio },
  {
    label: '體內年齡',
    unit: '歲',
    dec: 0,
    get: (m) => m.metabolicAge,
    ideal: (p, today) => { const a = personAge(p, today); return a === null ? '—' : String(a); },
    status: metabolicAgeStatus,
  },
];

const BASIC_ROWS = ['體重', 'BMI', '體脂率', '體脂肪量'];
const HOME_ROWS = [
  { label: '體重', unit: 'kg', dec: 1, get: (m) => m.weightKg },
  { label: '體脂率', unit: '%', dec: 1, get: (m) => m.bodyFatPct },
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

// 狀態 pill 的配色：ok 用卡片裡那層凹面、warn/alert 用對應的字色淡底、mute 用最淡的墨。
const STATUS_TONE = {
  ok: { bg: TK.cardSunk, fg: TK.ink70 },
  warn: { bg: TK.accentSoft, fg: TK.accentInk },
  alert: { bg: TK.alertSoft, fg: TK.alertInk },
  mute: { bg: TK.cardSunk, fg: TK.ink40 },
};

function statusPill(st) {
  const tone = STATUS_TONE[st.tone] || STATUS_TONE.mute;
  // 膠囊只留給「短、而且要被看見」的狀態。長句子塞進膠囊會折行，
  // 「—」包一層灰膠囊則比它要傳達的訊息重——兩種都改成純文字。
  const plain = st.tone === 'mute' || String(st.text).length > 6;
  if (plain) {
    return E('span', { style: { color: tone.fg, fontSize: '13px', fontWeight: '700' } }, st.text);
  }
  return E('span', { style: pill({ background: tone.bg, color: tone.fg }) }, st.text);
}

function th(text, align) {
  return E('th', {
    style: {
      fontSize: '12px', fontWeight: '500', color: TK.ink62, textAlign: align || 'left',
      padding: '7px 0', borderBottom: `1px solid ${TK.lineStrong}`, letterSpacing: '1px',
    },
  }, text);
}

function td(content, align, extra, props) {
  const style = Object.assign(
    { fontSize: '14px', padding: '9px 0', borderBottom: `1px solid ${TK.lineFaint}`, textAlign: align || 'left' },
    extra || {});
  return E('td', Object.assign({ style }, props || {}), content);
}

export default {
  id: 'body',
  label: '身體',

  async mount(container, ctx) {
    const state = {
      // 看哪一台磅秤要活過切日期（mount 會整支重跑，原因見 view-prefs.js 檔頭）。
      source: primaryOf(ctx.profile),
      reportOpen: false,
      formOpen: false,
      formSource: primaryOf(ctx.profile),
      formDate: ctx.date,
      draft: {},
      draftError: '',
      draftLoading: false,
      existing: null,
      metrics: [],
    };

    const main = primaryOf(ctx.profile);
    let ids = [];            // 清單上的機器，加上已移除但還有紀錄的
    const girths = chosenOf(ctx.profile);
    const girthFields = girths.map((g) => ({ ...g, unit: 'cm', step: 0.1, girth: true }));
    const nameOf = (id) => machineName(ctx.profile, id);
    const fieldsOf = (id) => (typeOf(ctx.profile, id) === 'pro' ? GYM_FIELDS : HOME_FIELDS).concat(girthFields);

    async function load() {
      state.metrics = await ctx.store.listMetrics('2000-01-01', ctx.date);
      ids = sourcesOf(ctx.profile, state.metrics);
      if (!ids.includes(state.source)) state.source = main;
    }

    function seriesOf(source) {
      return state.metrics.filter((m) => m.source === source);
    }

    function latestOf(source) {
      const s = seriesOf(source);
      return s.length ? s[s.length - 1] : null;
    }

    // 讀不到那天的紀錄就不給存：表單會是空白的，存下去等於用空白蓋掉原本那一筆。
    // 換日期或機器時要等新的那一筆讀回來。讀取期間鎖住存檔鈕，而且只認最後一次的結果，
    // 否則甲日的數字與備註會被存到乙日去。
    let draftSeq = 0;
    async function loadDraft() {
      const seq = ++draftSeq;
      let got = null;
      let failed = '';
      state.draftError = '';
      state.draftLoading = true;
      state.draft = {};
      state.existing = null;
      renderFields();
      try {
        got = await ctx.store.strict.getMetrics(state.formDate, [state.formSource]);
      } catch (err) {
        failed = String((err && err.message) || err);
      }
      if (seq !== draftSeq) return;
      state.draftError = failed;
      state.draftLoading = false;
      const existing = got ? got[state.formSource] : null;
      const draft = {};
      const fields = fieldsOf(state.formSource);
      fields.forEach((f) => {
        const v = !existing ? null : f.girth ? girthOf(existing, f.key) : existing[f.key];
        draft[f.key] = v != null ? String(v) : '';
      });
      draft.note = (existing && existing.note) || '';
      state.asking = false;
      state.draft = draft;
      state.existing = existing;
      renderFields();
    }

    function parseDraft() {
      // 從原本那一筆開始改：表單上沒有的欄位要帶著走，不能存成空的。
      const out = { ...emptyMetric(state.formDate, state.formSource), ...(state.existing || {}) };
      fieldsOf(state.formSource).forEach((f) => {
        const raw = String(state.draft[f.key] ?? '').trim();
        const n = raw === '' ? null : Number(raw);
        if (n !== null && !Number.isFinite(n)) return;
        if (f.girth) putGirth(out, f.key, n); else out[f.key] = n;
      });
      out.note = String(state.draft.note || '').trim();
      return out;
    }

    function machineTabs() {
      return E('div', { role: 'tablist', style: card({ display: 'grid', gridTemplateColumns: ids.length > 1 ? '1fr 1fr' : '1fr', padding: '6px', gap: '6px' }) },
        ...ids.map((id) => {
          const latest = latestOf(id);
          const count = seriesOf(id).length;
          const selected = id === state.source;
          return E('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': String(selected),
            dataset: { machine: id },
            onclick: () => { state.source = id; setViewPref('body.source', id); render(); },
            style: {
              flex: '1', border: '0', borderRadius: '14px', fontFamily: SANS, cursor: 'pointer',
              textAlign: 'left', padding: '10px 12px',
              background: selected ? TK.cardSunk : 'transparent',
              boxShadow: selected ? SUNK : 'none',
            },
          },
            E('span', {
              style: pill({
                background: selected ? TK.ink : TK.onBoard,
                color: selected ? TK.paper : TK.ink,
                overflowWrap: 'anywhere',
              }),
            }, nameOf(id)),
            E('span', {
              style: { display: 'block', fontSize: '12px', color: TK.ink62, marginTop: '6px', fontFamily: MONO },
            }, latest ? latest.date + ' · 共 ' + count + ' 筆' : '尚無資料'));
        }));
    }

    function alertBlock() {
      const at = [main, ...ids].find((id) => muscleDrop(seriesOf(id)));
      if (!at) return null;
      const drop = muscleDrop(seriesOf(at));
      const where = nameOf(at);
      return E('div', {
        dataset: { muscleAlert: '1' }, role: 'alert',
        style: card({ background: TK.alertSoft, borderLeft: `4px solid ${TK.alert}`, padding: '13px 16px' }),
      },
        E('div', { style: { fontSize: '15px', fontWeight: '700', color: TK.alertInk } }, '肌肉量下降 ' + drop.delta + ' kg'),
        E('div', { style: { fontSize: '14px', lineHeight: '1.75', color: TK.ink, marginTop: '4px' } },
          where + '：' + drop.from.date + ' ' + kg(drop.from.muscleKg) + ' → ' + drop.to.date + ' ' + kg(drop.to.muscleKg) +
          (ctx.profile.goal === 'cut' ? '。不管體重掉得多漂亮，先把熱量拉回去' : '。先看看熱量和重量訓練夠不夠')
          + (ctx.profile.proteinTargetG ? '，蛋白吃滿 ' + ctx.profile.proteinTargetG + ' g' : '')
          + (ctx.profile.goal === 'cut' ? '。要減的是脂肪，肌肉一公斤都不能掉。' : '。')));
    }

    // 離目標還差多少。橫條的右端就是目標，從採用目標那天開始算。
    function goalBlock() {
      const gaps = goalGaps(ctx.profile, state.metrics);
      if (!gaps.length) return null;
      return E('div', { dataset: { goals: '1' }, style: card({ padding: '14px 16px' }) },
        ...gaps.map((x, i) => E('div', { dataset: { goal: x.key }, style: { marginTop: i ? '14px' : '0' } },
          E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px' } },
            E('span', { style: { fontSize: '14px', color: TK.ink70 } }, `目標${x.label}`),
            E('span', { style: { fontFamily: MONO, fontSize: '16px' } }, x.now === null ? `${x.goal} ${x.unit}` : `${x.now} → ${x.goal} ${x.unit}`)),
          x.now === null ? null : E('div', { style: { height: '12px', background: TK.cardSunk, marginTop: '8px', borderRadius: '999px', boxShadow: SUNK, borderRight: `3px solid ${TK.ink}` } },
            E('div', { style: { height: '12px', width: `${x.pct}%`, background: TK.accent, borderRadius: '999px' } })),
          E('div', { style: { fontSize: '13px', color: TK.ink62, marginTop: '6px' } },
            x.text + (x.now === null ? '' : ` · ${machineName(ctx.profile, x.source)} ${x.date}`)))));
    }

    const hasGoal = () => !!(ctx.profile.goalWeightKg || ctx.profile.goalBodyFatPct);

    function metricTable(rows, metric) {
      return E('div', { style: card({ padding: '4px 14px 10px' }) },
        E('table', { style: { width: '100%', borderCollapse: 'collapse' } },
          E('thead', {}, E('tr', {},
            th('項目'), th('實測', 'right'), th('理想', 'right'), th('狀態', 'right'))),
          E('tbody', {},
            ...rows.map((row) => {
              const v = metric ? row.get(metric, ctx.profile) : null;
              const spec = row.range ? rangeOf(row.range, ctx.profile, metric, ctx.date) : null;
              const st = row.status ? row.status(v, ctx.profile, ctx.date) : statusOf(v, spec);
              return E('tr', { dataset: { metricRow: row.label } },
                td(row.label),
                td(valueCell(v, row.unit, row.dec), 'right', { fontFamily: MONO }),
                td(row.ideal ? row.ideal(ctx.profile, ctx.date) : rangeText(spec), 'right', { fontFamily: MONO, color: TK.ink62, fontSize: '13px' }),
                td(statusPill(st), 'right', {}, { dataset: { status: row.label } }));
            }))));
    }

    function girthBlock(metric) {
      const waist = metric ? metric.waistCm : null;
      const hip = metric ? metric.hipCm : null;
      const whr = waist != null && hip ? (waist / hip).toFixed(2) : null;
      const whtr = waist != null && ctx.profile.heightCm ? (waist / ctx.profile.heightCm).toFixed(2) : null;
      return E('div', {},
        E('div', { style: sectionLabelStyle() }, '圍度'),
        E('div', { style: card({ padding: '4px 14px 10px' }) },
          E('table', { style: { width: '100%', borderCollapse: 'collapse' } },
            E('tbody', {},
              ...girths.map((g) => E('tr', { dataset: { girth: g.key } },
                td(g.label),
                td(girthOf(metric, g.key) !== null ? girthOf(metric, g.key).toFixed(1) + ' cm' : '待量', 'right', { fontFamily: MONO }))),
              E('tr', {},
                td('腰臀比 · 腰圍 ÷ 臀圍'),
                td(whr == null ? '需要腰圍與臀圍' : whr, 'right', { fontFamily: MONO }, { dataset: { derived: 'whr' } })),
              E('tr', {},
                td(ctx.profile.heightCm
                  ? '腰高比 · 身高 ' + ctx.profile.heightCm + ' cm'
                  : '腰高比 · 腰圍 ÷ 身高'),
                td(whtr != null ? whtr : (ctx.profile.heightCm ? '需要腰圍' : '需要身高'),
                  'right', { fontFamily: MONO }, { dataset: { derived: 'whtr' } }))))));
    }

    function field(f) {
      return E('div', {
        style: {
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px',
          padding: '8px 0', borderBottom: `1px solid ${TK.lineFaint}`,
        },
      },
        E('div', { style: { minWidth: '0' } },
          E('label', { for: 'sb-f-' + f.key, style: { fontSize: '14px' } }, f.label),
          f.key === 'waistCm' ? refButton('waist', () => ({ p: ctx.profile, value: Number(state.draft.waistCm) || null }), '腰圍') : null,
          f.tip ? E('div', { style: { fontSize: '12px', lineHeight: '1.5', color: TK.ink62 } }, f.tip) : null),
        E('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px' } },
          E('input', {
            id: 'sb-f-' + f.key,
            type: 'number',
            step: String(f.step),
            inputmode: 'decimal',
            placeholder: '留白不存',
            value: state.draft[f.key] || '',
            disabled: state.draftLoading,   // 讀取中打的字會被讀回來的蓋掉
            oninput: (e) => { state.draft[f.key] = e.target.value; },
            style: sunkInput({ minHeight: '44px', width: '104px', fontFamily: MONO, fontSize: '15px', textAlign: 'right', padding: '8px 10px' }),
          }),
          E('span', { style: { fontSize: '13px', color: TK.ink62, width: '34px' } }, f.unit)));
    }

    function machineSelect() {
      const sel = E('select', {
        id: 'sb-f-src',
        onchange: (e) => { state.formSource = e.target.value; loadDraft(); },
        style: sunkInput({ minHeight: '44px', minWidth: '0', maxWidth: '100%', fontFamily: SANS, fontSize: '14px', padding: '7px 10px' }),
      },
        ...machinesOf(ctx.profile).map((m) => E('option', { value: m.id }, m.name)));
      sel.value = state.formSource;
      return sel;
    }

    function formRow(labelFor, labelText, controlEl) {
      return E('div', {
        style: {
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px',
          padding: '8px 0', borderBottom: `1px solid ${TK.lineFaint}`,
        },
      },
        E('label', { for: labelFor, style: { fontSize: '14px', flex: 'none' } }, labelText),
        controlEl);
    }

    // 機器與日期不重建，只換下面的欄位：日期是一段一段打的，打到一半把那一格換掉，
    // 年份會停在 0002 年。
    let fieldsHost = null;
    function renderFields() {
      if (!fieldsHost) return;
      clear(fieldsHost);
      fieldsHost.append(...formFields());
    }

    // 打到一半的日期（例如 0002 年）不可以拿去讀，也不可以拿去存。
    function pickDate(value) {
      state.dateBad = !value || value < '2000-01-01' || value > ctx.date;
      if (state.dateBad) { draftSeq += 1; state.draftLoading = false; renderFields(); return; }
      state.formDate = value;
      loadDraft();
    }

    function formBlock() {
      fieldsHost = E('div', {}, ...formFields());
      return E('div', { dataset: { form: '1' }, style: card() },
        E('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '10px' } },
          E('div', { style: { fontSize: '17px', fontWeight: '700', letterSpacing: '1px' } }, '記一次量測'),
          E('button', {
            type: 'button',
            onclick: () => { state.formOpen = false; render(); },
            style: ghostBtn({ width: 'auto', padding: '4px 10px', background: 'transparent', boxShadow: 'none', border: '0', color: TK.ink62, fontSize: '14px', fontWeight: '400' }),
          }, '關閉')),
        formRow('sb-f-src', '機器', machineSelect()),
        formRow('sb-f-date', '日期', E('input', {
          id: 'sb-f-date', type: 'date', max: ctx.date, value: state.formDate,
          onchange: (e) => pickDate(e.target.value),
          style: sunkInput({ minHeight: '44px', fontFamily: SANS, fontSize: '14px', padding: '7px 10px' }),
        })),
        fieldsHost);
    }

    function formFields() {
      if (state.dateBad) {
        return [E('p', {
          dataset: { dateBad: '1' },
          style: { fontSize: '14px', lineHeight: '1.7', color: TK.ink70, margin: '10px 0 0' },
        }, '日期還沒選好。請選 ' + ctx.date + ' 或更早的日期。')];
      }
      const fields = fieldsOf(state.formSource);
      return [
        ...fields.map(field),
        formRow('sb-f-note', '備註', E('input', {
          id: 'sb-f-note', type: 'text', maxlength: '100', placeholder: '可以不填',
          value: state.draft.note || '',
          disabled: state.draftLoading,
          oninput: (e) => { state.draft.note = e.target.value; },
          style: sunkInput({ minHeight: '44px', flex: '1', minWidth: '0', fontFamily: SANS, fontSize: '15px', padding: '8px 10px' }),
        })),
        E('p', { style: { fontSize: '13px', lineHeight: '1.7', color: TK.ink70, margin: '10px 0 0' } },
          '留白的欄位不會寫入（存成 null），不會變成 0。日期可以往前選，補記過去的量測。盡量固定同一台機器和時段，早上空腹、上完廁所再量。'),
        state.draftError
          ? E('div', {
            role: 'alert', dataset: { draftError: '1' },
            style: { fontSize: '14px', lineHeight: '1.7', color: TK.alertInk, marginTop: '10px' },
          },
            '讀不到 ' + state.formDate + ' 原本的紀錄，所以先不能存，免得把它蓋掉。' + state.draftError,
            E('button', {
              type: 'button', dataset: { draftRetry: '1' },
              onclick: () => loadDraft(),
              style: ghostBtn({ marginTop: '8px' }),
            }, '再讀一次'))
          : '',
        E('div', { style: { marginTop: '16px' } },
          E('button', {
            type: 'button',
            dataset: { save: '1' },
            disabled: !!state.draftError || state.draftLoading,
            onclick: async (e) => {
              e.target.disabled = true;
              try {
                await ctx.store.strict.setMetric(parseDraft());
              } catch (err) {
                e.target.disabled = false;
                toast('這次沒有存，填的數字還在，請再試一次。' + ((err && err.message) || err), 'alert');
                return;
              }
              state.formOpen = false;
              state.source = state.formSource;
              setViewPref('body.source', state.formSource);
              const more = await followWeight();
              await load();
              render();
              toast('已存入 ' + nameOf(state.formSource) + ' ' + state.formDate + more, 'ok');
            },
            style: solidBtn(),
          }, state.draftLoading ? '讀取中' : '存檔')),
        state.existing && !state.draftLoading ? removeBlock() : '',
      ];
    }

    // 這一天這台機器已經有紀錄才會出現。按第二次才真的刪。
    // 體重變了，蛋白質目標跟著算（只有打開「跟著體重自動更新」的人）。回要接在提示後面的那句話。
    async function followWeight() {
      try {
        const saved = await syncProtein(ctx.store);
        if (!saved) return '';
        ctx.profile = saved;
        if (ctx.onProfileSaved) ctx.onProfileSaved(saved);
        return `，蛋白質目標改成 ${saved.proteinTargetG} g`;
      } catch (err) {
        return '。蛋白質目標這次沒有跟著更新，下次記體重會再算';
      }
    }

    function removeBlock() {
      const what = `${nameOf(state.formSource)} ${state.formDate}`;
      return E('div', { style: { marginTop: '10px' } },
        state.asking ? E('p', { style: { fontSize: '14px', lineHeight: '1.7', color: TK.ink70, margin: '0 0 8px' } },
          `要刪除 ${what} 這筆量測嗎？刪掉就拿不回來了。`) : '',
        E('button', {
          type: 'button',
          dataset: { remove: state.asking ? 'yes' : 'ask' },
          onclick: async (e) => {
            if (!state.asking) { state.asking = true; renderFields(); fieldsHost.querySelector('[data-remove]').focus(); return; }
            e.currentTarget.disabled = true;
            const [date, source] = [state.formDate, state.formSource];
            try {
              await ctx.store.strict.deleteMetric(date, source);
            } catch (err) {
              renderFields();
              toast('沒有刪除，請再試一次。' + ((err && err.message) || err), 'alert');
              return;
            }
            state.formOpen = false;
            const more = await followWeight();
            await load();
            render();
            toast('已刪除 ' + what + more, 'info');
          },
          style: ghostBtn({ color: TK.alertInk, minHeight: '44px' }),
        }, state.asking ? '確定刪除' : '刪除這筆量測'));
    }

    // 一句話總結。沒有範圍可以比的項目就不提；全部都沒有就只說怎麼補。
    function verdictText(metric) {
      const spec = (key) => rangeOf(key, ctx.profile, metric, ctx.date);
      const at = (key) => statusOf(metric[key], spec(key));
      const bf = at('bodyFatPct');
      const w = at('weightKg');
      const parts = [['體重', w], ['體脂', bf], ['肌肉', at('muscleKg')]]
        .filter(([, st]) => st.tone !== 'mute').map(([name, st]) => name + st.text);
      const out = [];
      if (parts.length) {
        const hidden = bf.tone === 'alert' && /超標/.test(bf.text) && w.tone === 'ok';
        out.push(parts.join('、') + (hidden ? '：這是隱性肥胖型的形狀。' : '。'));
      } else out.push('還沒有可以比對的範圍。填了身高、性別與出生年月，體重和體脂就會有參考範圍。');
      const cap = spec('fatMassKg');
      const fat = cap && cap.max != null && metric.weightKg != null && metric.bodyFatPct != null
        ? r1(metric.weightKg * metric.bodyFatPct / 100 - cap.max) : null;
      if (ctx.profile.goal === 'cut') {
        out.push(fat != null && fat > 0 ? '要掉的是那 ' + fat + ' kg 脂肪，' : '要掉的是脂肪，');
        out.push((metric.muscleKg != null ? metric.muscleKg + ' kg ' : '') + '肌肉一公斤都不能動。');
      }
      return out.join('');
    }

    function note(text) {
      return E('p', { style: { fontSize: '14px', lineHeight: '1.7', color: TK.ink70, margin: '10px 18px 0' } }, text);
    }

    // 主要機器看絕對值與目標；其他的只看趨勢。
    function machineBody(id, metric) {
      const name = nameOf(id);
      const pro = typeOf(ctx.profile, id) === 'pro';
      if (id !== main && !pro) {
        return E('div', {},
          note('這台只看趨勢，不看絕對值。它和 ' + nameOf(main) + ' 有系統性偏差，所以分開存、圖上也是獨立的線，數字不能互相比較，' + (hasGoal() ? '也不能拿來對目標。' : '看走勢就好。')),
          metric ? metricTable(HOME_ROWS, metric) : note('還沒有任何一筆。'),
          girthBlock(metric));
      }
      if (!metric) {
        return E('div', {}, note(name + ' 還沒有任何一筆。' + (id === main ? '這台是主要機器，看絕對值' + (hasGoal() ? '與目標達成。' : '。') : '')
          + (ids.length > 1 ? '不同機器的數值有系統性偏差，分開存、分開看。' : '')));
      }
      // 家用體重計沒有細項，不列一整排空的。
      const rows = pro ? GYM_ROWS : GYM_ROWS.filter((r) => BASIC_ROWS.includes(r.label) || r.get(metric, ctx.profile) != null);
      return E('div', {},
        note('量測日 ' + metric.date + ' · ' + (id === main ? '這台看絕對值' + (hasGoal() ? '與目標達成' : '') : '這台不是主要機器，不拿來對目標')),
        metricTable(rows, metric),
        E('div', { style: card({ marginTop: '12px' }) },
          E('p', { style: { fontSize: '14px', lineHeight: '1.7', color: TK.ink70, margin: '0' } }, verdictText(metric))),
        girthBlock(metric));
    }

    function render() {
      clear(container);
      const metric = latestOf(state.source);
      const alertEl = alertBlock();
      const root = E('div', { style: { background: TK.paper, color: TK.ink, fontFamily: SANS, minHeight: '100%' } });
      root.appendChild(E('div', { style: { padding: '10px 18px 12px', borderBottom: `1px solid ${TK.line}` } },
        E('div', { style: { fontSize: '19px', fontWeight: '700', letterSpacing: '0.5px' } }, '身體'),
        E('div', { style: { fontSize: '13px', color: TK.ink70, marginTop: '2px' } }, ids.length > 1 ? '每台機器分開存、分開看，數值不互通' : '體組成與圍度')));
      root.appendChild(machineTabs());
      if (alertEl) root.appendChild(alertEl);
      const goals = goalBlock();
      if (goals) root.appendChild(goals);
      root.appendChild(machineBody(state.source, metric));
      if (metric && metric.note) root.appendChild(E('div', { dataset: { note: '1' } }, note(`${metric.date} 備註：${metric.note}`)));
      const pickSource = () => (machinesOf(ctx.profile).some((m) => m.id === state.source) ? state.source : main);
      if (state.formOpen) {
        root.appendChild(formBlock());
      } else if (state.reportOpen) {
        root.appendChild(reportImport(ctx, {
          source: pickSource(),
          onClose: () => { state.reportOpen = false; render(); },
          onSaved: async (m) => {
            state.reportOpen = false;
            state.source = m.source;
            setViewPref('body.source', m.source);
            const more = await followWeight();
            await load();
            render();
            toast('已存入 ' + nameOf(m.source) + ' ' + m.date + more, 'ok');
          },
        }));
      } else {
        root.appendChild(E('div', { style: { padding: '16px 18px 30px', display: 'grid', gap: '10px' } },
          E('button', {
            type: 'button',
            dataset: { openForm: '1' },
            onclick: () => {
              state.formOpen = true;
              state.formSource = pickSource();
              state.formDate = ctx.date;
              state.dateBad = false;
              render();
              loadDraft();
            },
            style: solidBtn(),
          }, '記一次量測'),
          E('button', {
            type: 'button',
            dataset: { openReport: '1' },
            onclick: () => { state.reportOpen = true; render(); },
            style: ghostBtn({ minHeight: '44px' }),
          }, '用報告照片填'),
          E('button', {
            type: 'button',
            onclick: () => ctx.navigate('trend', { metric: 'weight' }),
            style: ghostBtn(),
          }, '看趨勢圖')));
      }
      container.appendChild(root);
    }

    await load();
    state.source = viewPref('body.source', main, ids);
    render();
  },
};
