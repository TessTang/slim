// Slim · 純函式營養與日期計算。不碰 DOM、不碰 store。契約 §3。

import { MEAL_KEYS, CARB_PCT_LO, CARB_PCT_HI } from './schema.js';

const r2 = (n) => Math.round(n * 100) / 100;

const SCALE_KEYS = ['kcal', 'protein', 'fat', 'carb'];

function ratioOf(food, amount, unit) {
  if (unit === 'g') {
    if (food.basis === 'per100g') return amount / 100;
    if (food.basis === 'perServing') {
      if (!Number.isFinite(food.servingGrams) || food.servingGrams <= 0) {
        throw new Error('無法換算克數');
      }
      return amount / food.servingGrams;
    }
  }
  if (unit === 'serving') {
    if (food.basis === 'perServing') return amount;
    if (food.basis === 'per100g') {
      if (!Number.isFinite(food.servingGrams) || food.servingGrams <= 0) {
        throw new Error('無法換算份數');
      }
      return (amount * food.servingGrams) / 100;
    }
  }
  throw new Error(`無法換算：unit ${unit} 對 basis ${food.basis}`);
}

// 一樣食物「選下去就該出現的份量」。食物自己記住 defaultAmount 與 defaultUnit，
// 所以奇亞籽可以預設 10 g 而不是 1 份（1 份 = 20 g，她每天只吃半份）。
// 沒設過、或設了程式換算不出來的組合（例如要用 g 卻不知道一份幾克），就退回安全值。
export function defaultPortion(food) {
  const f = food || {};
  const amount = Number(f.defaultAmount);
  const hasGrams = Number.isFinite(f.servingGrams) && f.servingGrams > 0;
  const wantG = f.defaultUnit === 'g';
  const wantServing = f.defaultUnit === 'serving';

  if (f.basis === 'perServing') {
    const unit = wantG && hasGrams ? 'g' : 'serving';
    const fallback = unit === 'g' ? f.servingGrams : 1;
    return { amount: amount > 0 ? amount : fallback, unit };
  }
  // per100g：預設就是克（或毫升）。只有在知道一份幾克時才允許用「份」。
  const unit = wantServing && hasGrams ? 'serving' : 'g';
  const fallback = unit === 'serving' ? 1 : 100;
  return { amount: amount > 0 ? amount : fallback, unit };
}

// 「把這次的份量設成預設」要寫回去的那兩個欄位。只回 patch，不碰 store。
export function portionAsDefault(amount, unit) {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('份量要大於 0');
  if (unit !== 'g' && unit !== 'serving') throw new Error('單位只能是 g 或 serving');
  return { defaultAmount: amount, defaultUnit: unit };
}

export function scaleFood(food, amount, unit) {
  if (!Number.isFinite(amount)) throw new Error('份量必須是數字');
  const ratio = ratioOf(food, amount, unit);
  const out = {};
  for (const k of SCALE_KEYS) out[k] = r2((Number(food[k]) || 0) * ratio);
  out.sodium = Number.isFinite(food.sodium) ? r2(food.sodium * ratio) : null;
  return out;
}

// scaleFood 的反函數：拿「我吃了 140 g，那一份是 125 kcal」反推成一筆 Food。
//
// 存在的理由是它有兩個呼叫端（AI 估算的預覽、今天頁的某一列），而它們算的是
// 同一件事。各寫一份的話兩邊的乘除遲早漂移，而漂移的症狀是食物庫裡多一筆
// 安靜錯掉的數字——不會報錯，只會讓之後每一次吃到它都算錯。
//
// 不回 id / useCount / lastUsedAt / updatedAt：那四個是 store 的事（契約 §2）。
//
// basis 是呼叫端選的，但不是兩個都永遠選得到：用「份」記的那一筆不知道一份幾克
// （DayItem 沒有 servingGrams 這一欄），所以換不出每 100 公克。allowedBasis()
// 回答「這一筆可以選哪些」，畫面拿它決定要畫幾顆按鈕。
export function allowedBasis(item) {
  return (item && item.unit === 'serving') ? ['perServing'] : ['per100g', 'perServing'];
}

export function foodFromPortion(item, opts) {
  const it = item || {};
  const o = opts || {};
  const amount = Number(it.amount);
  const unit = it.unit === 'serving' ? 'serving' : 'g';
  // 今天頁的編輯表單早就有這條防呆，措辭沿用（js/screens/today.js）。
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('份量要大於 0');

  const allowed = allowedBasis({ unit });
  const basis = allowed.includes(o.basis) ? o.basis : allowed[0];

  // 快照的值要除以多少才變成「一個 basis 單位」的值。
  //   g   + per100g    → 每 100 g：除以 amount/100
  //   g   + perServing → 「我吃的這一份」就是一份：除以 1，一份等於 amount 克
  //   份  + perServing → 除以份數
  const divisor = unit === 'g'
    ? (basis === 'per100g' ? amount / 100 : 1)
    : amount;

  const label = typeof it.servingLabel === 'string' && it.servingLabel.trim()
    ? it.servingLabel.trim() : null;

  const out = {
    name: String(it.name || '').trim(),
    brand: typeof it.brand === 'string' && it.brand.trim() ? it.brand.trim() : null,
    basis,
    // perServing 沒有份量名稱就顯示不出來（契約 §1 說必填），退路是「份」。
    servingLabel: basis === 'perServing' ? (label || '份') : label,
    // 「份」記的那一筆不知道一份幾克；克記的那一筆，一份就是我吃的那麼多克。
    servingGrams: basis === 'perServing' && unit === 'g' ? amount : null,
    sodium: Number.isFinite(it.sodium) ? r2(it.sodium / divisor) : null,
    // 選下去就跳回我剛剛吃的那個份量，不用再打一次。
    defaultAmount: basis === 'per100g' ? amount : (unit === 'g' ? 1 : amount),
    defaultUnit: basis === 'per100g' ? 'g' : 'serving',
    source: it.source,
  };
  for (const k of SCALE_KEYS) out[k] = r2((Number(it[k]) || 0) / divisor);
  return out;
}

export function mealTotals(items) {
  const list = Array.isArray(items) ? items : [];
  const out = { kcal: 0, protein: 0, fat: 0, carb: 0, sodium: null, count: list.length };
  let sodiumSeen = false;
  let sodiumSum = 0;
  for (const it of list) {
    for (const k of SCALE_KEYS) out[k] += Number(it[k]) || 0;
    if (Number.isFinite(it.sodium)) {
      sodiumSeen = true;
      sodiumSum += it.sodium;
    }
  }
  for (const k of SCALE_KEYS) out[k] = r2(out[k]);
  out.sodium = sodiumSeen ? r2(sodiumSum) : null;
  return out;
}

export function dayTotals(day) {
  const byMeal = {};
  const out = { kcal: 0, protein: 0, fat: 0, carb: 0, sodium: null, count: 0, byMeal };
  let sodiumSeen = false;
  let sodiumSum = 0;
  for (const key of MEAL_KEYS) {
    const t = mealTotals(day && day.meals ? day.meals[key] : []);
    byMeal[key] = t;
    for (const k of SCALE_KEYS) out[k] += t[k];
    out.count += t.count;
    if (t.sodium !== null) {
      sodiumSeen = true;
      sodiumSum += t.sodium;
    }
  }
  for (const k of SCALE_KEYS) out[k] = r2(out[k]);
  out.sodium = sodiumSeen ? r2(sodiumSum) : null;
  return out;
}

// 有氧回補率。2026-12-22 Tess 裁決，取代 12-18 的「熱量全額加回、碳水只回補一半」。
//
// 為什麼只回補一半：
//   ① 錶與器材報的是「總消耗」，裡面含你坐著不動本來也會燒的基礎代謝
//      （以 BMR 1273 估算約每小時 53 kcal，一小時的運動約佔 11%）。
//   ② 腕式裝置本身普遍高估 20~40%，而這個數字是手打進來的（today.js 的有氧欄），
//      來源就是那隻錶。全額加回一個已經灌水的數字＝灌兩次水。
//   ③ 就算數字準確，全補也會讓運動對赤字的貢獻變成 0——流的汗只換到可以多吃。
//
// 0.5 不是算出來的精確值，是吸收掉②與③的保守整數（教練實務常見 50~70%，取下緣）。
//
// 為什麼回補率只定在這裡一個地方：碳水區間用的是同一個 ceiling 去切 35~45%
// （macroTargets），所以三條量柱共用同一個分母。定兩次的話，
// 「熱量還剩很多、碳水卻滿了」就需要額外解釋，而那個解釋沒有地方可以寫。
export const CARDIO_REFUND = 0.5;

export function kcalCeiling(profile, day) {
  const base = Number(profile.kcalTargetBase) || 0;
  const cardio = day && Number.isFinite(day.cardioKcal) ? day.cardioKcal : 0;
  const refund = r2(cardio * CARDIO_REFUND);
  return { base, cardio, refund, ceiling: r2(base + refund) };
}

// 碳水與脂肪的額度。三軌的語意各不相同，別把它們想成同一種東西：
//   熱量＝上限（越線就是超）、蛋白＝下限（填滿才達標）、碳水＝**區間**（兩端都不正常）。
//
// 2026-12-22 Tess 裁決，推翻 12-18 的「碳水＝分剩下的＋carbCapG 封頂」整套：
//   ① 碳水變權威：直接是當日熱量上限的 carbPctLo~carbPctHi（預設 35~45%）。
//   ② 脂肪變推導值：上限扣掉蛋白與碳水之後剩下的那塊。所以脂肪也是一個區間——
//      碳水吃到上界時脂肪只剩下界，反之亦然（兩者是同一塊空間的兩邊）。
//   ③ carbCapG 封頂退場。它原本擋的是「有氧把赤字吃回去」，而那件事現在由
//      kcalCeiling 的 CARDIO_REFUND 在更上游擋掉了，留著會變成第二道互相打架的閘門。
//
// 分母是「當日熱量上限」而不是「實際吃進去的熱量」：刻度必須整天固定，
// 否則早上只吃 200 kcal 時區間會縮成 17~22 g，吃一根香蕉就爆表，條子沒辦法
// 回答「我晚餐還能吃多少飯」。實際攝取結構的佔比是回顧用的另一個數字，
// 由 carbSharePct() 另外算，放在展開明細裡。
export function macroTargets(profile, day) {
  const p = profile || {};
  const { base, cardio, refund, ceiling } = kcalCeiling(p, day);
  const pctLo = Number.isFinite(p.carbPctLo) ? p.carbPctLo : CARB_PCT_LO;
  const pctHi = Number.isFinite(p.carbPctHi) ? p.carbPctHi : CARB_PCT_HI;
  const proteinKcal = r2((Number(p.proteinTargetG) || 0) * 4);

  const carbLoKcal = r2(ceiling * pctLo / 100);
  const carbHiKcal = r2(ceiling * pctHi / 100);

  // 脂肪是補數：碳水拿得多，脂肪就剩得少。蛋白與碳水把上限吃完時是 0 而不是負數——
  // 負數會讓量柱畫出反方向的填充，而「沒有空間」本來就該顯示成 0。
  const fatOf = (carbKcal) => {
    const room = ceiling - proteinKcal - carbKcal;
    return room > 0 ? r2(room / 9) : 0;
  };

  return {
    carb: {
      base, cardio, refund, ceiling, proteinKcal, pctLo, pctHi,
      loKcal: carbLoKcal, hiKcal: carbHiKcal,
      lo: r2(carbLoKcal / 4), hi: r2(carbHiKcal / 4),
    },
    fat: {
      // 碳水吃上界 ⇒ 脂肪只剩下界；碳水吃下界 ⇒ 脂肪可以到上界。
      lo: fatOf(carbHiKcal),
      hi: fatOf(carbLoKcal),
      floor: Number.isFinite(p.fatFloorG) ? p.fatFloorG : null,
    },
  };
}

// 落在區間的哪一邊。'in'＝正常、'under'＝低於下界、'over'＝高於上界。
export function bandSide(value, lo, hi) {
  const v = Number(value) || 0;
  if (v < lo) return 'under';
  if (v > hi) return 'over';
  return 'in';
}

// 回顧用的「實際結構佔比」：碳水熱量 ÷ 實際吃進去的熱量。
// 與量柱的刻度（分母是上限）刻意不同，兩個數字各回答一個問題，所以兩個都要有。
// 還沒吃東西時分母是 0，回 null 而不是 0——0 會被讀成「碳水佔 0%」，那是假的。
export function carbSharePct(totals) {
  const kcal = Number(totals && totals.kcal) || 0;
  if (kcal <= 0) return null;
  return r2((Number(totals.carb) || 0) * 4 / kcal * 100);
}

export function proteinGap(profile, totals) {
  const gap = (Number(profile.proteinTargetG) || 0) - (Number(totals && totals.protein) || 0);
  return gap > 0 ? r2(gap) : 0;
}

// ---- 日期。一律 YYYY-MM-DD 字串、固定 Asia/Taipei（UTC+8，無日光節約） ----

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (n) => String(n).padStart(2, '0');

function keyOfUtc(d) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function todayKey(profile, now) {
  const rollover = profile && Number.isFinite(profile.dayRolloverHour) ? profile.dayRolloverHour : 4;
  const at = now instanceof Date ? now : new Date();
  const taipei = new Date(at.getTime() + TAIPEI_OFFSET_MS);
  const shifted = new Date(taipei.getTime() - rollover * 60 * 60 * 1000);
  return keyOfUtc(shifted);
}

export function parseDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
  if (!m) throw new Error(`日期格式必須是 YYYY-MM-DD：${dateStr}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

export function addDays(dateStr, n) {
  return keyOfUtc(new Date(parseDate(dateStr).getTime() + n * DAY_MS));
}

export function diffDays(fromDate, toDate) {
  return Math.round((parseDate(toDate).getTime() - parseDate(fromDate).getTime()) / DAY_MS);
}

export function dateRange(fromDate, toDate) {
  const out = [];
  const span = diffDays(fromDate, toDate);
  if (span < 0) return out;
  for (let i = 0; i <= span; i += 1) out.push(addDays(fromDate, i));
  return out;
}

export function weekdayLabel(dateStr) {
  const names = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  return names[parseDate(dateStr).getUTCDay()];
}

export function movingAverage(points, windowSize) {
  const list = Array.isArray(points) ? points : [];
  const size = Math.max(1, Math.round(windowSize) || 1);
  return list.map((p, i) => {
    const slice = list.slice(Math.max(0, i - size + 1), i + 1);
    const nums = slice.map((s) => s.value).filter((v) => Number.isFinite(v));
    const ready = slice.length === size && nums.length === size;
    return { date: p.date, value: ready ? r2(nums.reduce((a, b) => a + b, 0) / size) : null };
  });
}

export function measuredTdee(days, metrics, windowDays = 14) {
  const all = (Array.isArray(metrics) ? metrics : []).filter((m) => Number.isFinite(m.weightKg));
  const home = all.filter((m) => m.source === 'home');
  const picked = (home.length ? home : all.filter((m) => m.source === 'gym'))
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (picked.length < 2) return null;

  const lastDate = picked[picked.length - 1].date;
  const firstAllowed = addDays(lastDate, -(Math.max(1, windowDays) - 1));
  const inWindow = picked.filter((m) => m.date >= firstAllowed);
  if (inWindow.length < 2) return null;

  const first = inWindow[0];
  const last = inWindow[inWindow.length - 1];
  const daysUsed = diffDays(first.date, last.date) + 1;
  const span = dateRange(first.date, last.date);
  const byDate = new Map((Array.isArray(days) ? days : []).map((d) => [d.date, d]));
  const intakes = [];
  for (const date of span) {
    const day = byDate.get(date);
    if (!day) continue;
    const t = dayTotals(day);
    if (t.count > 0) intakes.push(t.kcal);
  }
  // 「資料不足 7 天」只需要這一道：intakes 一定不多於 daysUsed，
  // 所以另外再擋一次 daysUsed < 7 是永遠跑不到的死碼。
  if (intakes.length < 7) return null;

  const avgIntake = r2(intakes.reduce((a, b) => a + b, 0) / intakes.length);
  const weightDeltaKg = r2(last.weightKg - first.weightKg);
  const tdee = r2(avgIntake + (weightDeltaKg * 7700) / daysUsed);
  return { tdee, daysUsed, weightDeltaKg, avgIntake };
}

export function waistToHip(metric) {
  if (!metric || !Number.isFinite(metric.waistCm) || !Number.isFinite(metric.hipCm)) return null;
  return r2(metric.waistCm / metric.hipCm);
}

export function waistToHeight(metric, profile) {
  if (!metric || !Number.isFinite(metric.waistCm) || !profile || !profile.heightCm) return null;
  return r2(metric.waistCm / profile.heightCm);
}
