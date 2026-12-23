// Slim · 舊帳號的個人資料升級成新格式。純函式：只算出「要補哪幾欄」，不讀也不寫資料庫。
//
// 多人版之前，沒設過的目標由程式的預設值頂著。預設值改成空白之後，那幾項要先寫進帳號，
// 畫面上的數字才不會變。已經存在的值一個都不改。

import { CARB_PCT_LO, CARB_PCT_HI } from './schema.js';

export const isLegacyProfile = (p) => !!p && !p.onboardedAt && Number.isFinite(p.kcalTargetBase);

// 多人版之前就在用的帳號。這台裝置上沒有寫帳號的舊資料只給它，不會跑到朋友的帳號裡。
export const isOldAccount = (p) => isLegacyProfile(p) || !!(p && p.migratedAt);

// 回要寫進 profile 的欄位；不需要升級就回 null。
export function legacyPatch(profile, nowIso) {
  if (!isLegacyProfile(profile)) return null;
  const fill = {
    sex: 'female',              // 舊版固定用這個值，畫面與報告都照它算
    carbPctLo: CARB_PCT_LO,
    carbPctHi: CARB_PCT_HI,
    // 舊版沒設過這幾項的人，看到的是程式的預設值
    proteinTargetG: 99,
    waterTargetMl: 2000,
    tdeeFormula: 1750,
    activityFactor: 1.375,
    goalWeeks: 18,
    goal: 'cut',                // 舊版的提示詞與文案一律是減脂
    targetSource: 'manual',     // 手動設定：不會收到熱量調整建議，也不會被建議值換掉
    onboardedAt: nowIso,
    migratedAt: nowIso,
  };
  const patch = {};
  for (const key of Object.keys(fill)) {
    if (profile[key] === null || profile[key] === undefined) patch[key] = fill[key];
  }
  return patch;
}
