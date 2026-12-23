// Slim · 設定裡的「你的資料」與「目標設定」（設計 4.1–4.4、4.8）。
//
// 只負責畫面與存檔。能不能存由 targets.js 的 checkTargets 決定；
// 這裡只擋「這次改動造成的」問題，原本就存著的舊數字不會讓人連喝水目標都改不了。

import { CONSENT_KEYS } from './consent.js';
import { el, clear, toast } from './ui.js';
import { refButton } from './reflight.js';
import { openOnboard } from './onboard.js';
import { macroTargets, addDays } from './nutrition.js';
import { bodyFrom, machinesOf, machineName, MAX_MACHINES } from './machines.js';
import { autoOn, latestWeighed } from './protein-sync.js';
import { MAX_CUSTOM } from './girths.js';
import { saveProfile } from './snapshot.js';
import {
  GOALS, ACTIVITY, PACE, CONDITIONS, PROTEIN_PER_KG, recommend, checkTargets, missingAnswers, cutBlock, ageOf,
  proteinWeight, weightWord, goalWeightOf, weightForBodyFat, planForDate, weeksFor, basisOf, recheckReason, carbBand,
} from './targets.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const n0 = (v) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(v);
const n1 = (v) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(v);

// optional 的欄位可以留白（存成 null＝沒有設目標，畫面只顯示吃了多少）。
export const GOAL_FIELDS = [
  { key: 'heightCm', label: '身高', unit: 'cm', step: 0.5, min: 80, max: 250, optional: true },
  { key: 'age', label: '年齡', unit: '歲', step: 1, min: 10, max: 120, optional: true, int: true },
  { key: 'kcalTargetBase', label: '熱量上限', unit: 'kcal', step: 10, min: 0, max: 6000, optional: true, ref: 'kcal' },
  { key: 'kcalFloor', label: '最低攝取', unit: 'kcal', step: 10, min: 0, max: 4000, optional: true, ref: 'floor' },
  { key: 'proteinTargetG', label: '蛋白目標', unit: 'g', step: 1, min: 0, max: 400, optional: true, ref: 'protein' },
  // 碳水正常區間＝熱量上限的 carbPctLo%~carbPctHi%，兩端都算不正常。
  { key: 'carbPctLo', label: '碳水下界', unit: '%', step: 1, min: 0, max: 100, optional: true, ref: 'carb' },
  { key: 'carbPctHi', label: '碳水上界', unit: '%', step: 1, min: 0, max: 100, optional: true },
  // 脂肪是推導值（碳水區間吃剩的那塊），唯一還能設的只有這條最低攝取線。
  { key: 'fatFloorG', label: '脂肪最低', unit: 'g', step: 1, min: 0, max: 300, optional: true, ref: 'fat' },
  { key: 'waterTargetMl', label: '飲水目標', unit: 'ml', step: 100, min: 0, max: 8000, optional: true, ref: 'water' },
  { key: 'sodiumMaxMg', label: '鈉上限', unit: 'mg', step: 100, min: 0, max: 10000, optional: true, ref: 'sodium' },
  { key: 'fiberTargetG', label: '纖維目標', unit: 'g', step: 1, min: 0, max: 100, optional: true, ref: 'fiber' },
  { key: 'goalWeightKg', label: '目標體重', unit: 'kg', step: 0.1, min: 0, max: 200, optional: true, ref: 'goalWeight' },
  { key: 'goalBodyFatPct', label: '目標體脂率', unit: '%', step: 0.1, min: 0, max: 70, optional: true, ref: 'goalBodyFat' },
  { key: 'dayRolloverHour', label: '換日時間', unit: '點', step: 1, min: 0, max: 23 },
];

// 草稿轉成要寫入的欄位。畫面上沒有的欄位（draft 裡沒有那個 key）不碰。
export function parseGoals(draft) {
  const patch = {};
  const errors = [];
  for (const { key, label, min, max, optional, int } of GOAL_FIELDS) {
    if (draft[key] === undefined) continue;
    const raw = String(draft[key] ?? '').trim();
    if (raw === '') {
      if (optional) { patch[key] = null; continue; }
      errors.push(`${label}不能留空`);
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) { errors.push(`${label}要是數字`); continue; }
    if (n < min || n > max) { errors.push(`${label}要在 ${min} 到 ${max} 之間`); continue; }
    patch[key] = (int || key === 'dayRolloverHour') ? Math.round(n) : n;
  }
  return errors.length ? { ok: false, errors } : { ok: true, patch };
}

// checkTargets 要的背景資料。算不出消耗的人（還沒答完問卷）就用存著的那個數字，沒有就不檢查那幾條。
export function checkCtx(profile, body, today) {
  const rec = recommend(profile, body, today);
  const age = ageOf(profile, today);
  return {
    rec: rec.ok ? rec.targets : {}, tdee: rec.ok ? rec.tdee : profile.tdeeFormula, floor: rec.ok ? rec.floor : null,
    block: cutBlock(profile, body || {}, age), heightCm: profile.heightCm, sex: profile.sex, age, body, profile,
  };
}

// 這次改動新造成的問題。原本就有、而且這次沒有動到那一欄的，不擋。
export function newProblems(before, after, body, today) {
  const was = checkTargets(before, checkCtx(before, body, today));
  const now = checkTargets(after, checkCtx(after, body, today));
  const fresh = (list, old) => list.filter((x) => before[x.field] !== after[x.field] || !old.some((o) => o.text === x.text)).map((x) => x.text);
  return { errors: fresh(now.faults, was.faults), doctor: fresh(now.asks, was.asks), warns: now.warns };
}

// 機器和自訂部位的清單依代號合併。現在在用的都留著，已經移除的維持移除；
// 備份多出來的放得下、名字也沒有重複才加回來，不然只留名字，舊紀錄才叫得出來。
function mergeNamed(out, current, key, max) {
  const now = (Array.isArray(current && current[key]) ? current[key] : []).filter((x) => x && x.id);
  if (!Array.isArray(out[key])) { if (now.length) delete out[key]; return; }
  const file = out[key].filter((x) => x && x.id);
  const names = new Set();
  const using = (x) => { names.add(x.name); return x; };
  const kept = now.map((x) => {
    if (x.removed) return x;
    const old = file.find((y) => y.id === x.id);
    const next = old ? { ...old, removed: undefined } : x;
    delete next.removed;
    const taken = names.has(next.name) || now.some((y) => y.id !== x.id && !y.removed && y.name === next.name);
    return using(taken ? x : next);
  });
  let count = kept.filter((x) => !x.removed).length;
  const added = file.filter((x) => !now.some((y) => y.id === x.id)).map((x) => {
    if (x.removed) return x;
    if (count >= max || names.has(x.name)) return { ...x, removed: true };
    count += 1;
    return using(x);
  });
  out[key] = kept.concat(added);
}

// 匯入與上傳用：把有問題的目標欄位拿掉，其他照寫。跟現在存的一樣的數字不拿掉。
export function screenImport(incoming, current, metrics, today) {
  if (!incoming) return { profile: incoming, dropped: [] };
  const out = { ...incoming };
  const dropped = [];
  for (const k of CONSENT_KEYS) delete out[k];   // 同意是這個帳號自己按的，不從檔案帶進來
  if ('machines' in out) mergeNamed(out, current, 'machines', MAX_MACHINES);
  // 備份選的主要機器如果沒有加回來，就維持現在選的那一台。
  const usable = machinesOf({ ...current, ...out });
  for (const k of ['primaryMachine', 'trendMachine']) if (k in out && !usable.some((x) => x.id === out[k])) delete out[k];
  if ('customGirths' in out) mergeNamed(out, current, 'customGirths', MAX_CUSTOM);
  // 一次只拿掉一欄再重新檢查：熱量 300 會讓蛋白質看起來也超標，但蛋白質本身沒有錯。
  for (;;) {
    const merged = { ...current, ...out };
    const c = checkTargets(merged, checkCtx(merged, bodyFrom(metrics, merged), today));
    // 需要醫師確認的數字，匯入時沒有地方可以勾，所以也不收，請他到設定自己填。
    const hit = c.faults.concat(c.asks).find(({ field }) => field in out && out[field] !== current[field]);
    if (!hit) return { profile: out, dropped };
    delete out[hit.field];
    dropped.push(hit.text);
  }
}

const md = (iso) => `${Number(iso.slice(0, 4))} 年 ${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`;
const daysTo = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

// 目標日期能不能接受，不能的話講原因與最快哪一天。
export function dateAdvice(profile, body, rec, today) {
  if (!profile.goalDate) return { ok: true, text: '' };
  if (!rec.ok) return { ok: false, text: '要先回答「你的資料」並有一次體重，才能從日期反推。' };
  if (rec.goal !== 'cut') return { ok: false, text: '目標日期只給減脂的人用，你目前的設定不提供減脂。' };
  const to = goalWeightOf(profile, body);
  if (!to) return { ok: false, text: '請先填目標體重或目標體脂率。' };
  const r = planForDate({
    fromKg: body.weightKg, toKg: to, days: daysTo(today, profile.goalDate), tdee: rec.tdee, floor: rec.floor, heightCm: profile.heightCm,
  });
  if (r.ok) return { ok: true, kcal: r.kcal, text: `要在那天前達成，每天大約吃 ${n0(r.kcal)} kcal（少吃 ${n0(rec.tdee - r.kcal)}）。` };
  const why = {
    'too-soon': () => `來不及。最快約在 ${md(addDays(today, r.fastestDays))}。`,
    'too-slow': () => `這個日期太遠，每天差不到 100 kcal，看不出有沒有照著走。請選 ${md(addDays(today, r.slowestDays))} 之前。`,
    'too-light': () => `目標體重不能低於 ${r.minKg} kg（BMI 18.5）。`,
    'no-loss': () => '你現在的體重已經在目標以下。',
    'no-room': () => '你能少吃的空間不到 100 kcal，不建議靠少吃減重，請吃維持的量並搭配重量訓練。',
  };
  return { ok: false, text: why[r.reason]() };
}

const TARGETS = ['kcalTargetBase', 'kcalFloor', 'proteinTargetG', 'proteinPerKg', 'carbPctLo', 'carbPctHi'];

// env：{ store, sec, bar, onIncomplete(), today, getProfile(), onSaved(profile), unread(), reread() }
export function mountGoals(env) {
  const { store, sec, today } = env;
  const host = el('div', { dataset: { testid: 'goals-host' } });
  let body = null;
  let bodyError = false;
  let loaded = false;
  let draft = {};
  let perKg = false;         // 蛋白質用「每公斤幾克」填
  let auto = false;          // 每公斤模式下，跟著最近一次體重自動更新
  let latest = null;         // 最近一次體重，不管哪一台
  let was = '';              // 重設時的樣子，用來判斷有沒有改過
  let needDoctor = [];
  let doctorOk = false;
  let hints = {};

  const P = () => env.getProfile();
  function resetDraft() {
    const p = P();
    draft = {};
    for (const { key } of GOAL_FIELDS) if (key !== 'age' || !p.birthYm) draft[key] = String(p[key] ?? '');
    draft.goalDate = p.goalDate || '';
    draft.pace = p.pace || null;
    perKg = isNum(p.proteinPerKg);
    draft.proteinPerKg = String(p.proteinPerKg ?? '');
    auto = autoOn(p);
    needDoctor = [];
    doctorOk = false;
    was = stamp();
  }
  const stamp = () => JSON.stringify([draft, perKg, perKg && auto]);

  async function loadBody() {
    const list = await store.strict.listMetrics(addDays(today, -400), today);
    body = bodyFrom(list, P());
    latest = latestWeighed(list, P());
    loaded = true;
    bodyError = false;
  }

  // 換算蛋白質用哪個體重：自動更新的人用最近一次，其他人用主要機器。
  const usedKg = () => (perKg && auto && latest ? latest.weightKg : body && body.weightKg);
  const usedBody = () => (body && isNum(usedKg()) ? { ...body, weightKg: usedKg() } : body);

  // 依目前草稿算出「存起來會變成什麼」。
  function draftProfile() {
    const parsed = parseGoals(draft);
    const p = P();
    const patch = { ...(parsed.patch || {}) };
    const errors = (parsed.errors || []).slice();
    const x = Number(draft.proteinPerKg);
    const w = proteinWeight(usedKg(), patch.heightCm === undefined ? p.heightCm : patch.heightCm);
    if (!perKg) patch.proteinPerKg = null;
    else if (String(draft.proteinPerKg).trim() === '') { patch.proteinPerKg = null; patch.proteinTargetG = null; }
    else if (!(x >= PROTEIN_PER_KG.min && x <= PROTEIN_PER_KG.max)) errors.push(`蛋白質每公斤要在 ${PROTEIN_PER_KG.min} 到 ${PROTEIN_PER_KG.max} g 之間`);
    else if (!w) errors.push('還沒有體重紀錄，算不出蛋白質克數。請先記一次體重，或改成直接填克數');
    else { patch.proteinPerKg = x; patch.proteinTargetG = Math.round(x * w); }
    patch.proteinAuto = perKg && auto && isNum(patch.proteinPerKg);
    patch.goalDate = draft.goalDate || null;
    patch.pace = draft.pace;
    return { errors, patch, next: { ...p, ...patch } };
  }

  // 每一欄底下那句即時說明。
  function refresh() {
    const { next } = draftProfile();
    const rec = recommend(next, body, today);
    const say = (name, text) => { if (hints[name]) hints[name].textContent = text || ''; };
    const w = proteinWeight(usedKg(), next.heightCm);
    const g = next.proteinTargetG;
    say('proteinTargetG', !isNum(g) ? '' : perKg ? (next.proteinPerKg && w ? `× ${weightWord(usedKg(), next.heightCm)} ＝ 每天 ${n0(g)} g` : '')
      : w ? `等於每公斤 ${n1(g / w)} g，不隨體重變動` : '不隨體重變動');
    const m = macroTargets(next, null);
    say('carbPctHi', isNum(m.carb.lo)
      ? `碳水每天 ${n0(m.carb.lo)}–${n0(m.carb.hi)} g，脂肪 ${n0(m.fat.lo)}–${n0(m.fat.hi)} g。${next.carbPctLo < 45 ? '比國健署建議的 50–60% 低，屬於個人飲食選擇。有糖尿病、正在用降血糖藥、懷孕或腎臟病的人，請先問醫師或營養師。' : ''}` : '');
    say('kcalTargetBase', rec.ok ? `每天大約消耗 ${n0(rec.tdee)} kcal（預估）` : '');
    say('kcalFloor', rec.ok && isNum(rec.targets.kcalFloor) ? `依你的資料算出來是 ${n0(rec.floor)} kcal` : '');
    say('dayRolloverHour', '4 點的意思是：半夜 2 點吃的宵夜算前一天。');

    const to = goalWeightOf(next, body);
    let gapText = '';
    if (body && isNum(body.weightKg) && to) {
      const gap = body.weightKg - to;
      if (gap > 0.05 && cutBlock(next, body, ageOf(next, today))) gapText = '你目前的狀況不提供減脂，先不要照這個目標減重。';
      else if (gap > 0.05) {
        const wk = rec.ok && isNum(next.kcalTargetBase) ? weeksFor(gap, rec.tdee - next.kcalTargetBase) : null;
        gapText = `還要減 ${n1(gap)} kg${wk ? `，照現在的熱量最快約 ${wk} 週` : ''}。${gap > body.weightKg * 0.1 ? `要減的比較多，先以 ${n1(body.weightKg * 0.9)} kg 當第一階段。` : ''}`;
      } else gapText = gap < -0.05 ? `比現在多 ${n1(-gap)} kg。` : '已經達成。';
    }
    say('goalWeightKg', isNum(next.goalWeightKg) ? gapText : '體重和體脂率可以只填一個。');
    const byFat = isNum(next.goalBodyFatPct) ? goalWeightOf({ goalBodyFatPct: next.goalBodyFatPct }, body) : null;
    say('goalBodyFatPct', byFat
      ? `換算體重約 ${n1(byFat)} kg。${isNum(next.goalWeightKg) ? '' : gapText}實際通常會掉一點肌肉，所以體重可能要再低一些，請搭配重訓與足夠的蛋白質。`
      : isNum(next.goalBodyFatPct) && weightForBodyFat(body, next.goalBodyFatPct) === null ? '還沒有體脂紀錄，所以先不換算體重。' : '');
    const d = dateAdvice(next, body, rec, today);
    say('goalDate', d.text || '選填。填了會算出每天大約吃多少。');
    if (hints.useDate) {
      hints.useDate.hidden = !(d.ok && d.kcal && d.kcal !== next.kcalTargetBase);
      hints.useDate.dataset.kcal = d.kcal || '';
    }
  }

  const set = (name, value) => { draft[name] = value; needDoctor = []; doctorOk = false; env.bar.refresh(); };

  function refCtx(ref) {
    const { next } = draftProfile();
    const w = proteinWeight(usedKg(), next.heightCm);
    const value = {
      protein: perKg ? next.proteinPerKg : (w && isNum(next.proteinTargetG) ? Math.round(next.proteinTargetG / w * 100) / 100 : null),
      kcal: next.kcalTargetBase, floor: next.kcalFloor, sodium: next.sodiumMaxMg, fiber: next.fiberTargetG,
      water: next.waterTargetMl, goalWeight: next.goalWeightKg, goalBodyFat: next.goalBodyFatPct,
    }[ref];
    return { profile: next, body: usedBody(), today, value };
  }

  function field(name, label, unit, ref, input) {
    hints[name] = el('p', { class: 'field-hint', dataset: { testid: `hint-${name}` } });
    return el('div', { class: 'panel-item' },
      el('div', { class: 'panel-field' },
        el('span', { class: 'field-label' }, el('label', { for: `panel-${name}` }, label), ref ? refButton(ref, () => refCtx(ref), label) : null),
        el('span', { class: 'panel-input' }, input, unit ? el('span', { class: 'panel-unit' }, unit) : null)),
      hints[name]);
  }

  const numberInput = (name, id, attrs) => el('input', {
    id, type: 'number', inputmode: 'decimal', class: 'mono sunk-input', value: draft[name], placeholder: '可留空',
    dataset: { testid: `goal-${name}` }, oninput: (ev) => { set(name, ev.target.value); refresh(); }, ...attrs,
  });

  function dataSection() {
    const p = P();
    const missing = missingAnswers(p);
    const age = ageOf(p, today);
    const cond = (p.conditions || []).map((id) => (CONDITIONS.find((c) => c.id === id) || { label: id }).label);
    const line = (k, v) => el('div', { class: 'panel-line' }, el('span', null, k), el('span', null, v || '還沒填'));
    const why = recheckReason(p, body, today);
    return sec('你的資料',
      missing.length ? '還有問題沒回答。答完之後 App 會算出建議的數字，你按採用才會換，原本的目標不會自己變。' : '用來估算每天的消耗。改了之後會給新的建議，你按採用才會換。',
      line('想做什麼', GOALS[p.goal]),
      line('計算用性別', p.sex === 'female' ? '女' : p.sex === 'male' ? '男' : ''),
      line('年齡', age === null ? '' : `${age} 歲`),
      line('身高', isNum(p.heightCm) ? `${n1(p.heightCm)} cm` : ''),
      line('活動量', p.activity ? ACTIVITY[p.activity].label : ''),
      line('重量訓練', p.resistance === true ? '有' : p.resistance === false ? '沒有' : ''),
      line('健康狀況', Array.isArray(p.conditions) ? (cond.join('、') || '以上皆無') : ''),
      line('目前體重', bodyError ? '現在讀不到' : body && isNum(body.weightKg)
        ? `${n1(body.weightKg)} kg（${Number(body.weightDate.slice(5, 7))}/${Number(body.weightDate.slice(8))}，${machineName(p, body.source)}）` : loaded ? '' : '讀取中'),
      why ? el('div', { class: 'recap-tip', dataset: { testid: 'recheck' } }, why) : null,
      el('div', { class: 'panel-btns' },
        why && !missing.length ? el('button', { type: 'button', class: 'btn-solid', dataset: { testid: 'data-recheck' }, onclick: () => ask(true) }, '看新的建議') : null,
        el('button', { type: 'button', class: missing.length ? 'btn-solid' : 'btn', dataset: { testid: 'data-edit' }, onclick: () => ask(false) },
          missing.length ? '回答問題' : '修改我的資料')));
  }

  async function ask(toResult) {
    try { await loadBody(); } catch (err) { toast(`讀不到你的體重，請再試一次。${(err && err.message) || err}`, 'alert'); return; }
    openOnboard({
      store, profile: P(), body, today, again: true, toResult,
      onDone: async (saved, how) => {
        env.onSaved(saved);
        try { await loadBody(); } catch (err) { bodyError = true; }
        resetDraft();
        render();
        env.bar.saved(how.adopted ? '已儲存，目標已更新' : '已儲存，目標沒有變');
      },
    });
  }

  function proteinField() {
    const name = perKg ? 'proteinPerKg' : 'proteinTargetG';
    const box = field('proteinTargetG', perKg ? '蛋白質每公斤' : '蛋白目標', 'g', 'protein',
      numberInput(name, 'panel-proteinTargetG', { step: perKg ? '0.1' : '1' }));
    const swap = () => {
      const w = proteinWeight(usedKg(), Number(draft.heightCm) || null);
      if (!perKg) {
        if (!w) { toast('還沒有體重紀錄，先用克數填。', 'alert'); return; }
        if (Number(draft.proteinTargetG) > 0) draft.proteinPerKg = String(Math.round(Number(draft.proteinTargetG) / w * 100) / 100);
      } else if (w && Number(draft.proteinPerKg) > 0) draft.proteinTargetG = String(Math.round(Number(draft.proteinPerKg) * w));
      perKg = !perKg;
      render();
    };
    const mode = (text, on, testid) => el('button', {
      type: 'button', 'aria-pressed': on ? 'true' : 'false', dataset: { testid }, onclick: on ? null : swap,
    }, text);
    if (perKg) {
      box.appendChild(el('label', { class: 'check-row auto-row' },
        el('input', { type: 'checkbox', checked: auto, dataset: { testid: 'protein-auto' }, onchange: (ev) => { auto = ev.target.checked; needDoctor = []; doctorOk = false; refresh(); env.bar.refresh(); } }),
        el('span', null, '跟著體重自動更新', el('small', null, '每次記體重，就用最近一次的體重重算當天的蛋白質目標，不管哪台機器。過去的日子不會變。'))));
    }
    box.appendChild(el('span', { class: 'multi wide is-two' }, mode('每公斤幾克', perKg, 'protein-perkg'), mode('直接填克數', !perKg, 'protein-grams')));
    return box;
  }

  function carbPresets() {
    const { next } = draftProfile();
    const band = carbBand(next.kcalTargetBase, next.proteinTargetG);
    const b = (text, lo, hi, testid) => el('button', {
      type: 'button', 'aria-pressed': Number(draft.carbPctLo) === lo && Number(draft.carbPctHi) === hi ? 'true' : 'false', dataset: { testid },
      onclick: () => { set('carbPctLo', String(lo)); set('carbPctHi', String(hi)); render(); },
    }, text);
    return el('span', { class: 'multi wide is-two' },
      b(`國健署 ${band.lo}–${band.hi}%`, band.lo, band.hi, 'carb-hpa'), b('較低碳 35–45%', 35, 45, 'carb-low'));
  }

  function paceBox() {
    const { next } = draftProfile();
    const rec = recommend({ ...next, goalDate: null }, body, today);
    if (!rec.ok || rec.goal !== 'cut' || !rec.paces) return null;
    return el('div', { class: 'panel-item' },
      el('div', { class: 'panel-field' }, el('span', { class: 'field-label' }, el('span', null, '減重速度'), refButton('pace', () => refCtx('pace'), '減重速度'))),
      el('span', { class: 'multi wide is-three' }, Object.keys(PACE).map((id) => el('button', {
        type: 'button', 'aria-pressed': Number(draft.kcalTargetBase) === rec.paces[id].kcal ? 'true' : 'false', dataset: { testid: `pace-${id}` },
        onclick: () => { set('kcalTargetBase', String(rec.paces[id].kcal)); draft.pace = id; draft.goalDate = ''; render(); },
      }, `${PACE[id].label} ${n0(rec.paces[id].kcal)}`))),
      el('p', { class: 'field-hint' }, '按了會帶入熱量上限，按「儲存」才生效。'));
  }

  function dateField() {
    const box = field('goalDate', '想在哪天前達成', '', null, el('input', {
      id: 'panel-goalDate', type: 'date', min: addDays(today, 1), class: 'mono sunk-input is-date', value: draft.goalDate,
      dataset: { testid: 'goal-goalDate' }, oninput: (ev) => { set('goalDate', ev.target.value); refresh(); },
    }));
    hints.useDate = el('button', {
      type: 'button', class: 'link-btn', dataset: { testid: 'date-use' },
      onclick: (ev) => { set('kcalTargetBase', ev.currentTarget.dataset.kcal); render(); toast('已帶入熱量上限，按「儲存」才生效', 'info'); },
    }, '把這個熱量帶入熱量上限');
    box.appendChild(hints.useDate);
    return box;
  }

  function goalsSection() {
    if (env.unread()) {
      return sec('目標設定', '目前讀不到你的目標，所以先不能改，免得把原本的蓋掉。',
        el('div', { class: 'panel-btns' },
          el('button', {
            type: 'button', class: 'btn', dataset: { testid: 'goal-retry' },
            onclick: async (ev) => {
              const btn = ev.target;
              btn.disabled = true;
              try {
                await env.reread();
                reset();
              } catch (err) {
                btn.disabled = false;
                toast(`還是讀不到。${(err && err.message) || err}`, 'alert');
              }
            },
          }, '再讀一次')));
    }
    const rows = [];
    for (const { key, label, unit, step, min, max, optional, ref } of GOAL_FIELDS) {
      if (draft[key] === undefined) continue;
      rows.push(key === 'proteinTargetG' ? proteinField()
        : field(key, label, unit, ref, numberInput(key, `panel-${key}`, { step: String(step), min: String(min), max: String(max), placeholder: optional ? '可留空' : '必填' })));
      if (key === 'kcalTargetBase') rows.push(paceBox());
      if (key === 'carbPctHi') rows.push(carbPresets());
      if (key === 'goalBodyFatPct') rows.push(dateField());
    }
    return sec('目標設定', '每一欄旁邊的「參考」可以看國健署與其他出處的建議。留空也能存，那一項就只顯示吃了多少。',
      ...rows,
      needDoctor.length ? el('label', { class: 'recap-tip check-row' },
        el('input', { type: 'checkbox', checked: doctorOk, dataset: { testid: 'goal-doctor' }, onchange: (ev) => { doctorOk = ev.target.checked; } }),
        el('span', null, el('b', null, '這是醫師或營養師給我的數字'), el('br'), `${needDoctor.join('；')}。`)) : null);
  }

  // 回傳有沒有存成功：離開前選了「儲存」但沒存成，就留在這一頁。
  async function save() {
    try {
      if (!loaded) await loadBody();
      const p = P();
      const { errors, patch, next } = draftProfile();
      if (errors.length) { env.bar.fail(errors[0], ''); return false; }
      const rec = recommend(next, body, today);
      if (next.goalDate && next.goalDate !== p.goalDate) {
        const d = dateAdvice(next, body, rec, today);
        if (!d.ok) { env.bar.fail(`這個日期不能用。${d.text}`, ''); return false; }
      }
      const c = newProblems(p, next, usedBody(), today);
      if (c.errors.length) { env.bar.fail(c.errors[0], ''); return false; }
      if (c.doctor.length && !doctorOk) {
        needDoctor = c.doctor;
        render();
        host.querySelector('[data-testid="goal-doctor"]').scrollIntoView({ block: 'center' });
        env.bar.fail('有數字需要確認，請勾選最下面那一格再儲存', '');
        return false;
      }
      if (next.kcalTargetBase !== p.kcalTargetBase) {
        patch.targetSource = rec.ok && isNum(next.kcalTargetBase) && next.kcalTargetBase === rec.targets.kcalTargetBase ? 'app' : 'manual';
      }
      if (TARGETS.some((k) => next[k] !== p[k])) { patch.targetsAt = today; patch.targetsBasis = basisOf(next, body, today); }
      env.onSaved(await saveProfile(store, patch));
      resetDraft();
      render();
      env.bar.saved(c.warns.length ? `已儲存。${c.warns[0]}` : undefined);
      return true;
    } catch (err) {
      env.bar.fail(err);
      return false;
    }
  }

  function render() {
    clear(host);
    hints = {};
    if (!env.unread()) host.appendChild(dataSection());
    host.appendChild(goalsSection());
    if (!env.unread()) refresh();
    env.bar.edit('goals', env.unread() ? null : {
      changed: () => stamp() !== was, save, cancel: () => { resetDraft(); render(); }, ids: ['goal-cancel', 'goal-save'],
    });
    env.onIncomplete();
  }

  // 基本資料或熱量上限還沒填。懷孕、未滿 18 歲這些系統不給熱量建議的人，留空是正常的。
  function incomplete() {
    if (env.unread()) return false;
    const p = P();
    if (missingAnswers(p).length) return true;
    if (isNum(p.kcalTargetBase) || !loaded) return false;
    const rec = recommend(p, body, today);
    return !rec.ok || rec.targets.kcalTargetBase !== null;
  }

  async function start() {
    if (env.unread()) return;
    try { await loadBody(); } catch (err) { bodyError = true; }
    // 已經開始打字就不重畫，只更新說明，免得游標跳走。
    if (host.contains(document.activeElement)) { refresh(); env.onIncomplete(); } else render();
  }

  function reset() { resetDraft(); render(); start(); }
  reset();
  return { host, reset, incomplete };
}
