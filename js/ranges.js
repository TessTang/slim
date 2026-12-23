// Slim · 身體數字的「理想範圍」從哪裡來。純函式。
//
// 順序：這一筆量測自己帶的（報告上印的）→ 個人資料裡存的 profile.ranges → 有公開依據的公式。
// 三個都沒有就是「沒有範圍」，畫面顯示「—」、不判定好壞。肌肉量、骨骼肌、體脂肪量、
// 內臟脂肪、細胞外液查不到通用的權威範圍，所以只看前兩個來源，程式裡不寫數字。
// ranges 的格式：{ 欄位: [下限, 上限] }，其中一端可以是 null。

import { weightRange, ageOf } from './targets.js';
import { bodyFatRow, HPA } from './refs.js';

// dir：band＝兩端都不好、ceiling＝主要看有沒有超過、floor＝主要看有沒有太少。
const META = {
  weightKg: { dir: 'band', unit: 'kg' },
  bmi: { dir: 'band', unit: '' },
  bodyFatPct: { dir: 'ceiling', unit: '%', pct: true },
  fatMassKg: { dir: 'ceiling', unit: 'kg' },
  muscleKg: { dir: 'floor', unit: 'kg' },
  smmKg: { dir: 'floor', unit: 'kg' },
  visceral: { dir: 'ceiling', unit: '' },
  ecwRatio: { dir: 'ceiling', unit: '%', pct: true },
};
export const RANGE_KEYS = Object.keys(META).filter((k) => k !== 'bmi');

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
function pair(ranges, key) {
  const r = ranges && ranges[key];
  if (!Array.isArray(r)) return null;
  const min = num(r[0]);
  const max = num(r[1]);
  return min === null && max === null ? null : { min, max };
}

export function personAge(profile, today) {
  const age = ageOf(profile, today);
  if (age !== null) return age;
  return num(profile && profile.age);   // 還沒補填出生年月的舊資料
}

export function rangeOf(key, profile, metric, today) {
  const p = profile || {};
  const meta = META[key];
  if (!meta) return null;
  const mine = pair(metric && metric.ranges, key);
  if (mine) return { ...meta, ...mine, from: 'report' };
  const saved = pair(p.ranges, key);
  if (saved) return { ...meta, ...saved, from: 'profile' };
  if (key === 'bmi') return { ...meta, min: HPA.bmiLo, max: HPA.bmiHi, from: 'hpa' };
  if (key === 'weightKg') {
    const w = weightRange(p.heightCm);
    return w ? { ...meta, min: w.lo, max: w.hi, from: 'hpa' } : null;
  }
  if (key === 'bodyFatPct') {
    const row = bodyFatRow(p.sex, personAge(p, today));
    // 原表是整數，量到的小數先四捨五入再比。
    return row ? { ...meta, min: row.cuts[0], max: row.cuts[2] - 1, whole: true, from: 'tanita' } : null;
  }
  return null;
}
