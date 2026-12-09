// 食物清單的排序與分層。純函式，不碰 DOM、不碰 store。
//
// 2026-12-09 Tess：偶爾才吃一次的東西會把清單撐長，常吃的那幾樣反而要捲很久。
// 但「哪些算偶爾吃」不該由人去標記——手動封存是個會被忘記的維護動作，
// 所以改成依使用紀錄自動分，她什麼都不用做。

export const OFTEN_MIN_USE = 2;
export const OFTEN_WITHIN_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

// 搜尋排序：用過越多次越前面，同次數照名稱。空字串＝不過濾，只排序。
export function rankFoods(list, query) {
  const needle = String(query || '').trim().toLowerCase();
  return (Array.isArray(list) ? list : [])
    .filter((f) => {
      if (!needle) return true;
      return (f.name || '').toLowerCase().includes(needle)
        || (f.brand || '').toLowerCase().includes(needle);
    })
    // 不必 slice：filter 已經回了新陣列，所以 sort 不會動到呼叫者手上那一份。
    .sort((a, b) => (b.useCount || 0) - (a.useCount || 0)
      || (a.name || '').localeCompare(b.name || '', 'zh-Hant'));
}

// 最後一次「吃到它」是什麼時候。
// 舊資料沒有 lastUsedAt，退回 updatedAt——但只有用過的才算：
// 沒用過的 updatedAt 是建檔或編輯的時間，拿它當「最近吃過」會讓新建的食物永遠算常吃。
export function lastUsedOf(food) {
  if (!food) return null;
  if (food.lastUsedAt) return food.lastUsedAt;
  return (Number(food.useCount) || 0) > 0 ? (food.updatedAt || null) : null;
}

// 常吃＝用過 minUse 次以上，或 days 天內吃過。其餘都是很少吃。
export function splitFoodsByUse(list, opts) {
  const o = opts || {};
  const now = o.now instanceof Date ? o.now : new Date(o.now || Date.now());
  const days = Number.isFinite(o.days) ? o.days : OFTEN_WITHIN_DAYS;
  const minUse = Number.isFinite(o.minUse) ? o.minUse : OFTEN_MIN_USE;
  const cutoff = now.getTime() - days * DAY_MS;

  const often = [];
  const rare = [];
  for (const f of Array.isArray(list) ? list : []) {
    const enough = (Number(f.useCount) || 0) >= minUse;
    const t = Date.parse(lastUsedOf(f) || '');
    const recent = Number.isFinite(t) && t >= cutoff;
    (enough || recent ? often : rare).push(f);
  }
  return { often: rankFoods(often, ''), rare: rankFoods(rare, '') };
}

// 這次就好：不進食物庫，只進這一餐。id 帶前綴，submit 時據此把 foodId 寫成 null。
export const ONCE_PREFIX = 'once-';

export function isOneOff(food) {
  return !!(food && (food.oneOff === true || String(food.id || '').startsWith(ONCE_PREFIX)));
}
