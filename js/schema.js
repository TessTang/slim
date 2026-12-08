// Slim · 資料形狀與常數。契約 .claude/architecture.md §1。

export const MEALS = [
  { key: 'breakfast', label: '早餐' },
  { key: 'lunch', label: '午餐' },
  { key: 'dinner', label: '晚餐' },
  { key: 'snack', label: '點心' },
  { key: 'other', label: '其他' },
];

export const MEAL_KEYS = MEALS.map((m) => m.key);

export const SOURCES = {
  gym: '健身房 TANITA MC-780MA',
  home: '家裡簡易型',
};

export const FOOD_SOURCES = [
  { key: 'label', label: '營養標示' },
  { key: 'ai', label: 'AI 估算' },
  { key: 'manual', label: '手動輸入' },
];

// 2026-12-08：身高、年齡、目標體重、目標體脂原本寫的是 Tess 本人的數字。
// repo 公開，個人身體資料不留在原始碼裡，所以這四個預設成 null，
// 登入之後在「資料與設定 → 目標設定」自己填。其餘是純粹的 app 預設值。
export const DEFAULT_PROFILE = {
  heightCm: null,
  age: null,
  sex: 'female',
  proteinTargetG: 99,
  kcalTargetBase: 1300,
  // 最低攝取：量柱上那條「不要低於這裡」的線。null＝不畫。
  // 它是她自己決定的數字（通常取 InBody 的 BMR），不是程式算出來的，所以放 profile。
  kcalFloor: null,
  tdeeFormula: 1750,
  activityFactor: 1.375,
  waterTargetMl: 2000,
  goalBodyFatPct: null,
  goalWeightKg: null,
  goalWeeks: 18,
  dayRolloverHour: 4,
};

export function nowIso(now) {
  return (now instanceof Date ? now : new Date()).toISOString();
}

let idCounter = 0;
export function newId(prefix = 'id') {
  idCounter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}${rand}`;
}

export function emptyDay(date) {
  const meals = {};
  for (const key of MEAL_KEYS) meals[key] = [];
  return {
    date,
    meals,
    waterMl: 0,
    cardioKcal: null,
    didResistance: false,
    note: '',
    updatedAt: nowIso(),
  };
}

export function normalizeDay(raw, date) {
  const base = emptyDay(date);
  if (!raw || typeof raw !== 'object') return base;
  const meals = {};
  for (const key of MEAL_KEYS) {
    meals[key] = Array.isArray(raw.meals && raw.meals[key]) ? raw.meals[key] : [];
  }
  return {
    date: raw.date || date,
    meals,
    waterMl: Number.isFinite(raw.waterMl) ? raw.waterMl : 0,
    cardioKcal: Number.isFinite(raw.cardioKcal) ? raw.cardioKcal : null,
    didResistance: raw.didResistance === true,
    note: typeof raw.note === 'string' ? raw.note : '',
    updatedAt: raw.updatedAt || base.updatedAt,
  };
}

export const METRIC_NUMBER_FIELDS = [
  'weightKg', 'bodyFatPct', 'muscleKg', 'smmKg', 'ffmKg', 'bmrKcal', 'visceral', 'ecwRatio',
  'metabolicAge',
  'waistCm', 'armCm', 'hipCm', 'thighCm', 'calfCm',
];

export function emptyMetric(date, source) {
  const m = { date, source, note: '', updatedAt: nowIso() };
  for (const f of METRIC_NUMBER_FIELDS) m[f] = null;
  return m;
}

export function metricDocId(metric) {
  return `${metric.date}__${metric.source}`;
}

export function mealLabel(key) {
  const hit = MEALS.find((m) => m.key === key);
  return hit ? hit.label : key;
}
