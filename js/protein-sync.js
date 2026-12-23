// Slim · 蛋白質目標「跟著體重自動更新」。
//
// 只有選了「每公斤幾克」又打開這個開關的人才會動。用最近一次體重，不管哪台機器。
// 改的是現在的目標與今天；過去的日子由 saveProfile 釘在當時的數字上。

import { addDays, todayKey } from './nutrition.js';
import { primaryOf } from './machines.js';
import { proteinWeight } from './targets.js';
import { saveProfile } from './snapshot.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const autoOn = (p) => !!(p && p.proteinAuto === true && isNum(p.proteinPerKg));

// 最近一次有體重的量測。同一天量了兩台就看主要機器。
export function latestWeighed(metrics, profile) {
  const main = primaryOf(profile);
  let best = null;
  for (const m of Array.isArray(metrics) ? metrics : []) {
    if (!isNum(m.weightKg) || m.weightKg <= 0) continue;
    if (!best || m.date > best.date || (m.date === best.date && m.source === main)) best = m;
  }
  return best;
}

// 該是幾克。沒開、沒體重就回 null。上限跟手動填的一樣：最多佔熱量 35%，加上碳水上限不超過 80%（留 20% 給脂肪）。
export function autoProtein(profile, metrics) {
  if (!autoOn(profile)) return null;
  const m = latestWeighed(metrics, profile);
  const w = m && proteinWeight(m.weightKg, profile.heightCm);
  if (!w) return null;
  const g = Math.round(profile.proteinPerKg * w);
  const kcal = profile.kcalTargetBase;
  if (!isNum(kcal) || kcal <= 0) return g;
  const pct = Math.min(35, isNum(profile.carbPctHi) ? 80 - profile.carbPctHi : 35);
  return Math.min(g, Math.floor(kcal * pct / 100 / 4));
}

// 體重有變就更新。有改才回存好的 profile，沒改回 null。讀不到或寫不進去會拋出來。
export async function syncProtein(store, now = new Date()) {
  const p = await store.strict.getProfile();
  if (!autoOn(p)) return null;
  const today = todayKey(p, now);
  const g = autoProtein(p, await store.strict.listMetrics(addDays(today, -400), today));
  if (g === null || g === p.proteinTargetG) return null;
  return saveProfile(store, { proteinTargetG: g }, now);
}
