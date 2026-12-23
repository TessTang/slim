// Slim · 還原之後的核對。純函式：拿「備份檔」跟「還原後重新讀出來的資料」比。
//
// 「寫入了 N 筆」是程式自己數的，不代表資料真的在那裡。所以還原完要重新讀一次再比，
// 少了哪一筆、哪一筆內容不同都要講得出來。

import { metricDocId } from './schema.js';

const SKIP = new Set(['updatedAt', 'exportedAt',
  // 已經退場的舊欄位，還原時本來就會丟掉。只有列在這裡的才放過，其他少一欄都算不同。
  'fatTargetG', 'carbCapG', 'carbFloorG']);

function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
    return (a === null || a === undefined || a === '') && (b === null || b === undefined || b === '');
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== b.length) return false;
  // 還原後那一份沒有的欄位是 undefined：檔案裡有值就是遺失，要講出來。
  return Object.keys(a).every((k) => SKIP.has(k) || same(a[k], b[k]));
}

const list = (v) => (Array.isArray(v) ? v : []);
const KINDS = [
  { key: 'foods', label: '食物', id: (x) => x && x.id, name: (x) => x.name },
  { key: 'days', label: '每日紀錄', id: (x) => x && x.date, name: (x) => x.date },
  {
    key: 'metrics', label: '量測', id: (x) => (x && x.date && x.source ? metricDocId(x) : null),
    name: (x) => x.date,
  },
];

// 回 { ok, counts, problems }。counts 是檔案裡的筆數，problems 是一句一句給人看的話。
export function checkRestore(file, after) {
  const problems = [];
  const counts = {};
  for (const kind of KINDS) {
    const got = new Map(list(after && after[kind.key]).map((x) => [kind.id(x), x]));
    const items = list(file && file[kind.key]).filter((x) => kind.id(x));
    counts[kind.key] = items.length;
    const missing = items.filter((x) => !got.has(kind.id(x)));
    const changed = items.filter((x) => got.has(kind.id(x)) && !same(x, got.get(kind.id(x))));
    if (missing.length) problems.push(`${kind.label}少了 ${missing.length} 筆（${missing.slice(0, 3).map(kind.name).join('、')}${missing.length > 3 ? '…' : ''}）`);
    if (changed.length) problems.push(`${kind.label}有 ${changed.length} 筆內容不同（${changed.slice(0, 3).map(kind.name).join('、')}${changed.length > 3 ? '…' : ''}）`);
  }
  if (file && file.profile && !same(file.profile, (after && after.profile) || {})) problems.push('目標設定跟檔案不同');
  return { ok: problems.length === 0, counts, problems };
}
