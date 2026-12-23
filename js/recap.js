// Slim · 每週回顧與熱量調整建議（設計 4.8）。純函式：給資料，回數字和一句話。
//
// 回顧只講發生了什麼。要不要改熱量另外算，而且每次最多 100 kcal、一定由使用者按下才改。
// 門檻是判斷，還沒有營養師審過。

import { addDays, dayTotals, diffDays, kcalCeiling } from './nutrition.js';
import { primaryOf, trendOf, machinesOf, bodyFrom } from './machines.js';
import { ageOf, bmiOf, checkTargets, has, isMinor, recommend } from './targets.js';
import { checkCtx } from './panel-goals.js';
import { profileOn } from './snapshot.js';
import { periodDates } from './period.js';

export const STEP = 100;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => Math.round(v * 100) / 100;
const n0 = (v) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(v);

// 上一次看過（或開始使用）滿 7 天才出現。
export function recapDue(profile, today) {
  const base = (profile && (profile.recapSeenAt || profile.onboardedAt)) || '';
  const from = String(base).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(from) && diffDays(from, today) >= 7;
}

// 往前第 n 個 7 天（0＝昨天往回 7 天）。今天還沒過完，不算進去。
const windowOf = (today, n) => ({ from: addDays(today, -7 * (n + 1)), to: addDays(today, -7 * n - 1) });
const inside = (w) => (x) => x.date >= w.from && x.date <= w.to;

// 一段期間的平均體重。只用同一台機器；標記生理期的日子不算。
function meanWeight(metrics, source, w, skip) {
  const v = metrics.filter((m) => m.source === source && isNum(m.weightKg) && m.weightKg > 0 && !skip.has(m.date)).filter(inside(w)).map((m) => m.weightKg);
  return { n: v.length, kg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null };
}

function pickSource(profile, metrics, today, skip, need) {
  const ids = [...new Set([trendOf(profile), primaryOf(profile), ...machinesOf(profile).map((m) => m.id)])];
  return ids.find((id) => [0, 1].every((n) => meanWeight(metrics, id, windowOf(today, n), skip).n >= need)) || null;
}

const skipDays = (profile, days, today) => (profile.trackPeriod ? periodDates(profile, days, today) : new Set());

export function weekStats(profile, days, metrics, today) {
  const w = windowOf(today, 0);
  const skip = skipDays(profile, days, today);
  const both = pickSource(profile, metrics, today, skip, 1);
  const source = both || [trendOf(profile), primaryOf(profile)].find((id) => meanWeight(metrics, id, w, skip).n) || null;
  const now = source ? meanWeight(metrics, source, w, skip).kg : null;
  const week = days.filter(inside(w));
  const eaten = week.map((day) => ({ day, p: profileOn(profile, day), t: dayTotals(day) })).filter((x) => x.t.count > 0);
  const kcal = eaten.map((x) => ({ v: x.t.kcal, hi: kcalCeiling(x.p, x.day).ceiling, lo: x.p.kcalFloor })).filter((x) => x.hi !== null);
  const prot = eaten.filter((x) => isNum(x.p.proteinTargetG) && x.p.proteinTargetG > 0);
  return {
    ...w,
    source,
    weightKg: now === null ? null : r2(now),
    deltaKg: both ? r2(now - meanWeight(metrics, both, windowOf(today, 1), skip).kg) : null,
    logged: eaten.length,
    kcalIn: kcal.length ? kcal.filter((x) => x.v <= x.hi && (!isNum(x.lo) || x.v >= x.lo)).length : null,
    proteinHit: prot.length ? prot.filter((x) => x.t.protein >= x.p.proteinTargetG).length : null,
    cardioDays: week.filter((d) => isNum(d.cardioKcal) && d.cardioKcal > 0).length,
    resistanceDays: week.filter((d) => d.didResistance).length,
    empty: !eaten.length && now === null && !week.some((d) => d.cardioKcal > 0 || d.didResistance),
  };
}

// 每週變化佔體重的百分比；任一邊不到 2 次體重就是 null。at＝往前第幾個 7 天開始比。
function weeklyPct(metrics, source, today, at, skip) {
  const [a, b] = [at, at + 1].map((n) => meanWeight(metrics, source, windowOf(today, n), skip));
  return a.n >= 2 && b.n >= 2 ? (a.kg - b.kg) / b.kg * 100 : null;
}

function muscleFell(profile, metrics) {
  const v = metrics.filter((m) => m.source === primaryOf(profile) && isNum(m.muscleKg)).slice(-2);
  return v.length === 2 && v[1].muscleKg < v[0].muscleKg;
}

// 回 null（這次不給建議）或 { kind, text, newKcal }。newKcal 有值才會有「改成」那顆鈕。
export function adviceFor(profile, days, metrics, today) {
  const p = profile || {};
  // 只給採用 App 算出數字的人；手動填的、醫師給的、留空的都不給。
  if (p.targetSource !== 'app' || !isNum(p.kcalTargetBase)) return null;
  if (['pregnant', 'lactating', 'eatingDisorder', 'diabetes'].some((c) => has(p, c))) return null;
  if (isMinor(ageOf(p, today))) return null;   // 成人的調整方式不適用
  const body = bodyFrom(metrics, p);
  const bmi = bmiOf(body.weightKg, p.heightCm);
  if (bmi !== null && bmi < 18.5) return null;
  const since = (d) => (d ? diffDays(String(d).slice(0, 10), today) : null);
  const age = since(p.targetsAt);
  if (age === null || age < 14) return null;
  if (p.adviceAt && since(p.adviceAt) < 14) return null;

  const skip = skipDays(p, days, today);
  const source = pickSource(p, metrics, today, skip, 2);
  const pct = source ? weeklyPct(metrics, source, today, 0, skip) : null;
  if (pct === null) return null;

  const rec = recommend(p, body, today);
  const goal = rec.ok ? rec.goal : p.goal;
  const size = `${Math.abs(Math.round(pct * 10) / 10)}%`;
  const went = Math.abs(pct) < 0.05 ? '體重幾乎沒變' : `這週平均${pct < 0 ? '掉' : '增加'} ${size}`;
  const muscle = muscleFell(p, metrics) ? '肌肉量在下降，先把蛋白質吃滿、維持重量訓練。' : '';
  // 女性沒有在標記生理期時，這兩週的體重可能只是水分。
  const cycle = p.sex === 'female' && !p.trackPeriod ? '體重可能受生理週期影響，可以再觀察 2 週。' : '';
  const out = (kind, text, step = 0) => {
    const say = (tail) => ({ kind, newKcal: null, text: `${muscle}${went}，${text}${tail}${cycle}` });
    if (!step) return say('');
    if (step < 0 && muscle) return say('先不要再少吃。');
    // 往下調不低於熱量下限，存著的和現在算出來的取高的那個。
    const floor = Math.max(p.kcalFloor || 0, rec.ok ? rec.floor : 0);
    const next = step > 0 ? p.kcalTargetBase + step : Math.max(p.kcalTargetBase + step, floor);
    if (step < 0 && p.kcalTargetBase - next < 10) return say('但熱量已經在下限，不建議再少吃。可以增加活動量，或問營養師。');
    const after = { ...p, kcalTargetBase: next };
    const was = checkTargets(p, checkCtx(p, body, today));
    const now = checkTargets(after, checkCtx(after, body, today));
    if (now.errors.length > was.errors.length || now.doctor.length > was.doctor.length) return say('');
    return {
      ...say(`建議每天${step > 0 ? '多' : '少'}吃 ${n0(Math.abs(next - p.kcalTargetBase))} kcal，上限從 ${n0(p.kcalTargetBase)} 改成 ${n0(next)}。`),
      newKcal: next,
    };
  };

  if (goal === 'cut') {
    if (pct < -1) return out('fast', '掉得太快，容易連肌肉一起掉。', STEP);
    if (pct <= -0.25) return out('ok', '速度合適，維持現在的目標。');
    // 隔 2 週的兩次比較都很慢，才建議少吃；那兩週也要是同一組目標。
    const last = age >= 28 ? weeklyPct(metrics, source, today, 2, skip) : null;
    if (last !== null && last > -0.25) return out('slow2', '兩次回顧都掉得很慢。', -STEP);
    return out('slow', '掉得比預期慢。先看看有沒有漏記，像是飲料、醬料和點心。');
  }
  if (goal === 'gain') {
    if (pct > 0.5) return out('fast', '增加得太快，多的多半是脂肪。', -STEP);
    if (pct <= 0) return out('slow', '還沒有增加。先看看熱量和蛋白質有沒有每天吃到。');
    return out('ok', '速度合適，維持現在的目標。');
  }
  if (goal === 'keep') {
    if (pct > 0.5) return out('up', '比維持多了一點。', -STEP);
    if (pct < -0.5) return out('down', '比維持少了一點。', STEP);
    return out('ok', '體重穩定，維持現在的目標。');
  }
  return null;
}
