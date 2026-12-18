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
  // 脂肪目標是「上限」不是目標（熱量額度裡分給脂肪的那一塊），45 g 約是 1300 kcal 的 31%。
  // 下限那兩個和 kcalFloor 同性質：量柱上畫一條「不要低於這裡」的線，不硬擋。
  // null＝不畫。預設 null 的理由同身高年齡——那是她自己決定的數字，不是程式算得出來的。
  fatTargetG: 45,
  fatFloorG: null,
  carbFloorG: null,
  // 碳水上限的封頂。有氧燒很多的那天，算出來的額度會先被它壓下來（見 nutrition.macroTargets）。
  carbCapG: 150,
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

// 食物庫的「同一樣東西」怎麼認：名稱＋品牌，去頭尾空白、不分大小寫。
// 這是唯一一份答案——AI 橋接那邊的撞名檢查與今天頁的「加入食物庫」都問它。
export function foodIdentityKey(x) {
  const norm = (v) => String(v == null ? '' : v).trim().toLowerCase();
  return JSON.stringify([norm(x && x.name), norm(x && x.brand)]);
}

// 「今天吃的跟上次一樣」：把某一筆 DayItem 複製成新的一筆。
//
// 看起來只是展開一個物件，但有兩個踩得到的地雷，所以寫成函式＋斷言：
//   ① id 一定要換。不換的話今天頁那條刪除是 `filter(x => x.id !== id)`，
//      刪一筆會把兩筆一起刪掉——而且是在兩個不同的日子裡。
//   ② addedAt 要換成現在。沿用舊的會讓「今天幾點吃的」整個錯掉。
// 其餘一個欄位都不動：DayItem 存的是絕對值快照（契約 §1），
// 「我吃了一樣的東西」要的就是一樣的數字，不可以拿食物庫現在的值重算。
// foodId 跟著留下來——它是之後「改份量」能等比換算的依據。
export function copyDayItem(item, now) {
  if (!item || typeof item !== 'object') throw new Error('沒有可以複製的項目');
  return {
    ...item,
    id: newId('item'),
    addedAt: nowIso(now),
  };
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
