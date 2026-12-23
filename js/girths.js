// Slim · 圍度部位清單（設計 4.11）。純函式。
//
// 原本五個部位是量測上的欄位（waistCm…），不改名。新的部位存在同一筆量測的 girths：
// { 部位代號: 公分 }，左右各一個代號。自訂部位的名稱在 profile.customGirths：[{ id, name }]。

import { isOldAccount } from './migrate.js';

const P = (key, label, tip) => ({ key, label, tip });
export const PARTS = [
  P('waistCm', '腰圍', '站直，肋骨最下緣和骨盆最上緣的中間，吐氣完量'),
  P('hipCm', '臀圍', '雙腳併攏，臀部最突出的那一圈'),
  P('armCm', '臂圍', '手臂自然垂下，肩膀到手肘的中間'),
  P('thighCm', '大腿圍', '站直，大腿根部到膝蓋的中間'),
  P('calfCm', '小腿圍', '站直，小腿最粗的那一圈'),
  P('neck', '頸圍', '喉結下方，皮尺保持水平'),
  P('shoulder', '肩圍', '手臂自然垂下，兩側肩膀最寬處繞一圈'),
  P('chest', '胸圍', '手臂自然垂下，胸部最突出處，吐氣完量'),
  P('belly', '腹圍', '站直，肚臍高度，吐氣完量'),
  P('armL', '左臂圍', '手臂自然垂下，肩膀到手肘的中間'),
  P('armR', '右臂圍', '手臂自然垂下，肩膀到手肘的中間'),
  P('thighL', '左大腿圍', '站直，大腿根部到膝蓋的中間'),
  P('thighR', '右大腿圍', '站直，大腿根部到膝蓋的中間'),
  P('calfL', '左小腿圍', '站直，小腿最粗的那一圈'),
  P('calfR', '右小腿圍', '站直，小腿最粗的那一圈'),
];
const FIXED = PARTS.slice(0, 5).map((x) => x.key);
export const MAX_CUSTOM = 5;
const CUSTOM_TIP = '每次都量同一個位置，皮尺保持水平';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const girthOf = (metric, key) => {
  const v = !metric ? null : FIXED.includes(key) ? metric[key] : metric.girths && metric.girths[key];
  return isNum(v) ? v : null;
};

// 移除的自訂部位標 removed 留在清單裡，舊紀錄還叫得出名字。
const customs = (p) => (p && Array.isArray(p.customGirths) ? p.customGirths.filter((x) => x && x.id && x.name) : []);
export const customOf = (p) => customs(p).filter((x) => !x.removed);
export const allParts = (p) => PARTS.concat(customOf(p).map((x) => ({ key: x.id, label: x.name, tip: CUSTOM_TIP, custom: true })));

// 勾選要看的部位。沒選過的話：舊帳號維持原本五個，新帳號只有腰圍與臀圍。
export function chosenOf(profile) {
  const p = profile || {};
  const all = allParts(p);
  const want = Array.isArray(p.girthShow) ? p.girthShow : isOldAccount(p) ? FIXED : ['waistCm', 'hipCm'];
  return all.filter((x) => want.includes(x.key));
}

// 量測裡出現過的部位（含沒勾選的、已移除的），給匯出與報告用。
export function usedParts(profile, metrics) {
  const seen = new Set();
  for (const m of metrics || []) for (const k of Object.keys((m && m.girths) || {})) if (girthOf(m, k) !== null) seen.add(k);
  const names = PARTS.concat(customs(profile).map((x) => ({ key: x.id, label: x.name })));
  return [...seen].map((key) => names.find((x) => x.key === key) || { key, label: '已移除的部位' });
}

// 表單上的值寫回量測。固定欄位照舊，其他進 girths；留白就拿掉那一項。
export function putGirth(metric, key, value) {
  if (FIXED.includes(key)) { metric[key] = value; return; }
  const next = { ...(metric.girths || {}) };
  if (value === null) delete next[key]; else next[key] = value;
  metric.girths = next;
}

export function togglePart(profile, key) {
  const now = chosenOf(profile).map((x) => x.key);
  return { girthShow: now.includes(key) ? now.filter((k) => k !== key) : now.concat(key) };
}

export function addCustom(profile, name, id) {
  const label = String(name || '').trim().slice(0, 10);
  if (!label) return { error: '請填部位名稱。' };
  if (allParts(profile).some((x) => x.label === label)) return { error: `已經有「${label}」了。` };
  if (customOf(profile).length >= MAX_CUSTOM) return { error: `自訂部位最多 ${MAX_CUSTOM} 個。` };
  return { patch: { customGirths: customs(profile).concat({ id, name: label }), girthShow: chosenOf(profile).map((x) => x.key).concat(id) } };
}

export function removeCustom(profile, id) {
  return { customGirths: customs(profile).map((x) => (x.id === id ? { ...x, removed: true } : x)), girthShow: chosenOf(profile).map((x) => x.key).filter((k) => k !== id) };
}
