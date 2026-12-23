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

// 舊版固定用的碳水區間（佔當日熱量上限的百分比），也是設定頁「較低碳」那一檔。
// 分母是「當日熱量上限」不是實際攝取，跟國健署「佔攝取熱量 50–60%」的算法不同。
export const CARB_PCT_LO = 35;
export const CARB_PCT_HI = 45;

// 新帳號一開始什麼都沒有：目標由問卷算出來，或由使用者自己填。
// null 就是「沒有設」，畫面只顯示吃了多少，不補數字、不畫線（見 tracks.js）。
// 這裡不可以放任何人的數字：repo 是公開的，而且別人會以為那是給他的建議。
export const DEFAULT_PROFILE = {
  // 使用者回答的資料
  goal: null,                 // cut｜keep｜gain
  sex: null,                  // male｜female，計算用
  birthYm: null,              // 'YYYY-MM'
  age: null,                  // 舊資料用；有 birthYm 就不看它
  heightCm: null,
  activity: null,             // low｜mid｜high，只算日常，不含運動
  resistance: null,
  conditions: null,
  pace: null,                 // slow｜std｜fast
  // 目標
  kcalTargetBase: null,
  kcalFloor: null,            // 量柱上那條「不要低於這裡」的線
  proteinTargetG: null,
  proteinPerKg: null,
  carbPctLo: null,
  carbPctHi: null,
  fatFloorG: null,            // 脂肪是推導值，能設的只有這條最低線
  sodiumMaxMg: null,
  fiberTargetG: null,
  waterTargetMl: null,
  tdeeFormula: null,
  goalWeightKg: null,
  goalBodyFatPct: null,
  goalDate: null,
  dayRolloverHour: 4,         // 換日時間不是個人數字：半夜吃的算前一天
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
// 標示上不一定有、食物可以不填的三項。沒填是 null，跟「真的是 0」不同，合計時要分開。
export const EXTRA_KEYS = ['sodium', 'fiber', 'sugar'];

export function copyDayItem(item, now) {
  if (!item || typeof item !== 'object') throw new Error('沒有可以複製的項目');
  return {
    ...item,
    id: newId('item'),
    addedAt: nowIso(now),
  };
}

// 每日快照存的那幾個目標。
export const TARGET_KEYS = [
  'kcalTargetBase', 'kcalFloor', 'proteinTargetG', 'carbPctLo', 'carbPctHi', 'fatFloorG',
  'sodiumMaxMg', 'fiberTargetG', 'waterTargetMl',
];

function normalizeTargets(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return Object.fromEntries(TARGET_KEYS.map((k) => [k, Number.isFinite(raw[k]) ? raw[k] : null]));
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
    period: false,              // 生理期（設計 4.15，設定裡開了才看得到）
    targets: null,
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
    period: raw.period === true,
    targets: normalizeTargets(raw.targets),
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

// 食物庫的排序：用得多的在前，一樣多的照名字。本機與雲端共用。
export function sortFoods(list) {
  return list.slice().sort((a, b) => {
    const d = (b.useCount || 0) - (a.useCount || 0);
    if (d !== 0) return d;
    return String(a.name).localeCompare(String(b.name), 'zh-Hant');
  });
}
