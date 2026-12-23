// Slim · 每日目標快照：每一天記住自己當時的目標（設計「每日目標快照」）。
//
// 沒有快照的話，今天把熱量上限改掉，過去每一天的達標結果都會跟著變。
// 當天第一次寫入時存下目標；改目標只更新當天，過去的日子不動。

import { TARGET_KEYS } from './schema.js';
import { todayKey } from './nutrition.js';

// 一個目標都沒有就回 null：那可能是還沒讀到設定，寫進去會把空白當成那天的目標。
export function snapOf(profile) {
  const out = {};
  for (const k of TARGET_KEYS) out[k] = profile && Number.isFinite(profile[k]) ? profile[k] : null;
  return TARGET_KEYS.some((k) => out[k] !== null) ? out : null;
}

// 看某一天要用的 profile：那天有快照就用當時的目標，沒有就用現在的。
export const profileOn = (profile, day) => (day && day.targets ? { ...profile, ...day.targets } : profile);

export function stampTargets(day, profile) {
  if (day.targets) return day;
  const targets = snapOf(profile);
  return targets ? { ...day, targets } : day;
}

// 先把還沒有快照的日子釘在現在的目標上，之後目標怎麼改都不會動到它們。
export async function freezeDays(store, profile) {
  const targets = snapOf(profile);
  if (!targets) return 0;
  const days = (await store.strict.listDays('0000-01-01', '9999-12-31')).filter((d) => !d.targets);
  await Promise.all(days.map((d) => store.strict.setDay(d.date, { ...d, targets })));
  return days.length;
}

// 目標換了，今天的快照跟著換。
export async function restampToday(store, profile, now = new Date()) {
  const today = todayKey(profile, now);
  const day = await store.strict.getDay(today);
  if (day.targets) await store.strict.setDay(today, { ...day, targets: snapOf(profile) });
}

// 改目標的唯一入口。順序不能反：先釘住過去，再存新目標，最後更新當天。
// 中途失敗會拋出來，已經釘住的那幾天是對的，再存一次就好。
export async function saveProfile(store, patch, now = new Date()) {
  const before = await store.strict.getProfile();
  const next = { ...before, ...patch };
  const changed = JSON.stringify(snapOf(before)) !== JSON.stringify(snapOf(next));
  if (changed) await freezeDays(store, before);
  const saved = await store.strict.setProfile(patch);
  if (changed) await restampToday(store, next, now);
  return saved;
}
