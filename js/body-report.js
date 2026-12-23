// Slim · 讀 InBody、TANITA 報告（設計 4.9）。純函式：提示詞、檢查、合併，不碰畫面也不碰資料庫。
//
// App 不把報告送給任何 AI。使用者拿提示詞去問自己的 AI，核對過再把 JSON 貼回來。
// 機器由畫面決定，不看 AI 怎麼說。

import { matchBrace } from './ai-prompts.js';

export const REPORT_PROMPT = `請幫我讀這張身體組成報告（InBody、TANITA 或其他廠牌），分兩步進行。

第一步：只列出你讀到的數字，不要輸出 JSON。
- 用表格列出：項目、數值、單位、報告上印的標準範圍。
- 只抄報告上印出的數字。不要計算、推測或補值。
- 看不清楚或報告上沒有的項目，寫「沒有」。
- 依下表對應欄位。報告上的名稱對不上任何一列，就不要填，並告訴我。

| 欄位 | 報告上可能的名稱 | 單位 |
|---|---|---|
| weightKg | 體重、Weight | kg |
| bodyFatPct | 體脂肪率、PBF、Fat % | % |
| fatMassKg | 體脂肪重、Body Fat Mass、Fat Mass | kg |
| muscleKg | 肌肉量、Muscle Mass（不是骨骼肌） | kg |
| smmKg | 骨骼肌重、SMM | kg |
| ffmKg | 去脂體重、除脂體重、FFM、Fat Free Mass | kg |
| bmrKcal | 基礎代謝率、BMR | kcal |
| visceral | 內臟脂肪等級、Visceral Fat Level（只收等級，面積 cm² 填 null） | 等級 |
| ecwRatio | 細胞外水分比率、ECW/TBW | % |
| metabolicAge | 體內年齡、Metabolic Age | 歲 |

- 骨骼肌重與肌肉量是不同項目，不可以互相代替。
- 不要抄姓名、會員編號、電話或條碼。
- 不要評論我的身體狀況，也不要給建議。
- 列完後問我：「以上數值正確嗎？有要更正的請告訴我。」然後停下來等我回答。

第二步：等我明確回答正確，或更正完成後，才輸出一段 JSON。
- 放在 \`\`\`json 程式碼框裡，框外不要寫字。
- 欄位名稱一個字都不要改，也不要增加欄位。
- 沒有的項目填 null。數字不要帶單位。
- date 用報告上的測量日期，西元年，格式 YYYY-MM-DD。民國年要加 1911。沒有日期就先問我。
- ecwRatio 用百分比。報告印 0.380 就填 38.0。
- ranges 只放報告上印出的標準範圍，格式是 [下限, 上限]。沒有就填 null。

\`\`\`json
{
  "type": "body_report",
  "date": "YYYY-MM-DD",
  "values": {
    "weightKg": null,
    "bodyFatPct": null,
    "fatMassKg": null,
    "muscleKg": null,
    "smmKg": null,
    "ffmKg": null,
    "bmrKcal": null,
    "visceral": null,
    "ecwRatio": null,
    "metabolicAge": null
  },
  "ranges": {
    "weightKg": null,
    "bodyFatPct": null,
    "fatMassKg": null,
    "muscleKg": null,
    "smmKg": null,
    "visceral": null,
    "ecwRatio": null
  }
}
\`\`\`
這是空白格式。把 null 換成我確認過的數字，date 換成測量日期。`;

const F = (key, label, unit, lo, hi, extra) => ({ key, label, unit, lo, hi, ...extra });
export const REPORT_FIELDS = [
  F('weightKg', '體重', 'kg', 25, 300),
  F('bodyFatPct', '體脂率', '%', 3, 70),
  F('fatMassKg', '體脂肪量', 'kg', 0, 300, { part: true, only: '只用來核對，不另外存' }),
  F('muscleKg', '肌肉量', 'kg', 0, 300, { part: true }),
  F('smmKg', '骨骼肌 SMM', 'kg', 0, 300, { part: true }),
  F('ffmKg', '除脂體重', 'kg', 0, 300, { part: true }),
  F('bmrKcal', '基礎代謝率', 'kcal', 500, 4000),
  F('visceral', '內臟脂肪等級', '', 1, 60),
  F('ecwRatio', '細胞外液比例', '%', 25, 60),
  F('metabolicAge', '體內年齡', '歲', 5, 120),
];
const RANGE_FIELDS = ['weightKg', 'bodyFatPct', 'fatMassKg', 'muscleKg', 'smmKg', 'visceral', 'ecwRatio'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10;
const toNum = (v) => (isNum(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const blank = (v) => v === null || v === undefined || v === '';
const pct = (v) => (v > 0 && v < 1 ? Math.round(v * 10000) / 100 : v);

export function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// 貼回整段對話也可以：取最後一段 type 是 body_report 的 JSON。
export function parseBodyReport(text) {
  const raw = String(text || '');
  let hit = null;
  for (let i = raw.indexOf('{'); i >= 0; i = raw.indexOf('{', i + 1)) {
    const end = matchBrace(raw, i);
    if (end < 0) continue;
    try {
      const v = JSON.parse(raw.slice(i, end + 1));
      if (v && v.type === 'body_report') hit = v;
    } catch (err) { /* 不是 JSON 的大括號，往下找 */ }
  }
  if (!hit) return { ok: false, error: '找不到報告的 JSON。請確認數字後，請 AI 照格式輸出，再把那一段整段貼進來。' };

  const src = hit.values && typeof hit.values === 'object' ? hit.values : {};
  const notes = [];
  const values = {};
  for (const f of REPORT_FIELDS) {
    const v = toNum(src[f.key]);
    if (v === null && !blank(src[f.key])) notes.push(`${f.label}讀不懂，請自己填。`);
    values[f.key] = v;
  }
  if (values.weightKg === null) return { ok: false, error: '這一段沒有體重。貼到的可能是空白格式，請等 AI 填好數字後再貼。' };
  if (values.ecwRatio !== null && pct(values.ecwRatio) !== values.ecwRatio) {
    values.ecwRatio = pct(values.ecwRatio);
    notes.push(`細胞外液比例原本是小數，已換成 ${values.ecwRatio}%，請核對。`);
  }

  const ranges = {};
  for (const key of RANGE_FIELDS) {
    const r = hit.ranges && hit.ranges[key];
    if (!Array.isArray(r)) continue;
    const pair = [0, 1].map((i) => { const v = toNum(r[i]); return v !== null && key === 'ecwRatio' ? pct(v) : v; });
    const bad = pair.some((v) => v !== null && v < 0) || (pair[0] !== null && pair[1] !== null && pair[0] >= pair[1]);
    if (bad) notes.push(`${REPORT_FIELDS.find((f) => f.key === key).label}的標準範圍不合理，沒有採用。`);
    else if (pair[0] !== null || pair[1] !== null) ranges[key] = pair;
  }
  return { ok: true, date: typeof hit.date === 'string' ? hit.date.trim() : '', values, ranges, notes };
}

// errors 擋住存檔；warnings 只提醒。prev 是同一台上一筆。
export function checkReport({ date, values }, { today, prev = null }) {
  const errors = {};
  const warnings = [];
  const v = values;
  if (!isRealDate(date) || date < '2000-01-01') errors.date = '日期要是西元年，例如 2026-12-23。民國年要加 1911。';
  else if (date > today) errors.date = '日期不能在未來。';
  if (!isNum(v.weightKg)) errors.weightKg = '一定要有體重。';
  for (const f of REPORT_FIELDS) {
    const x = v[f.key];
    if (x === null || x === undefined) continue;
    if (!isNum(x)) errors[f.key] = '請填數字。';
    else if (f.part) { if (x <= 0 || (isNum(v.weightKg) && x >= v.weightKg)) errors[f.key] = '要大於 0，而且小於體重。'; }
    else if (x < f.lo || x > f.hi) errors[f.key] = `要在 ${f.lo}–${f.hi} 之間。`;
  }
  const both = (...keys) => keys.every((k) => isNum(v[k]));
  if (both('weightKg', 'bodyFatPct', 'fatMassKg')) {
    const calc = r1(v.weightKg * v.bodyFatPct / 100);
    if (Math.abs(v.weightKg * v.bodyFatPct / 100 - v.fatMassKg) > 0.5) warnings.push(`體重乘體脂率是 ${calc} kg，和體脂肪量 ${v.fatMassKg} kg 對不起來。`);
  }
  if (both('weightKg', 'fatMassKg', 'ffmKg') && Math.abs(v.weightKg - v.fatMassKg - v.ffmKg) > 0.5) {
    warnings.push(`體重減體脂肪量是 ${r1(v.weightKg - v.fatMassKg)} kg，和除脂體重 ${v.ffmKg} kg 對不起來。`);
  }
  if (prev && isNum(prev.weightKg) && isNum(v.weightKg) && Math.abs(v.weightKg - prev.weightKg) / prev.weightKg > 0.05) {
    warnings.push(`體重和上一筆（${prev.date}，${prev.weightKg} kg）差超過 5%。`);
  }
  if (prev && isNum(prev.bodyFatPct) && isNum(v.bodyFatPct) && Math.abs(v.bodyFatPct - prev.bodyFatPct) > 5) {
    warnings.push(`體脂率和上一筆（${prev.date}，${prev.bodyFatPct}%）差超過 5 個百分點。`);
  }
  return { errors, warnings };
}

// 疊到同一天原本那一筆上面。沒有值的欄位不動原本的，圍度與備註也不動。體脂肪量 App 會自己算，不存。
export function mergeReport(base, { values, ranges }) {
  const out = { ...base };
  for (const f of REPORT_FIELDS) if (!f.only && isNum(values[f.key])) out[f.key] = values[f.key];
  if (Object.keys(ranges || {}).length) out.ranges = { ...(base.ranges || {}), ...ranges };
  return out;
}
