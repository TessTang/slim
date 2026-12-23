// Slim · 生理期：一次記一段（開始日到結束日），不用每天勾。純函式。
//
// 存在 profile.periods：[{ start, end }]，end 是 null 表示還沒結束。
// 還沒結束的那一次算到今天為止，最多 OPEN_MAX 天：忘了按結束，圖上也不會一直標下去。
// 改版之前是每天在 day.period 打勾。profile.periods 還不是陣列的帳號就照舊看那些勾（today.js 會轉一次）。

import { addDays, diffDays } from './nutrition.js';

export const OPEN_MAX = 10;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const migrated = (profile) => Array.isArray(profile && profile.periods);

// 整理過的清單：格式不對的丟掉，照開始日排。
export function periodsOf(profile) {
  if (!migrated(profile)) return [];
  return profile.periods
    .filter((x) => x && ISO.test(x.start) && (x.end == null || (ISO.test(x.end) && x.end >= x.start)))
    .map((x) => ({ start: x.start, end: x.end == null ? null : x.end }))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

// 這一次實際算到哪一天。
export const lastDayOf = (x, today) => (x.end !== null ? x.end : [today, addDays(x.start, OPEN_MAX - 1)].sort()[0]);
// 還沒結束，而且已經超過上限：要請她補結束日。
export const isStale = (x, today) => x.end === null && diffDays(x.start, today) >= OPEN_MAX;
export const lengthOf = (x, today) => diffDays(x.start, lastDayOf(x, today)) + 1;

// 連續打勾的日子併成一段。
export function runsOf(dates) {
  const out = [];
  for (const d of [...new Set(dates)].filter((x) => ISO.test(x)).sort()) {
    const last = out[out.length - 1];
    if (last && addDays(last.end, 1) === d) last.end = d; else out.push({ start: d, end: d });
  }
  return out;
}
export const flaggedRuns = (days) => runsOf((days || []).filter((d) => d && d.period).map((d) => d.date));

// 哪些日子是生理期。回 Set。
export function periodDates(profile, days, today) {
  const out = new Set();
  if (!migrated(profile)) {
    for (const d of days || []) if (d && d.period) out.add(d.date);
    return out;
  }
  for (const x of periodsOf(profile)) {
    const to = lastDayOf(x, today);
    for (let d = x.start; d <= to; d = addDays(d, 1)) out.add(d);
  }
  return out;
}

// 某一段日期範圍裡的生理期，給報告用：['2026-12-18', '2026-12-21～2026-12-25']。
export function periodSpans(profile, days, today, from, to) {
  const dates = [...periodDates(profile, days, today)].filter((d) => d >= from && d <= to);
  return runsOf(dates).map((r) => (r.start === r.end ? r.start : `${r.start}～${r.end}`));
}

// 某一天落在哪一次裡。沒有就回 null。
export const periodOn = (list, date, today) => list.find((x) => date >= x.start && date <= lastDayOf(x, today)) || null;
export const openOne = (list) => list.find((x) => x.end === null) || null;
// 這一天之前最近結束的那一次。
export const previousOf = (list, date, today) => list.filter((x) => lastDayOf(x, today) < date).pop() || null;

const overlap = (a, b, today) => a.start <= lastDayOf(b, today) && b.start <= lastDayOf(a, today);

// 新增或修改一次。index 是 null 就是新增。回 { error } 或 { periods }。
export function putPeriod(list, index, next, today) {
  const one = { start: next.start, end: next.end || null };
  if (!ISO.test(one.start || '')) return { error: '請填開始日。' };
  if (one.start > today) return { error: '開始日不能是未來的日子。' };
  if (one.end !== null) {
    if (!ISO.test(one.end)) return { error: '結束日的格式不對。' };
    if (one.end < one.start) return { error: '結束日不能早於開始日。' };
    if (one.end > today) return { error: '結束日不能是未來的日子。' };
  }
  const rest = list.filter((_, i) => i !== index);
  if (one.end === null && openOne(rest)) return { error: '已經有一次還沒結束，請先填那一次的結束日。' };
  if (one.end === null && rest.some((x) => x.start > one.start)) return { error: '這一次後面還有別的紀錄，請填結束日。' };
  if (rest.some((x) => overlap(one, x, today))) return { error: '這幾天跟另一次紀錄重疊了。' };
  return { periods: rest.concat(one).sort((a, b) => (a.start < b.start ? -1 : 1)) };
}

// 把備份裡用舊方式勾的日子併進現在的清單。跟現有紀錄重疊的那幾段不加。
export function mergeRuns(list, runs, today) {
  const out = list.slice();
  for (const r of runs) if (!out.some((x) => overlap(r, x, today))) out.push(r);
  return out.sort((a, b) => (a.start < b.start ? -1 : 1));
}

const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
// 不同年就把年份寫出來，不然分不出是哪一年的 12 月。
export const dayWord = (iso, today) => (iso.slice(0, 4) === today.slice(0, 4) ? md(iso) : `${iso.slice(0, 4)}/${md(iso)}`);
export function spanWord(x, today) {
  const to = lastDayOf(x, today);
  if (x.end === null) return `${dayWord(x.start, today)} 開始，還沒結束`;
  return x.start === to ? dayWord(x.start, today) : `${dayWord(x.start, today)} 到 ${dayWord(to, today)}`;
}
