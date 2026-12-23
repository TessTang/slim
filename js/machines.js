// Slim · 量測機器清單，以及「計算用的身體數字」從哪一台拿。純函式，不碰 DOM 與 store。
//
// 每人自己建清單，存在 profile.machines：[{ id, name, brand, type }]。type 只有兩種：
// pro＝專業機台（InBody、TANITA 專業機）、home＝家用體重計。沒建過清單的舊帳號用原本那兩台。
// 主要機器看目標有沒有達成，趨勢機器算實際消耗。只有一台就兩者都用它。

import { SOURCES } from './schema.js';

export const LEGACY_MACHINES = [
  { id: 'gym', name: SOURCES.gym, brand: '', type: 'pro' },
  { id: 'home', name: SOURCES.home, brand: '', type: 'home' },
];

export function machinesOf(profile) {
  const list = profile && Array.isArray(profile.machines) ? profile.machines.filter((m) => m && m.id) : [];
  return list.length ? list : LEGACY_MACHINES;
}

const has = (list, id) => list.some((m) => m.id === id);

export function primaryOf(profile) {
  const list = machinesOf(profile);
  if (has(list, profile && profile.primaryMachine)) return profile.primaryMachine;
  return (list.find((m) => m.type === 'pro') || list[0]).id;
}

export function trendOf(profile) {
  const list = machinesOf(profile);
  if (has(list, profile && profile.trendMachine)) return profile.trendMachine;
  return (list.find((m) => m.type === 'home') || list[0]).id;
}

// 清單裡已經沒有的機器，舊紀錄還是要看得到名字，不可以顯示內部代號。
export function machineName(profile, id) {
  const hit = machinesOf(profile).find((m) => m.id === id) || LEGACY_MACHINES.find((m) => m.id === id);
  return hit ? hit.name : '已移除的機器';
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// 計算目標用的身體數字：主要機器最新一筆。那一台沒有體重就用最近的任何一台。
// 家用體重計估的除脂體重與基礎代謝不拿來換公式，只收專業機台印的。
export function bodyFrom(metrics, profile) {
  const list = (Array.isArray(metrics) ? metrics : []).slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const main = primaryOf(profile);
  const pro = machinesOf(profile).some((m) => m.id === main && m.type === 'pro');
  const mine = list.filter((m) => m.source === main);
  const pick = (from, key) => from.find((m) => isNum(m[key]) && m[key] > 0) || null;
  const w = pick(mine, 'weightKg') || pick(list, 'weightKg');
  // 主要機器沒量過的話，體脂率跟著「有體重的那一台」走，不同機器的數字不混用。
  const same = pick(mine, 'weightKg') || !w ? mine : list.filter((m) => m.source === w.source);
  const val = (from, key) => { const m = pick(from, key); return m ? m[key] : null; };
  return {
    weightKg: w ? w.weightKg : null,
    weightDate: w ? w.date : null,
    source: w ? w.source : null,
    bodyFatPct: val(same, 'bodyFatPct'),
    ffmKg: pro ? val(mine, 'ffmKg') : null,
    bmrKcal: pro ? val(mine, 'bmrKcal') : null,
  };
}
