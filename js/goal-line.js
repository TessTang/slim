// Slim · 離目標體重、目標體脂率還差多少（設計 4.8）。純函式，身體頁與趨勢圖共用。
//
// 體脂率只跟主要機器比：不同機器量出來的體脂差好幾個百分點，混著比會以為自己到了或退步了。

import { primaryOf } from './machines.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10;

const ITEMS = [
  { key: 'weightKg', goalKey: 'goalWeightKg', label: '體重', unit: 'kg' },
  { key: 'bodyFatPct', goalKey: 'goalBodyFatPct', label: '體脂率', unit: '%' },
];

// 回每一項：{ key, label, unit, goal, now, date, source, left, reached, pct, text }。
// 沒設目標的不列；設了但還沒有可以比的紀錄時 now 是 null。
export function goalGaps(profile, metrics) {
  const p = profile || {};
  // 有飲食障礙病史的人不顯示「還差多少」（設計 4.7）。
  if (Array.isArray(p.conditions) && p.conditions.includes('eatingDisorder')) return [];
  const main = primaryOf(p);
  const list = (Array.isArray(metrics) ? metrics : []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return ITEMS.filter((it) => isNum(p[it.goalKey]) && p[it.goalKey] > 0).map((it) => {
    const goal = p[it.goalKey];
    const out = { ...it, goal, now: null, date: null, source: main, left: null, reached: false, pct: null };
    const all = list.filter((m) => isNum(m[it.key]) && m[it.key] > 0);
    let mine = all.filter((m) => m.source === main);
    // 體重每一台都差不多，主要機器沒有就用最近量的那一台。
    if (!mine.length && it.key === 'weightKg' && all.length) {
      out.source = all[all.length - 1].source;
      mine = all.filter((m) => m.source === out.source);
    }
    if (!mine.length) return { ...out, text: it.key === 'bodyFatPct' ? '主要機器還沒有體脂紀錄' : '還沒有體重紀錄' };
    const last = mine[mine.length - 1];
    // 進度從採用目標那天起算；那之後還沒量過就從最早的一筆算。
    const first = mine.find((m) => p.targetsAt && m.date >= p.targetsAt && m.date < last.date) || mine[0];
    const [now, start] = [last[it.key], first[it.key]];
    const span = start - goal;
    out.now = now;
    out.date = last.date;
    out.left = r1(Math.abs(now - goal));
    out.reached = out.left === 0 || (span > 0 ? now <= goal : span < 0 ? now >= goal : false);
    out.pct = out.reached ? 100 : span ? Math.max(0, Math.min(100, Math.round((start - now) / span * 100))) : 0;
    out.text = out.reached ? '已達到' : `還差 ${out.left} ${it.key === 'bodyFatPct' ? '個百分點' : 'kg'}`;
    return out;
  });
}
