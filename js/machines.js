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

export const MAX_MACHINES = 6;

// 移除的機器留在清單裡、標 removed：舊紀錄還要叫得出名字。
const saved = (profile) => (profile && Array.isArray(profile.machines) ? profile.machines.filter((m) => m && m.id) : []);

export function machinesOf(profile) {
  const list = saved(profile).filter((m) => !m.removed);
  return list.length ? list : LEGACY_MACHINES;
}

// 畫面上要列出來的機器：清單上的，加上清單裡沒有但有舊紀錄的。
export function sourcesOf(profile, metrics) {
  const ids = machinesOf(profile).map((m) => m.id);
  const old = (Array.isArray(metrics) ? metrics : []).map((m) => m.source).filter((id) => id && !ids.includes(id));
  return ids.concat([...new Set(old)].sort());
}
export const typeOf = (profile, id) => ((saved(profile).find((m) => m.id === id) || LEGACY_MACHINES.find((m) => m.id === id) || {}).type === 'home' ? 'home' : 'pro');

// 算體重走勢用哪一台：趨勢機器優先，它不到 need 筆就換主要機器，再換其他台。不混用。
export function pickSeries(profile, metrics, need = 2) {
  const all = (Array.isArray(metrics) ? metrics : []).filter((m) => typeof m.weightKg === 'number' && Number.isFinite(m.weightKg));
  const ids = [...new Set([trendOf(profile), primaryOf(profile), ...sourcesOf(profile, all)])];
  const id = ids.find((x) => all.filter((m) => m.source === x).length >= need);
  return all.filter((m) => m.source === id).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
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
  const hit = saved(profile).find((m) => m.id === id) || LEGACY_MACHINES.find((m) => m.id === id);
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
