// Slim · 純函式營養與日期計算。不碰 DOM、不碰 store。契約 §3。

import { MEAL_KEYS, EXTRA_KEYS } from './schema.js';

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
  for (const k of EXTRA_KEYS) out[k] = Number.isFinite(food[k]) ? r2(food[k] * ratio) : null;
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
    // 選下去就跳回我剛剛吃的那個份量，不用再打一次。
    defaultAmount: basis === 'per100g' ? amount : (unit === 'g' ? 1 : amount),
    defaultUnit: basis === 'per100g' ? 'g' : 'serving',
    source: it.source,
  };
  for (const k of SCALE_KEYS) out[k] = r2((Number(it[k]) || 0) / divisor);
  for (const k of EXTRA_KEYS) out[k] = Number.isFinite(it[k]) ? r2(it[k] / divisor) : null;
  return out;
}

export function mealTotals(items) {
  const list = Array.isArray(items) ? items : [];
  const out = { kcal: 0, protein: 0, fat: 0, carb: 0, sodium: null, fiber: null, sugar: null, count: list.length };
  for (const it of list) {
    for (const k of SCALE_KEYS) out[k] += Number(it[k]) || 0;
    // 全部都沒填就留 null。寫成 0 會讓人以為真的沒有吃到。
    for (const k of EXTRA_KEYS) if (Number.isFinite(it[k])) out[k] = (out[k] || 0) + it[k];
  }
  for (const k of SCALE_KEYS) out[k] = r2(out[k]);
  for (const k of EXTRA_KEYS) if (out[k] !== null) out[k] = r2(out[k]);
  return out;
}

export function dayTotals(day) {
  const byMeal = {};
  const out = { kcal: 0, protein: 0, fat: 0, carb: 0, sodium: null, fiber: null, sugar: null, count: 0, byMeal };
  for (const key of MEAL_KEYS) {
    const t = mealTotals(day && day.meals ? day.meals[key] : []);
    byMeal[key] = t;
    for (const k of SCALE_KEYS) out[k] += t[k];
    out.count += t.count;
    for (const k of EXTRA_KEYS) if (t[k] !== null) out[k] = (out[k] || 0) + t[k];
  }
  for (const k of SCALE_KEYS) out[k] = r2(out[k]);
  for (const k of EXTRA_KEYS) if (out[k] !== null) out[k] = r2(out[k]);
  return out;
}

// 有幾樣東西沒有填這一項（鈉、纖維、糖可以不填）。合計旁邊要講，不然會以為那就是全部。
export function missingCount(items, key) {
  return (Array.isArray(items) ? items : []).filter((it) => !Number.isFinite(it[key])).length;
}
export const dayItems = (day) => MEAL_KEYS.flatMap((k) => (day && day.meals && day.meals[k]) || []);

// 有氧回補率。2026-12-22 Tess 裁決，取代 12-18 的「熱量全額加回、碳水只回補一半」。
//
// 為什麼只回補一半：
//   ① 錶與器材報的是「總消耗」，裡面含你坐著不動本來也會燒的基礎代謝
//      （約每小時 50 到 80 kcal，一小時的運動約佔一成）。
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
  // 目標沒設就是 null，不是 0。回 0 的話，畫面會說「已超出上限」。
  const base = Number(profile && profile.kcalTargetBase) || null;
  const cardio = day && Number.isFinite(day.cardioKcal) ? day.cardioKcal : 0;
  const refund = r2(cardio * CARDIO_REFUND);
  return { base, cardio, refund, ceiling: base === null ? null : r2(base + refund) };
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
  const pctLo = Number.isFinite(p.carbPctLo) ? p.carbPctLo : null;
  const pctHi = Number.isFinite(p.carbPctHi) ? p.carbPctHi : null;
  const proteinKcal = r2((Number(p.proteinTargetG) || 0) * 4);

  // 熱量、蛋白、碳水比例少一個，碳水與脂肪就推不出來。回 null，不拿 0 去算出一個假的區間。
  if (ceiling === null || !proteinKcal || pctLo === null || pctHi === null) {
    return {
      carb: {
        base, cardio, refund, ceiling, proteinKcal, pctLo, pctHi,
        loKcal: null, hiKcal: null, lo: null, hi: null,
      },
      fat: { lo: null, hi: null, floor: Number.isFinite(p.fatFloorG) ? p.fatFloorG : null },
    };
  }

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

// 落在區間的哪一邊。'in'＝正常、'under'＝低於下界、'over'＝高於上界、null＝沒有區間。
export function bandSide(value, lo, hi) {
  if (lo === null || hi === null) return null;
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
  const target = Number(profile.proteinTargetG) || 0;
  if (!target) return null;
  const gap = target - (Number(totals && totals.protein) || 0);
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
  // 兩次量測相隔幾天，是日期相減、不加 1：14 號減 1 號是 13 天的變化量。
  const daysUsed = diffDays(first.date, last.date);
  const span = dateRange(first.date, last.date);
  const byDate = new Map((Array.isArray(days) ? days : []).map((d) => [d.date, d]));
  const intakes = [];
  for (const date of span) {
    const day = byDate.get(date);
    if (!day) continue;
    const t = dayTotals(day);
    if (t.count > 0) intakes.push(t.kcal);
  }
  // 「資料不足 7 天」只需要這一道：有 7 天攝取就代表兩次量測至少相隔 6 天，
  // 所以下面的除數不可能是 0。
  if (intakes.length < 7) return null;

  const avgIntake = r2(intakes.reduce((a, b) => a + b, 0) / intakes.length);
  const weightDeltaKg = r2(last.weightKg - first.weightKg);
  // 減號不可以寫成加號：瘦了代表身體另外燒掉了庫存，消耗要比吃進去的多。
  // 2026-12-23 以前寫成加號，每天吃 1470、13 天瘦 1 kg 會算出 878，實際約 2062。
  const tdee = r2(avgIntake - (weightDeltaKg * 7700) / daysUsed);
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

/* ───────────────── 期間彙總（給期間分析報告圖用） ─────────────────
   這一段刻意全是純函式：不碰 DOM、不碰 store，吃的是 listDays／listMetrics
   已經撈回來的陣列。期間報告圖與日後任何「這段期間怎麼樣」的畫面共用同一份算法，
   不要再在畫面裡用 for 迴圈手算一次——手算兩次就會出現兩個不一樣的答案。 */

// 一天算不算「有記錄」：以有沒有吃東西為準（count > 0）。
// 沒吃東西的那天不可以進平均的分母，否則休假沒打卡就會被算成「那天只吃了 0 kcal」，
// 平均攝取整個被拉低，而那正是她最常拿來對照的數字。
export function periodSummary(current, days, metrics) {
  const list = (Array.isArray(days) ? days : []).slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const rows = [];
  for (const day of list) {
    const totals = dayTotals(day);
    // 每一天用它自己當時的目標（見 snapshot.js），沒有存的用現在的。
    const profile = day.targets ? { ...current, ...day.targets } : current;
    const ceiling = kcalCeiling(profile, day);
    const macro = macroTargets(profile, day);
    rows.push({
      date: day.date, day, totals, ceiling, macro, logged: totals.count > 0,
      proteinTarget: Number(profile && profile.proteinTargetG) || null,
      kcalFloor: ceiling.ceiling === null ? null : Number(profile && profile.kcalFloor) || null,
    });
  }

  const eaten = rows.filter((r) => r.logged);
  const n = eaten.length;
  const sum = (pick) => eaten.reduce((a, r) => a + (Number(pick(r)) || 0), 0);
  const avg = (pick) => (n ? r2(sum(pick) / n) : 0);

  // 現在有設，或那段期間裡有任何一天設過，才算達標天數。
  const withKcal = eaten.filter((r) => r.ceiling.ceiling !== null);
  const withProt = eaten.filter((r) => r.proteinTarget);
  const protSet = withProt.length > 0 || !!(current && current.proteinTargetG);
  const kcalSet = withKcal.length > 0 || !!(current && current.kcalTargetBase);
  const carbDays = (side) => (eaten.some((r) => r.macro.carb.lo !== null) || macroTargets(current, null).carb.lo !== null
    ? eaten.filter((r) => bandSide(r.totals.carb, r.macro.carb.lo, r.macro.carb.hi) === side).length : null);
  const sodiumDays = eaten.filter((r) => r.totals.sodium !== null);

  const totalKcal = sum((r) => r.totals.kcal);
  const totalCarb = sum((r) => r.totals.carb);

  return {
    days: rows,
    dayCount: rows.length,
    loggedDays: n,
    avg: {
      kcal: avg((r) => r.totals.kcal),
      protein: avg((r) => r.totals.protein),
      carb: avg((r) => r.totals.carb),
      fat: avg((r) => r.totals.fat),
      // 鈉只有部分食物填得出來，分母要用「真的有鈉資料的那幾天」，
      // 不然沒填的那幾天會被當成 0 mg 把平均拉低。沒有任何一天有資料就回 null。
      sodium: sodiumDays.length
        ? r2(sodiumDays.reduce((a, r) => a + r.totals.sodium, 0) / sodiumDays.length)
        : null,
      waterMl: avg((r) => r.day.waterMl),
      ceiling: withKcal.length ? r2(withKcal.reduce((a, r) => a + r.ceiling.ceiling, 0) / withKcal.length) : (kcalSet ? 0 : null),
    },
    // 達標天數。分母一律是 loggedDays（沒吃的那天不算成功也不算失敗）。
    hit: {
      // 沒有設目標的那一項是 null，不是 0 天。
      kcal: kcalSet ? withKcal.filter((r) => r.totals.kcal <= r.ceiling.ceiling).length : null,
      protein: protSet ? withProt.filter((r) => r.totals.protein >= r.proteinTarget).length : null,
      carbIn: carbDays('in'),
      carbUnder: carbDays('under'),
      carbOver: carbDays('over'),
    },
    // 整段期間的結構佔比：拿總碳水熱量除以總攝取熱量，不是「每天佔比再平均」——
    // 後者會讓吃得少的那天與吃得多的那天同權重，那不是這段期間真正的結構。
    carbSharePct: totalKcal > 0 ? r2(totalCarb * 4 / totalKcal * 100) : null,
    cardio: {
      days: rows.filter((r) => Number(r.day.cardioKcal) > 0).length,
      kcal: r2(rows.reduce((a, r) => a + (Number(r.day.cardioKcal) || 0), 0)),
    },
    resistanceDays: rows.filter((r) => r.day.didResistance).length,
    weight: weightTrend(metrics),
  };
}

// 體重變化。跟 measuredTdee 用同一個取樣規則（家裡那台優先、沒有才用健身房那台），
// 因為兩個數字會並排出現在同一張圖上，取樣不同會讓它們互相矛盾。
export function weightTrend(metrics) {
  const all = (Array.isArray(metrics) ? metrics : []).filter((m) => Number.isFinite(m.weightKg));
  const home = all.filter((m) => m.source === 'home');
  const picked = (home.length >= 2 ? home : all.filter((m) => m.source === 'gym'))
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (picked.length < 2) return null;

  const first = picked[0];
  const last = picked[picked.length - 1];
  const spanDays = diffDays(first.date, last.date);
  if (spanDays <= 0) return null;

  const deltaKg = r2(last.weightKg - first.weightKg);
  const perWeekKg = r2(deltaKg * 7 / spanDays);
  return {
    source: picked[0].source,
    from: first.date,
    to: last.date,
    fromKg: r2(first.weightKg),
    toKg: r2(last.weightKg),
    spanDays,
    deltaKg,
    perWeekKg,
    // 教練看的是「佔體重的百分比」，健康區間是每週 0.5~1%。絕對公斤數在不同體重
    // 下意義不同，所以兩個都給。
    pctPerWeek: first.weightKg > 0 ? r2(perWeekKg / first.weightKg * 100) : null,
    points: picked.map((m) => ({ date: m.date, value: r2(m.weightKg) })),
  };
}
