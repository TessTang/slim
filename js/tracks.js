// Slim · 每一項營養素「目標是什麼、現在算不算超過、要不要顯示」只在這裡判斷一次。
//
// 今日頁、打食物的「加進去之後」、趨勢圖、今日紀錄圖都要回答同一組問題。各寫一份的話，
// 其中一份忘了處理「目標沒有設」時就會出現「/ 0 g」這種假目標。純函式，不碰 DOM。

import {
  kcalCeiling, macroTargets, bandSide, missingCount, dayItems,
} from './nutrition.js';
import { EXTRA_KEYS } from './schema.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const nf = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d });
export const n0 = (v) => (isNum(v) ? nf(0).format(v) : '—');
export const n1 = (v) => (isNum(v) ? nf(1).format(v) : '—');

export const TRACKS = {
  kcal: { label: '熱量', unit: 'kcal', dec: 0 },
  protein: { label: '蛋白', unit: 'g', dec: 1 },
  carb: { label: '碳水', unit: 'g', dec: 1 },
  fat: { label: '脂肪', unit: 'g', dec: 1 },
  sodium: { label: '鈉', unit: 'mg', dec: 0 },
  fiber: { label: '纖維', unit: 'g', dec: 1 },
  sugar: { label: '糖', unit: 'g', dec: 1 },
};
export const TRACK_KEYS = Object.keys(TRACKS);

// ---- 顯示設定（設計 4.13）----
//
// 每一項各自選要不要「數字」（num）、要不要「量柱」（bar），兩個都不選就是隱藏。
// 預設等於 2026-12 之前的畫面。存在 profile.display，只存改過的那幾項。
export const DISPLAY_DEFAULT = {
  kcal: { num: true, bar: true },
  protein: { num: true, bar: true },
  carb: { num: true, bar: true },
  fat: { num: true, bar: false },
  sodium: { num: false, bar: false },
  fiber: { num: false, bar: false },
  sugar: { num: false, bar: false },
  water: { num: false, bar: true },
};
export const TABLE_MAX = 3;

export function displayOf(profile) {
  const saved = (profile && profile.display) || {};
  const pick = {};
  for (const key of Object.keys(DISPLAY_DEFAULT)) {
    const s = saved[key];
    pick[key] = {
      num: s && typeof s.num === 'boolean' ? s.num : DISPLAY_DEFAULT[key].num,
      bar: s && typeof s.bar === 'boolean' ? s.bar : DISPLAY_DEFAULT[key].bar,
    };
  }
  pick.sugar.bar = false;   // 糖沒有目標可以畫（標示印的是總糖，建議限制的是添加糖）
  pick.water.num = false;
  const on = (key) => pick[key].num || pick[key].bar;
  const changed = (key) => pick[key].num !== DISPLAY_DEFAULT[key].num || pick[key].bar !== DISPLAY_DEFAULT[key].bar;
  const bar = TRACK_KEYS.filter((k) => pick[k].bar);
  const wanted = (Array.isArray(saved.cols) ? saved.cols : []).filter((k) => bar.includes(k)).slice(0, TABLE_MAX);
  return {
    pick,
    num: TRACK_KEYS.filter((k) => pick[k].num),
    bar,
    visible: TRACK_KEYS.filter(on),
    // 食物表格：有量柱的才有一欄，最多三欄。超過三項由使用者挑，還沒挑就用前三項。
    cols: bar.length <= TABLE_MAX ? bar : (wanted.length ? bar.filter((k) => wanted.includes(k)) : bar.slice(0, TABLE_MAX)),
    // 趨勢圖與今日紀錄圖本來只有前三項。其他項目要使用者改過設定才加上去，不自己冒出來。
    charts: TRACK_KEYS.filter((k) => on(k) && (['kcal', 'protein', 'carb'].includes(k) || changed(k))),
    water: pick.water.bar,
  };
}

// ---- 目標與狀態 ----

const has = (p, id) => Array.isArray(p && p.conditions) && p.conditions.includes(id);

// 沒有目標時要講的那句。有健康狀況的人是「刻意不給」，不是忘了設。
export const noGoalText = (p) => (Array.isArray(p && p.conditions) && p.conditions.length ? '請依醫囑' : '沒有設目標');

// kind：ceiling＝不要超過、floor＝要吃滿、band＝區間、plain＝沒有目標，只看吃了多少。
export function trackOf(key, profile, day, value, missing = 0) {
  const p = profile || {};
  const base = { key, ...TRACKS[key], value: isNum(value) ? value : null, kind: 'plain', target: null, lo: null, hi: null, missing };
  // 有飲食障礙病史的人不顯示「還可以吃多少」（設計 4.7），所以這幾項只看吃了多少。
  const quiet = has(p, 'eatingDisorder');
  base.why = quiet ? '' : noGoalText(p);
  if (key === 'kcal') {
    const c = kcalCeiling(p, day);
    if (c.ceiling === null || quiet) return { ...base, ceil: c };
    return { ...base, kind: 'ceiling', target: c.ceiling, ceil: c, floorMin: isNum(p.kcalFloor) ? p.kcalFloor : null };
  }
  if (key === 'protein') {
    return isNum(p.proteinTargetG) && p.proteinTargetG > 0 ? { ...base, kind: 'floor', target: p.proteinTargetG } : base;
  }
  if (key === 'carb' || key === 'fat') {
    const m = macroTargets(p, day)[key];
    return m.lo === null || quiet ? base : { ...base, kind: 'band', lo: m.lo, hi: m.hi };
  }
  if (key === 'sodium') {
    return isNum(p.sodiumMaxMg) && p.sodiumMaxMg > 0 ? { ...base, kind: 'ceiling', target: p.sodiumMaxMg } : base;
  }
  if (key === 'fiber') {
    return isNum(p.fiberTargetG) && p.fiberTargetG > 0 ? { ...base, kind: 'floor', target: p.fiberTargetG } : base;
  }
  return { ...base, why: '' };
}

export function sideOf(t) {
  const v = t.value || 0;
  if (t.kind === 'ceiling') return v > t.target ? 'over' : 'in';
  if (t.kind === 'floor') return v < t.target ? 'under' : 'in';
  if (t.kind === 'band') return bandSide(v, t.lo, t.hi);
  return null;
}
// 離熱量下限還差多少。沒設下限、還沒吃東西、已經夠了都是 0。
export const lowBy = (t) => (t.key === 'kcal' && t.floorMin && t.value > 0 ? Math.max(0, Math.round(t.floorMin - t.value)) : 0);
export const isOver = (t) => sideOf(t) === 'over';

// 「/ 1,300」「/ 99 g」「/ 114~146 g」。沒有目標就是空的，不寫 0。
export function limitText(t) {
  const u = t.key === 'kcal' ? '' : ` ${t.unit}`;
  if (t.kind === 'band') return `/ ${n0(t.lo)}~${n0(t.hi)}${u}`;
  if (t.kind === 'plain') return t.unit;
  return `/ ${n0(t.target)}${u}`;
}

// 一次算好全部七項。totals 是 dayTotals(day) 的結果；extra 是「再加進去的那幾樣」（打食物頁用）。
export function tracksOf(profile, day, totals, extra) {
  const items = dayItems(day).concat(extra ? extra.items : []);
  const out = {};
  for (const key of TRACK_KEYS) {
    const a = totals[key];
    const b = extra ? extra.totals[key] : null;
    const v = isNum(a) || isNum(b) ? (a || 0) + (b || 0) : null;
    out[key] = trackOf(key, profile, day, v, EXTRA_KEYS.includes(key) ? missingCount(items, key) : 0);
  }
  return out;
}

const missText = (t) => (t.missing ? `有 ${t.missing} 樣沒有${t.label}資料，實際會更高` : '');

// 讀數底下那一句。
export function noteText(t) {
  return [noteOf(t), missText(t)].filter(Boolean).join('。');
}

function noteOf(t) {
  const v = t.value || 0;
  const u = t.unit;
  if (t.kind === 'plain') return t.why;
  if (t.kind === 'floor') {
    const gap = Math.round((t.target - v) * 100) / 100;
    return gap > 0 ? `還差 ${n1(gap)} ${u} 才填滿` : '已填滿';
  }
  if (t.kind === 'band') {
    const side = sideOf(t);
    if (side === 'over') return `已超出 ${n1(v - t.hi)} ${u}`;
    if (side === 'under') return `還差 ${n1(t.lo - v)} ${u} 到下界`;
    return `區間內，還可吃 ${n1(t.hi - v)} ${u}`;
  }
  const left = Math.round(t.target - v);
  let out = left >= 0 ? `還可以吃 ${n0(left)} ${u}` : `已超出上限 ${n0(-left)} ${u}`;
  // 有氧換來的空間要分開講：要看的是「就算那段不吃，還剩多少」。
  if (t.ceil && t.ceil.cardio > 0) {
    out += t.ceil.base - v >= 0
      ? `（不吃有氧那段還有 ${n0(t.ceil.base - v)}）` : `（已吃掉有氧那段 ${n0(v - t.ceil.base)}）`;
  }
  return out;
}

// 交給 ui.js gauge() 的參數。
export function gaugeOpts(t, height, compact) {
  const o = {
    kind: t.kind, value: t.value || 0, unit: t.unit, height, compact: !!compact,
    label: t.key === 'kcal' ? 'kcal' : `${t.label} ${t.unit}`,
  };
  if (t.kind === 'band') return { ...o, bandLo: t.lo, bandHi: t.hi };
  if (t.kind === 'plain') return o;
  return {
    ...o, target: t.target,
    ...(t.ceil ? { floorMin: t.floorMin } : null),
    ...(t.ceil && !compact ? { baseLine: t.ceil.base } : null),
  };
}
