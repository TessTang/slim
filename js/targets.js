// Slim · 每日目標怎麼算。純函式：不碰 DOM、不碰 store、不讀系統時間（今天由呼叫端給）。
// 設計文件 4.2–4.8。數字的官方出處寫在 js/refs.js，那一份同時是燈箱的內容。

import { fiberAi, bodyFatBand, HPA } from './refs.js';

export const PROTEIN_PER_KG = { min: 0.8, max: 2.2 };

export const KCAL_PER_KG = 7700;
export const ACTIVITY = {
  low: { factor: 1.4, label: '多半坐著', hint: '辦公室、讀書、開車' },
  mid: { factor: 1.6, label: '常站常走', hint: '店員、老師、常跑外務' },
  high: { factor: 1.8, label: '體力勞動', hint: '搬運、工地、農務' },
};
// 每天少吃幾大卡。標準就是國健署的「每天減少 500 大卡」，另外兩檔是 App 的估算。
export const PACE = {
  slow: { kcal: 250, label: '溫和' },
  std: { kcal: 500, label: '標準' },
  fast: { kcal: 750, label: '積極' },
};
export const GOALS = { cut: '減脂', keep: '維持', gain: '增肌' };
export const CONDITIONS = [
  { id: 'pregnant', label: '懷孕' },
  { id: 'lactating', label: '哺乳' },
  { id: 'eatingDisorder', label: '曾有飲食障礙' },
  { id: 'kidney', label: '腎臟病' },
  { id: 'heartFluid', label: '心臟病，需要限水' },
  { id: 'diabetes', label: '糖尿病，或正在用降血糖藥' },
];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pos = (v) => isNum(v) && v > 0;
const to10 = (n) => Math.round(n / 10) * 10;
const up10 = (n) => Math.ceil(n / 10 - 1e-9) * 10;
export const has = (p, id) => Array.isArray(p && p.conditions) && p.conditions.includes(id);

// 足歲。只有出生年月，所以生日當月就算滿。
export function ageOf(profile, today) {
  const m = /^(\d{4})-(\d{2})$/.exec(String((profile && profile.birthYm) || ''));
  if (!m) return null;
  const [y, mo] = String(today).split('-').map(Number);
  return y - Number(m[1]) - (mo < Number(m[2]) ? 1 : 0);
}

export const bmiOf = (weightKg, heightCm) => (pos(weightKg) && pos(heightCm)
  ? weightKg / (heightCm / 100) ** 2 : null);

// 你的身高對應的體重界線。算法照 TANITA 那張表：每條界線四捨五入到 0.1 公斤，
// 健康範圍的上緣是「過重起點減 0.1」。網頁上的表是 145–190 公分，46 列都對過（tests.html 第 37 組）。
export function weightRange(heightCm) {
  if (!pos(heightCm)) return null;
  const m2 = (heightCm / 100) ** 2;
  const at = (bmi) => Math.round(bmi * m2 * 10 + 1e-6);
  return {
    lo: at(HPA.bmiLo) / 10,
    hi: (at(HPA.bmiHi) - 1) / 10,
    over: at(HPA.bmiHi) / 10,
    obese: at(HPA.bmiObese) / 10,
  };
}

// 基礎代謝。順序：專業機台報告印的 → 用除脂體重算 → 用身高體重年齡算。
// suspicious＝前兩者跟第三者差超過 15%，多半是把骨骼肌填進除脂體重，畫面要請使用者確認。
export function bmrOf(profile, body, today) {
  const age = ageOf(profile, today);
  const p = profile || {};
  const b = body || {};
  if (age === null || !pos(p.heightCm) || !pos(b.weightKg) || !['male', 'female'].includes(p.sex)) return null;
  const base = 10 * b.weightKg + 6.25 * p.heightCm - 5 * age + (p.sex === 'male' ? 5 : -161);
  let kcal = base;
  let from = 'formula';
  if (pos(b.bmrKcal)) { kcal = b.bmrKcal; from = 'report'; } else if (pos(b.ffmKg) && b.ffmKg < b.weightKg) {
    kcal = 370 + 21.6 * b.ffmKg; from = 'ffm';
  }
  return { kcal, from, estimated: from !== 'report', suspicious: Math.abs(kcal - base) > base * 0.15 };
}

// 蛋白質用的體重：超過 BMI 24 的部分只算四分之一，體重很重的人才不會算出過高的克數。
export function proteinWeight(weightKg, heightCm) {
  if (!pos(weightKg)) return null;
  if (!pos(heightCm)) return weightKg;
  const top = HPA.bmiHi * (heightCm / 100) ** 2;
  return weightKg <= top ? weightKg : top + (weightKg - top) * 0.25;
}

export const defaultProteinPerKg = (age) => (isNum(age) && age >= 70 ? HPA.proteinElder : HPA.proteinAdult);

// 每天最多可以少吃多少：750 大卡、每週體重的 1%、不低於熱量下限，三個取最小。
export function maxDeficit(weightKg, tdee, floor) {
  return Math.max(0, Math.min(750, weightKg * 0.01 * KCAL_PER_KG / 7, tdee - floor));
}

export const weeksFor = (kg, deficit) => (kg > 0 && deficit > 0
  ? Math.ceil(kg * KCAL_PER_KG / deficit / 7 - 1e-9) : null);

// 哪些人不提供減脂。回 null＝可以。
export function cutBlock(profile, body, age) {
  const bmi = bmiOf(body && body.weightKg, profile && profile.heightCm);
  if (has(profile, 'pregnant') || has(profile, 'lactating')) return '懷孕或哺乳期間不提供減脂目標，請用醫師或營養師給的數字。';
  if (has(profile, 'eatingDisorder')) return '這個狀況不提供減脂目標，先以維持為主。';
  if (has(profile, 'diabetes')) return '有糖尿病或使用降血糖藥，減脂目標請先問醫師。這裡先給維持的數字。';
  if (bmi !== null && bmi < HPA.bmiLo) return '你的 BMI 低於 18.5，不提供減脂目標。';
  return null;
}

export const missingAnswers = (p) => {
  const out = [];
  if (!GOALS[p && p.goal]) out.push('目標');
  if (!['male', 'female'].includes(p && p.sex)) out.push('性別');
  if (!/^\d{4}-\d{2}$/.test(String((p && p.birthYm) || ''))) out.push('出生年月');
  if (!pos(p && p.heightCm)) out.push('身高');
  if (!ACTIVITY[p && p.activity]) out.push('平常活動量');
  if (typeof (p && p.resistance) !== 'boolean') out.push('有沒有重量訓練');
  if (!Array.isArray(p && p.conditions)) out.push('健康狀況');
  return out;
};

// 從「使用者回答的資料」算出建議目標。不寫任何東西，也不改 profile。
// 回 { ok:false, missing } 或 { ok:true, …, targets }。targets 的欄位名就是 profile 的欄位名，
// 所以「採用」就是把它存進 profile。值是 null 代表不自動給，請使用者填專業人員的數字。
export function recommend(profile, body, today) {
  const p = profile || {};
  const b = body || {};
  const missing = missingAnswers(p);
  if (!pos(b.weightKg)) missing.push('體重');
  if (missing.length) return { ok: false, missing };
  const age = ageOf(p, today);
  if (age < 18) return { ok: false, missing: [], minor: true };

  const bmr = bmrOf(p, b, today);
  const tdee = to10(bmr.kcal * ACTIVITY[p.activity].factor);
  const floor = Math.min(up10(Math.max(bmr.kcal, HPA.kcalMin)), tdee);
  const noAuto = has(p, 'pregnant') || has(p, 'lactating');
  const block = cutBlock(p, b, age);
  const notes = [];

  let goal = p.goal;
  if (goal === 'cut' && block) { goal = 'keep'; notes.push(block); }
  if (goal === 'gain' && !p.resistance) {
    goal = 'keep';
    notes.push('沒有重量訓練時多吃，增加的多半是脂肪，所以先給維持的數字。開始重訓之後可以再改。');
  }
  const pace = PACE[p.pace] ? p.pace : (age >= 70 ? 'slow' : 'std');
  if (goal === 'cut' && age >= 70) notes.push('70 歲以上減脂前，建議先問過醫師或營養師。');

  const paces = {};
  for (const id of Object.keys(PACE)) {
    const kcal = Math.max(floor, up10(tdee - Math.min(PACE[id].kcal, maxDeficit(b.weightKg, tdee, floor))));
    paces[id] = { kcal, deficit: tdee - kcal };
  }

  let kcal = tdee;
  if (goal === 'cut') {
    if (paces[pace].deficit < 100) {
      goal = 'keep';
      notes.push('你的每日消耗只比熱量下限多一點，靠少吃沒有空間。建議吃到維持的熱量，加上重量訓練。');
    } else {
      kcal = paces[pace].kcal;
      if (!p.resistance) notes.push('建議開始重量訓練，減脂時比較留得住肌肉。');
    }
  } else if (goal === 'gain') kcal = to10(tdee * 1.1);

  const noProtein = noAuto || has(p, 'kidney');
  const perKg = isNum(p.proteinPerKg)
    ? Math.min(PROTEIN_PER_KG.max, Math.max(PROTEIN_PER_KG.min, p.proteinPerKg)) : defaultProteinPerKg(age);
  const protWeight = proteinWeight(b.weightKg, p.heightCm);
  const protCap = Math.floor(kcal * 0.35 / 4);
  const protein = Math.min(Math.round(perKg * protWeight), protCap);
  const carb = carbBand(kcal, protein);
  if (carb.squeezed) notes.push('蛋白質佔的比例比較高，所以碳水的範圍往下讓了一點，留至少 20% 給脂肪。');
  if (protein * 4 / kcal * 100 < HPA.proteinLo) notes.push('蛋白質佔熱量不到 10%，脂肪的範圍會寬一點，盡量吃在熱量的 30% 以內。');

  return {
    ok: true, age, bmr, tdee, floor, goal, askedGoal: p.goal, pace, paces, notes, noAuto,
    bmi: bmiOf(b.weightKg, p.heightCm),
    hideRemaining: has(p, 'eatingDisorder'),
    protein: { perKg, weightKg: protWeight, capped: Math.round(perKg * protWeight) > protCap },
    targets: {
      kcalTargetBase: noAuto ? null : kcal,
      kcalFloor: noAuto ? null : floor,
      proteinTargetG: noProtein ? null : protein,
      carbPctLo: carb.lo,
      carbPctHi: carb.hi,
      waterTargetMl: noAuto || has(p, 'kidney') || has(p, 'heartFluid') ? null : waterFor(b.weightKg),
      sodiumMaxMg: HPA.sodiumMax,
      fiberTargetG: fiberAi(p.sex, age, p.activity),
      tdeeFormula: tdee,
    },
  };
}

export const waterFor = (weightKg) => (pos(weightKg) ? Math.min(5000, Math.max(500, Math.round(weightKg * 30 / 100) * 100)) : null);

// 國健署 50–60%。蛋白質佔得多時往下讓，保證脂肪至少還有 20%。
export function carbBand(kcal, proteinG) {
  const pct = pos(kcal) && isNum(proteinG) ? proteinG * 4 / kcal * 100 : 0;
  const hi = Math.min(HPA.carbHi, Math.floor(100 - pct - HPA.fatLo + 1e-9));
  const lo = Math.min(HPA.carbLo, hi - 10);
  return { lo, hi, squeezed: hi < HPA.carbHi };
}

// ---- 目標體重、體脂率、日期 ----

export function weightForBodyFat(body, goalPct) {
  const b = body || {};
  const ffm = pos(b.ffmKg) ? b.ffmKg : (pos(b.weightKg) && pos(b.bodyFatPct) ? b.weightKg * (1 - b.bodyFatPct / 100) : null);
  if (ffm === null || !pos(goalPct) || goalPct >= 100) return null;
  return Math.round(ffm / (1 - goalPct / 100) * 10) / 10;
}

// 兩個都填時以目標體重為準，體脂率只拿來追蹤。
export function goalWeightOf(profile, body) {
  const p = profile || {};
  if (pos(p.goalWeightKg)) return p.goalWeightKg;
  if (!pos(p.goalBodyFatPct)) return null;
  // 換算只用在降體脂。目標不低於目前的數字時，除脂體重不變的假設會算出「要變重」，那不是目標。
  if (body && pos(body.bodyFatPct) && p.goalBodyFatPct >= body.bodyFatPct) return null;
  return weightForBodyFat(body, p.goalBodyFatPct);
}

// 想在某一天前達成，每天要少吃多少。做不到就回最快的日期，不接受那一天。
export function planForDate({ fromKg, toKg, days, tdee, floor, heightCm }) {
  const kg = fromKg - toKg;
  const range = weightRange(heightCm);
  if (range && toKg < range.lo) return { ok: false, reason: 'too-light', minKg: range.lo };
  const limit = maxDeficit(fromKg, tdee, floor);
  if (!(kg > 0)) return { ok: false, reason: 'no-loss' };
  if (limit < 100) return { ok: false, reason: 'no-room' };
  const need = days > 0 ? kg * KCAL_PER_KG / days : Infinity;
  const fastestDays = Math.ceil(kg * KCAL_PER_KG / limit - 1e-9);
  if (need > limit + 1e-9) return { ok: false, reason: 'too-soon', fastestDays };
  // 每天差不到 100 大卡，漏記一口就蓋過去了，看不出有沒有在照計畫走。
  if (need < 100) return { ok: false, reason: 'too-slow', slowestDays: Math.floor(kg * KCAL_PER_KG / 100), fastestDays };
  return { ok: true, deficit: need, kcal: up10(tdee - need), fastestDays };
}

// ---- 手動輸入的檢查。設定、匯入、上傳共用這一支 ----
//
// 回 { errors, doctor, warns }：
//   errors 有東西就不能存；doctor 有東西就要勾「這是醫師或營養師給我的數字」才能存；
//   warns 只是說明，不擋。偏離國健署的設定一律只說明，不阻擋。
export function checkTargets(next, ctx = {}) {
  const errors = [];
  const doctor = [];
  const warns = [];
  const n = next || {};
  const { tdee, block, heightCm, sex, age, body } = ctx;
  const kcal = n.kcalTargetBase;
  // 系統自己算出來的數字不用再勾「醫師給的」（例如很瘦小的人，維持熱量本來就低於 1200）。
  const rec = ctx.rec || {};
  const mine = (key) => isNum(n[key]) && n[key] === rec[key];

  if (isNum(kcal)) {
    if (kcal < 800) errors.push('熱量上限不能低於 800 kcal');
    else if (mine('kcalTargetBase')) { /* 採用建議值 */ } else if (kcal < HPA.kcalMin) doctor.push('熱量上限低於國健署的 1200 kcal');
    else if (block && pos(tdee) && kcal < tdee) doctor.push('你的狀況不提供減脂，這個熱量低於每日消耗');
    if (isNum(n.kcalFloor) && kcal < n.kcalFloor) errors.push('熱量上限不能低於熱量下限');
    if (pos(tdee) && kcal > tdee * 1.3) errors.push(`熱量上限不能超過每日消耗的 130%（${Math.round(tdee * 1.3)} kcal）`);
    if (pos(tdee) && (tdee - kcal) * 7 / KCAL_PER_KG > 1) warns.push('這個熱量每週會掉超過 1 公斤，過度激烈，容易掉肌肉也容易復胖。');
  }
  if (isNum(n.kcalFloor)) {
    if (n.kcalFloor < 800) errors.push('熱量下限不能低於 800 kcal');
    else if (!mine('kcalFloor') && n.kcalFloor < HPA.kcalMin) doctor.push('熱量下限低於國健署的 1200 kcal');
  }
  const protPct = pos(kcal) && isNum(n.proteinTargetG) ? n.proteinTargetG * 4 / kcal * 100 : 0;
  if (protPct > 35 + 1e-9) errors.push(`蛋白質不能超過熱量的 35%（最多 ${Math.floor(kcal * 0.35 / 4)} g）`);
  if (isNum(n.proteinTargetG) && body && pos(body.weightKg) && !mine('proteinTargetG')) {
    const w = proteinWeight(body.weightKg, heightCm);
    const lo = Math.floor(w * PROTEIN_PER_KG.min);
    const hi = Math.ceil(w * PROTEIN_PER_KG.max);
    if (n.proteinTargetG < lo || n.proteinTargetG > hi) errors.push(`蛋白質要在每公斤 0.8 到 2.2 g 之間，換算你的體重是 ${lo}–${hi} g`);
  }
  if (protPct > HPA.proteinHi && protPct <= 35 + 1e-9) warns.push('蛋白質佔熱量的比例高於國健署建議的 10–20%。');
  if (isNum(n.waterTargetMl) && (n.waterTargetMl < 500 || n.waterTargetMl > 5000)) errors.push('飲水目標要在 500 到 5000 ml 之間');

  if (isNum(n.carbPctLo) && isNum(n.carbPctHi)) {
    if (n.carbPctLo < 20) errors.push('碳水下限不能低於 20%');
    if (n.carbPctHi > 65) errors.push('碳水上限不能高於 65%');
    if (n.carbPctLo > n.carbPctHi) errors.push('碳水下限不能大於上限');
    else if (protPct && protPct + n.carbPctHi > 80 + 1e-9) errors.push('蛋白質加碳水不能超過 80%，要留至少 20% 給脂肪');
    if (n.carbPctLo < HPA.carbLo) warns.push('碳水低於國健署建議的 50–60%，屬於個人飲食選擇。');
    if (n.carbPctLo < HPA.carbLo && !(mine('carbPctLo') && mine('carbPctHi')) && has(ctx.profile, 'diabetes')) {
      doctor.push('有糖尿病或使用降血糖藥，較低碳要先問過醫師');
    }
  }

  const range = weightRange(heightCm);
  if (range && isNum(n.goalWeightKg)) {
    if (n.goalWeightKg < range.lo) errors.push(`目標體重不能低於 ${range.lo} kg（BMI 18.5）`);
    else if (n.goalWeightKg > range.hi) warns.push('這個目標體重仍在過重範圍。');
  }
  if (isNum(n.goalBodyFatPct)) {
    const band = bodyFatBand(sex, age, n.goalBodyFatPct, { exact: true });
    if (band && band.id === 'lean') errors.push(`目標體脂率不能落在「消瘦」，至少要 ${band.min} %`);
    const byFat = weightForBodyFat(body, n.goalBodyFatPct);
    const now = body && body.bodyFatPct;
    const down = !pos(now) || n.goalBodyFatPct < now;
    if (byFat === null && !isNum(n.goalWeightKg)) {
      errors.push('還沒有體脂紀錄，沒辦法從目標體脂率換算體重。請先記一次有體脂率的量測，或改填目標體重。');
    }
    if (byFat !== null && down) {
      if (range && byFat < range.lo) errors.push(`這個體脂率換算成體重約 ${byFat} kg，低於 BMI 18.5 的 ${range.lo} kg`);
      else if (isNum(n.goalWeightKg) && Math.abs(byFat - n.goalWeightKg) > 2) {
        warns.push(`這個體脂率換算成體重約 ${byFat} kg，跟你填的目標體重差超過 2 kg，請確認一下。`);
      }
    }
  }
  return { errors, doctor, warns };
}
