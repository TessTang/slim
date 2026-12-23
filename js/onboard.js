// Slim · 問卷：三頁問題加一頁結果（設計 4.1）。
//
// 兩種用法：
//   第一次使用（again 為否）：沒答完不能進 App，最後一頁按下去才寫入目標與 onboardedAt。
//   在設定裡重新回答（again）：只存回答的資料，目標要按「採用」才換。
// 算數字的事全部在 js/targets.js，這裡只問、只顯示、只存。

import { el, clear, toast } from './ui.js';
import { refButton } from './reflight.js';
import { macroTargets } from './nutrition.js';
import { machinesOf, primaryOf } from './machines.js';
import { emptyMetric, nowIso } from './schema.js';
import { saveProfile } from './snapshot.js';
import {
  GOALS, ACTIVITY, PACE, CONDITIONS, KCAL_PER_KG, recommend, checkTargets, isMinor, ageOf, bmrOf, basisOf, cutBlock, unsafeTargets, safetyReason,
} from './targets.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const n0 = (v) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(v);
const n1 = (v) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(v);

// 讀到 profile 之後該不該問。只看 onboardedAt，不用「有沒有資料」猜（設計 4.1 的表）。
// 站長與單機用法不擋：沒答也能照常使用，之後在設定裡補答。
export const needsOnboard = (profile, { owner = false, unread = false } = {}) => !owner && !unread && !(profile && profile.onboardedAt);

export const ANSWER_KEYS = ['goal', 'sex', 'birthYm', 'heightCm', 'activity', 'resistance', 'conditions', 'pace'];
export const TARGET_KEYS = ['kcalTargetBase', 'kcalFloor', 'proteinTargetG', 'carbPctLo', 'carbPctHi', 'waterTargetMl'];

// 採用建議值時要寫進 profile 的欄位。edited 是使用者在結果頁自己改過的數字。
export function adoptPatch(rec, profile, body, today, edited = {}) {
  const changed = Object.keys(edited).filter((k) => edited[k] !== rec.targets[k]);
  const patch = { ...rec.targets, ...edited };
  patch.proteinPerKg = rec.targets.proteinTargetG === null || rec.protein.capped || changed.includes('proteinTargetG')
    ? null : rec.protein.perKg;
  // 自己改過熱量，或系統沒有給熱量的人，不會收到熱量調整建議（設計 4.8）。
  patch.targetSource = rec.targets.kcalTargetBase === null || changed.includes('kcalTargetBase') ? 'manual' : 'app';
  patch.targetsAt = today;
  patch.targetsBasis = basisOf(profile, body, today);
  return patch;
}

const SOURCE_TEXT = { report: '依報告', ffm: '用除脂體重推算', formula: '預估值' };

// 結果頁每一列：名稱、數字、怎麼來的。純資料，方便測試。
export function resultRows(rec, profile, targets) {
  const t = targets;
  const rows = [];
  const deficit = rec.tdee - (t.kcalTargetBase || 0);
  const edited = t.kcalTargetBase !== rec.targets.kcalTargetBase;
  const tdee = `每天大約消耗 ${n0(rec.tdee)}（${SOURCE_TEXT[rec.bmr.from]}）`;
  let how = `${tdee}，吃一樣多來維持`;
  if (rec.goal === 'cut') {
    const perWeek = deficit * 7 / KCAL_PER_KG;
    how = `${tdee}，少吃 ${n0(deficit)}，每週約掉 ${n1(perWeek)} 公斤${deficit === PACE.std.kcal ? '（國健署建議）' : ''}`;
  } else if (rec.goal === 'gain') how = `${tdee}，多吃 10%`;
  if (edited && isNum(t.kcalTargetBase)) how = `${tdee}，這是你自己填的數字`;

  rows.push({ id: 'kcal', key: 'kcalTargetBase', label: '熱量', unit: 'kcal', value: t.kcalTargetBase, how: isNum(t.kcalTargetBase) ? how : isMinor(rec.age) ? '未滿 18 歲請填醫師或營養師給的數字，也可以先留空' : '懷孕或哺乳期間請填醫師或營養師給的數字，也可以先留空' });
  const range = rec.floor < rec.tdee ? `可以調整的範圍是 ${n0(rec.floor)}–${n0(rec.tdee)}` : '不要再少吃了';
  rows.push({
    id: 'floor', key: 'kcalFloor', label: '最低不要低於', unit: 'kcal', value: t.kcalFloor,
    how: !isNum(t.kcalFloor) ? '沒有自動給'
      : rec.floor === rec.tdee ? `等於你的每日消耗，${range}`
        : rec.floor === 1200 ? `控制體重時不可低於 1,200（國健署）。${range}`
          : `你的基礎代謝，${SOURCE_TEXT[rec.bmr.from]}。${range}`,
  });
  rows.push({
    id: 'protein', key: 'proteinTargetG', label: '蛋白質', unit: 'g', value: t.proteinTargetG,
    how: rec.targets.proteinTargetG === null ? '請填醫師或營養師給的數字，也可以先留空'
      : `體重 × ${n1(rec.protein.perKg)} g${rec.protein.weightKg < rec.weightKg - 0.05 ? '，超過標準體重的部分只算四分之一' : ''}（國健署建議）`,
  });
  const m = macroTargets(t, null);
  const pct = `${n0(t.carbPctLo)}–${n0(t.carbPctHi)}%`;
  rows.push({
    id: 'carb', label: '碳水', unit: 'g', value: m.carb.lo, hi: m.carb.hi,
    how: `佔熱量的 ${pct}。${t.carbPctLo === 50 && t.carbPctHi === 60 ? '國健署建議'
      : t.carbPctHi < 60 && t.carbPctLo >= 45 ? `國健署建議 50–60%，往下讓 ${n0(60 - t.carbPctHi)}% 給脂肪` : '國健署建議 50–60%'}`,
  });
  rows.push({ id: 'fat', label: '脂肪', unit: 'g', value: m.fat.lo, hi: m.fat.hi, how: '扣掉蛋白質和碳水之後剩下的' });
  rows.push({
    id: 'water', key: 'waterTargetMl', label: '喝水', unit: 'ml', value: t.waterTargetMl,
    how: !isNum(rec.targets.waterTargetMl) ? (isMinor(rec.age) ? '可以自己填，也可以先留空' : '請依醫囑，也可以先留空')
      : `體重 × 30 ml（常用估算）${rec.targets.waterTargetMl < 1500 ? '。國健署建議白開水每天 1,500 ml 以上' : ''}`,
  });
  return rows;
}

const blankText = (v) => (isNum(v) ? String(v) : '');

// opts：{ store, profile, body, today, again, onDone(profile), onCancel() }
export function openOnboard(opts) {
  const { store, today, again = false } = opts;
  const p0 = opts.profile || {};
  const body0 = opts.body || {};
  const [y0, m0] = String(p0.birthYm || '').split('-');
  const a = {
    goal: p0.goal || null, sex: p0.sex || null, year: y0 || '', month: m0 || '',
    heightCm: blankText(p0.heightCm), weightKg: blankText(body0.weightKg),
    bmrKcal: '', ffmKg: '',
    activity: p0.activity || null, resistance: typeof p0.resistance === 'boolean' ? p0.resistance : null,
    conditions: Array.isArray(p0.conditions) ? p0.conditions.slice() : null,
    pace: p0.pace || null,
  };
  // 已經有體重紀錄的人不在這裡改體重，免得同一天出現兩筆不同的數字。
  const askBody = !isNum(body0.weightKg);
  let step = 1;
  let error = '';
  let oddOk = false;      // 「數字沒錯，繼續」
  let editing = false;    // 結果頁正在自己改數字
  let edited = {};
  let doctorOk = false;

  const root = el('div', { class: 'wiz-root', id: 'slim-wiz', dataset: { testid: 'wiz' } });
  const close = () => root.remove();

  const answers = () => ({
    goal: a.goal, sex: a.sex, birthYm: `${a.year}-${String(a.month).padStart(2, '0')}`, heightCm: Number(a.heightCm),
    activity: a.activity, resistance: a.resistance, conditions: a.conditions, pace: a.pace,
  });
  const body = () => (askBody ? {
    weightKg: Number(a.weightKg) || null, bodyFatPct: null,
    bmrKcal: Number(a.bmrKcal) || null, ffmKg: Number(a.ffmKg) || null,
  } : body0);

  const go = (to) => { step = to; error = ''; render(); root.scrollTop = 0; const h = root.querySelector('h2'); if (h) h.focus({ preventScroll: true }); };
  const fail = (text) => { error = text; render(); const e = root.querySelector('.gate-note'); if (e) e.scrollIntoView({ block: 'nearest' }); };

  // ---- 零件 ----
  const choice = (label, on, onclick, hint, testid) => el('button', {
    type: 'button', class: 'choice', 'aria-pressed': on ? 'true' : 'false', dataset: { testid }, onclick,
  }, el('span', null, label, hint ? el('small', null, hint) : null), on && hint !== undefined ? el('span', { class: 'tick', 'aria-hidden': 'true' }, '✓') : null);
  const q = (text, ref) => el('div', { class: 'wiz-q' }, text, ref || null);
  const field = (label, k, unit, ph) => el('div', { class: 'panel-field' },
    el('label', { for: `wiz-${k}` }, label),
    el('span', { class: 'panel-input' },
      el('input', {
        id: `wiz-${k}`, type: 'number', inputmode: 'decimal', step: 'any', class: 'mono sunk-input', value: a[k], placeholder: ph || '',
        dataset: { testid: `wiz-${k}` }, oninput: (ev) => { a[k] = ev.target.value; oddOk = false; },
      }),
      el('span', { class: 'panel-unit' }, unit)));
  const pick = (k, v) => () => { a[k] = v; error = ''; render(); };

  // ---- 每一頁的檢查。回空字串＝可以往下 ----
  function bodyError() {
    if (!a.sex) return '請選計算用性別。';
    const y = Number(a.year);
    const m = Number(a.month);
    if (!(Number.isInteger(y) && y >= 1900 && y <= Number(today.slice(0, 4)) && Number.isInteger(m) && m >= 1 && m <= 12)) return '請填出生的西元年與月，例如 1996 和 3。';
    const ym = { birthYm: answers().birthYm };
    if (ageOf(ym, today) < 0) return '出生年月不能在未來。';
    const h = Number(a.heightCm);
    if (!(h >= 100 && h <= 230)) return '身高要在 100 到 230 cm 之間。';
    if (!askBody) return '';
    const w = Number(a.weightKg);
    if (!(w >= 25 && w <= 300)) return '體重要在 25 到 300 kg 之間。';
    if (a.bmrKcal !== '' && !(Number(a.bmrKcal) >= 500 && Number(a.bmrKcal) <= 4000)) return '基礎代謝率要在 500 到 4000 kcal 之間，沒有就留空。';
    if (a.ffmKg !== '' && !(Number(a.ffmKg) > 0 && Number(a.ffmKg) < w)) return '除脂體重要小於體重，沒有就留空。';
    return '';
  }

  function odd() {
    const r = bmrOf(answers(), body(), today);
    return askBody && r && r.suspicious ? r : null;
  }

  // ---- 四頁 ----
  function page1() {
    return card('你想做什麼？', '之後隨時可以在設定裡改。',
      el('div', { class: 'choices' },
        choice(GOALS.cut, a.goal === 'cut', pick('goal', 'cut'), '體重太高，或想把體脂降下來', 'wiz-goal-cut'),
        choice(GOALS.keep, a.goal === 'keep', pick('goal', 'keep'), '體重剛好，想記錄飲食', 'wiz-goal-keep'),
        choice(GOALS.gain, a.goal === 'gain', pick('goal', 'gain'), '有在重量訓練，想長肌肉', 'wiz-goal-gain')));
  }

  function page2() {
    const o = error ? null : (oddOk ? null : root.dataset.odd === '1' ? odd() : null);
    return card('你的身體', '這四項都要填，用來估算你一天消耗多少熱量。只給計算用。',
      q('計算用性別'),
      el('div', { class: 'choices is-row' },
        choice('女', a.sex === 'female', pick('sex', 'female'), undefined, 'wiz-sex-female'),
        choice('男', a.sex === 'male', pick('sex', 'male'), undefined, 'wiz-sex-male')),
      q('基本資料'),
      el('div', { class: 'panel-field' },
        el('label', { for: 'wiz-year' }, '出生年月'),
        el('span', { class: 'panel-input is-ym' },
          el('input', { id: 'wiz-year', type: 'number', inputmode: 'numeric', class: 'mono sunk-input', value: a.year, placeholder: '西元年', 'aria-label': '出生的西元年', dataset: { testid: 'wiz-year' }, oninput: (ev) => { a.year = ev.target.value.trim(); } }),
          el('span', { class: 'ym-sep' }, '/'),
          el('input', { type: 'number', inputmode: 'numeric', class: 'mono sunk-input', value: a.month, placeholder: '月', 'aria-label': '出生的月份', dataset: { testid: 'wiz-month' }, oninput: (ev) => { a.month = ev.target.value.trim(); } }))),
      field('身高', 'heightCm', 'cm'),
      askBody ? field('體重', 'weightKg', 'kg')
        : el('div', { class: 'panel-line' }, el('span', null, '體重'), el('span', { class: 'mono' }, `${n1(body0.weightKg)} kg（${String(body0.weightDate || '').slice(5).replace('-', '/')} 量的）`)),
      askBody ? [
        q('有 InBody 或 TANITA 報告嗎？'),
        el('p', { class: 'wiz-lead' }, '有的話會算得更準，沒有就跳過。'),
        field('基礎代謝率', 'bmrKcal', 'kcal', '可跳過'),
        field('除脂體重', 'ffmKg', 'kg', '可跳過')] : null,
      o ? el('div', { class: 'recap-tip', role: 'alert', dataset: { testid: 'wiz-odd' } },
        `用你填的報告數字算出基礎代謝 ${n0(o.kcal)}，跟一般估算差超過 15%。請確認是不是把「骨骼肌重」填成「除脂體重」了。`,
        el('div', { class: 'panel-btns' }, el('button', { type: 'button', class: 'btn', dataset: { testid: 'wiz-odd-ok' }, onclick: () => { oddOk = true; go(3); } }, '數字沒錯，繼續'))) : null);
  }

  function toggleCond(id) {
    const now = a.conditions || [];
    a.conditions = now.includes(id) ? now.filter((x) => x !== id) : now.concat(id);
    if (!a.conditions.length) a.conditions = null;
    error = '';
    render();
  }

  function page3() {
    const c = a.conditions;
    return card('你的生活', '三題都要回答。',
      q('平常的活動量，不包含運動'),
      el('div', { class: 'choices' }, Object.keys(ACTIVITY).map((id) => choice(ACTIVITY[id].label, a.activity === id, pick('activity', id), ACTIVITY[id].hint, `wiz-act-${id}`))),
      q('有沒有固定做重量訓練？'),
      el('div', { class: 'choices is-row' },
        choice('沒有', a.resistance === false, pick('resistance', false), undefined, 'wiz-res-no'),
        choice('有', a.resistance === true, pick('resistance', true), undefined, 'wiz-res-yes')),
      q('有以下狀況嗎？可以複選'),
      el('div', { class: 'choices is-two' }, CONDITIONS.map((x) => choice(x.label, !!c && c.includes(x.id), () => toggleCond(x.id), '', `wiz-cond-${x.id}`))),
      el('div', { class: 'choices', style: { marginTop: '8px' } },
        choice('以上皆無', !!c && c.length === 0, pick('conditions', []), '', 'wiz-cond-none')));
  }

  const current = () => {
    const r = recommend(answers(), body(), today);
    if (r.ok) r.weightKg = body().weightKg;
    return r;
  };

  function page4() {
    const rec = current();
    const t = { ...rec.targets, ...edited };
    const ctx = () => ({ profile: { ...answers(), ...t }, body: body(), today });
    const refOf = { kcal: () => t.kcalTargetBase, floor: () => t.kcalFloor, protein: () => rec.protein.perKg, carb: () => null, fat: () => null, water: () => t.waterTargetMl };
    const rows = resultRows(rec, answers(), t).map((r) => {
      const now = again && r.key ? p0[r.key] : undefined;
      const text = isNum(r.hi) ? `${n0(r.value)}–${n0(r.hi)} ${r.unit}` : isNum(r.value) ? `${n0(r.value)} ${r.unit}` : '沒有設';
      return el('div', { class: 'goal-row', dataset: { testid: `wiz-row-${r.id}` } },
        el('div', null,
          el('span', { class: 'k' }, r.label, refButton(r.id, () => ({ ...ctx(), value: refOf[r.id]() }), r.label)),
          editing && r.key
            ? el('span', { class: 'panel-input' },
              el('input', {
                type: 'number', inputmode: 'decimal', step: 'any', class: 'mono sunk-input', 'aria-label': r.label, value: blankText(t[r.key]), placeholder: '可留空',
                dataset: { testid: `wiz-edit-${r.key}` },
                oninput: (ev) => { const v = ev.target.value.trim(); edited[r.key] = v === '' ? null : Number(v); doctorOk = false; },
              }), el('span', { class: 'panel-unit' }, r.unit))
            : el('b', { class: 'mono' }, text)),
        el('p', null, r.how, now !== undefined && now !== t[r.key] ? `。你現在用的是 ${isNum(now) ? `${n0(now)} ${r.unit}` : '沒有設'}` : ''));
    });
    const need = pendingDoctor(rec, t);
    const paceId = rec.pace;
    const female = a.sex === 'female';
    return card(again ? '依你的資料算出的建議' : '你的每日目標',
      `這是預估，公式對個人可能有一到兩成的誤差。請先照這個數字吃 2 週，再看體重調整。${female ? '體重會隨生理週期波動，最好看滿 4 週。' : ''}`,
      rows,
      rec.goal === 'cut' && rec.paces ? [
        q('想要多快？', refButton('pace', ctx, '減重速度')),
        el('div', { class: 'choices is-row' }, Object.keys(PACE).map((id) => {
          const x = rec.paces[id];
          return choice(PACE[id].label, paceId === id, () => { a.pace = id; edited = {}; editing = false; render(); },
            `−${n0(x.deficit)}${x.kcal === rec.floor ? '，已到最低' : ''}`, `wiz-pace-${id}`);
        }))] : null,
      rec.notes.map((x) => el('div', { class: 'recap-tip', dataset: { testid: 'wiz-note' } }, x)),
      need.length ? doctorBox(need) : null,
      editing ? null : el('button', { type: 'button', class: 'link-btn', dataset: { testid: 'wiz-edit' }, onclick: () => { editing = true; render(); } }, '自己改數字'),
      el('p', { class: 'wiz-lead' }, '這是一般估算，不是醫療建議。之後隨時可以在設定裡改。'));
  }

  function checkAll(rec, t) {
    return checkTargets(t, {
      rec: rec.targets, tdee: rec.tdee, floor: rec.floor, block: cutBlock(answers(), body(), rec.age),
      heightCm: Number(a.heightCm), sex: a.sex, age: rec.age, body: body(), profile: answers(),
    });
  }
  let asked = false;
  let kept = [];   // 按了「目標不變」但目前狀況不適合照用的那幾項
  const pendingDoctor = (rec, t) => (kept.length ? [`${kept.join('、')}維持原本的數字`] : asked ? checkAll(rec, t).doctor : []);
  const doctorBox = (list) => el('label', { class: 'recap-tip check-row' },
    el('input', { type: 'checkbox', checked: doctorOk, dataset: { testid: 'wiz-doctor' }, onchange: (ev) => { doctorOk = ev.target.checked; } }),
    el('span', null, el('b', null, '這是醫師或營養師給我的數字'), el('br'), `${list.join('；')}。`));

  function card(title, lead, ...kids) {
    return el('div', { class: 'card' }, el('h2', { tabindex: '-1' }, title), el('p', { class: 'wiz-lead' }, lead), ...kids,
      error ? el('p', { class: 'gate-note', role: 'alert', dataset: { testid: 'wiz-error' } }, error) : null);
  }

  // ---- 存 ----
  async function save(ev, adopt) {
    const rec = current();
    const t = { ...rec.targets, ...edited };
    let patch = { ...answers() };
    if (adopt) {
      if (Object.values(edited).some((v) => v !== null && !Number.isFinite(v))) { fail('要填數字，或留空。'); return; }
      const c = checkAll(rec, t);
      if (c.errors.length) { fail(`${c.errors[0]}。`); return; }
      if (c.doctor.length && !doctorOk) { asked = true; fail('有數字比較低，請確認是醫師或營養師給的，再勾選上面那一格。'); return; }
      patch = { ...patch, pace: rec.goal === 'cut' ? rec.pace : a.pace, ...adoptPatch(rec, answers(), body(), today, edited) };
    }
    if (!adopt) {
      const after = { ...p0, ...patch };
      const same = (p) => (p.conditions || []).slice().sort().join(',');
      const unsafe = same(p0) !== same(after) || safetyReason(after, body(), today) ? unsafeTargets(after, body(), today) : [];
      if (unsafe.length && !doctorOk) {
        kept = unsafe;
        fail(`你現在的狀況不適合照用原本的${unsafe.join('、')}。請採用新的數字，或勾選上面那一格再存。`);
        return;
      }
      if (unsafe.length) patch.targetsBasis = basisOf(after, body(), today);
    }
    if (!p0.onboardedAt) patch.onboardedAt = nowIso();
    const btns = root.querySelectorAll('.wiz-nav button');
    btns.forEach((b) => { b.disabled = true; });
    try {
      // 先存體重再存回答：中途斷線的話 onboardedAt 還沒寫，下次會再問一次，不會少一筆體重。
      if (askBody) {
        const b = body();
        const type = b.bmrKcal || b.ffmKg ? 'pro' : 'home';
        const id = (machinesOf(p0).find((m) => m.type === type) || { id: primaryOf(p0) }).id;
        const old = (await store.strict.getMetrics(today, [id]))[id];
        await store.strict.setMetric({
          ...(old || emptyMetric(today, id)), weightKg: b.weightKg, ...(b.bmrKcal ? { bmrKcal: b.bmrKcal } : {}), ...(b.ffmKg ? { ffmKg: b.ffmKg } : {}),
        });
        if (!Array.isArray(p0.machines) && !again) {
          patch.machines = id === 'gym' ? [{ id: 'gym', name: '專業機台', brand: '', type: 'pro' }] : [{ id: 'home', name: '家用體重計', brand: '', type: 'home' }];
        }
      }
      const saved = await saveProfile(store, patch);
      close();
      opts.onDone(saved, { adopted: adopt });
    } catch (err) {
      btns.forEach((b) => { b.disabled = false; });
      toast(`沒有存起來，請再試一次。${(err && err.message) || err}`, 'alert');
    }
  }

  function next() {
    if (step === 1) { if (!a.goal) { fail('請選一個目標。'); return; } go(2); return; }
    if (step === 2) {
      const e = bodyError();
      if (e) { fail(e); return; }
      if (!oddOk && odd()) { root.dataset.odd = '1'; error = ''; render(); root.querySelector('[data-testid="wiz-odd"]').scrollIntoView({ block: 'nearest' }); return; }
      go(3);
      return;
    }
    if (!a.activity) { fail('請選平常的活動量。'); return; }
    if (a.resistance === null) { fail('請選有沒有固定做重量訓練。'); return; }
    if (!a.conditions) { fail('健康狀況也要選，沒有的話請選「以上皆無」。'); return; }
    edited = {}; editing = false; doctorOk = false; asked = false; kept = [];
    go(4);
  }

  function nav() {
    const btn = (text, cls, testid, onclick) => el('button', { type: 'button', class: cls, dataset: { testid }, onclick }, text);
    const back = step > 1 ? btn('上一頁', 'btn', 'wiz-back', () => go(step - 1))
      : again ? btn('取消', 'btn', 'wiz-cancel', () => { close(); if (opts.onCancel) opts.onCancel(); }) : null;
    if (step < 4) return el('div', { class: 'wiz-nav' }, back, btn(step === 3 ? (again ? '看建議' : '看我的目標') : '下一頁', 'btn-solid', 'wiz-next', next));
    if (!again) return el('div', { class: 'wiz-nav' }, back, btn('照這個開始', 'btn-solid', 'wiz-done', (ev) => save(ev, true)));
    return el('div', { class: 'wiz-nav is-stack' },
      btn('採用這些數字', 'btn-solid', 'wiz-adopt', (ev) => save(ev, true)),
      btn('目標不變，只存我的資料', 'btn', 'wiz-keep', (ev) => save(ev, false)), back);
  }

  function render() {
    const keep = root.scrollTop;
    clear(root);
    root.appendChild(el('div', { class: 'wiz' },
      el('div', { class: 'wiz-top' }, el('strong', null, 'Slim'), el('span', null, step < 4 ? `第 ${step} 頁，共 3 頁` : '完成')),
      el('div', { class: 'wiz-steps', 'aria-hidden': 'true' }, [1, 2, 3].map((i) => el('i', { class: i <= step ? 'is-on' : null }))),
      [page1, page2, page3, page4][step - 1](),
      nav()));
    root.scrollTop = keep;
  }

  if (again && opts.toResult) step = 4;
  render();
  document.body.appendChild(root);
  root.querySelector('h2').focus({ preventScroll: true });
  return { close, root };
}
