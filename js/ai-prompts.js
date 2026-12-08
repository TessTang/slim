// AI 剪貼簿橋接：提示詞產生與 AI 回覆解析／驗證。
// 純邏輯，不碰 DOM、不碰 store。照片永遠不進這裡，只走剪貼簿。
import { MEALS } from './schema.js';

const MEAL_KEYS = MEALS.map(m => m.key);

// 契約 §7 的頂層與項目欄位。頂層出現清單外的欄位要擋下。
const TOP_FIELDS = ['type', 'date', 'meal', 'items', 'notes'];

// 數值上下界一律走這張表，不散在各處 if 裡。
const ITEM_RANGE = {
  grams: [0, 5000],
  kcal: [0, 5000],
  protein: [0, 300],
  fat: [0, 300],
  carb: [0, 600],
};
const SODIUM_RANGE = [0, 20000];
const CONFIDENCES = ['high', 'medium', 'low'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// 沒有量測也沒有指定日期時的退路。以前這裡會退到一個寫死的真實量測日。
const todayIsoDate = () => new Date().toISOString().slice(0, 10);

// 2026-12-08：這裡原本放一筆真實的 InBody 當「還沒有量測時的起點」。
// repo 是公開的，身體數字不留在原始碼裡，所以改成一份空殼：
// 沒有量測時，提示詞就明講「還沒有量測」，不要編一組數字給 AI。
const BASELINE_METRIC = {
  date: null, source: 'gym',
  weightKg: null, bodyFatPct: null, muscleKg: null, smmKg: null,
  ffmKg: null, bmrKcal: null, visceral: null, ecwRatio: null,
};

const SOURCE_LABEL = { gym: '健身房 TANITA MC-780MA', home: '家裡簡易型' };

/* ---------- 小工具 ---------- */

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function num(v, digits = 1) {
  if (!isNum(v)) return '未量測';
  const r = Math.round(v * 10 ** digits) / 10 ** digits;
  return String(r);
}

function nz(v) {
  return isNum(v) ? v : 0;
}

/* ---------- 提示詞一：照片估熱量 ---------- */

// metric 是最近一次身體組成量測（Metric），沒給就用 goal-slim §二 的基準值。
// 契約 §7 的參數表沒有 metric，但身體組成不在 Profile 裡，缺它提示詞就沒有上下文。
// 2026-12-08 Tess 裁決：照片估算不需要身體組成與階段目標——那些只影響最後那句建議，
// 估算本身用不到，而且等於把一堆身體數字送給外部的 AI。所以這支只留：
// 減脂的立場（蛋白抓準、寧可高估）＋今天剩餘額度與蛋白缺口。
// 身體資料只留在「期間分析報告」那支，那支本來就是在分析身體變化。
export function buildPhotoPrompt({ profile, day, totals, note, meal, date }) {
  const p = profile || {};
  const t = totals || {};
  const d = day || {};

  const mealKey = MEAL_KEYS.includes(meal) ? meal : MEAL_KEYS[0];
  // 日期只有兩個來源：畫面上選的，或今天。以前還會退到「最後一次量測的日期」，
  // 那會讓提示詞寫著一個幾天前的日期。
  const theDate = DATE_RE.test(date || '') ? date : todayIsoDate();

  const ceiling = nz(p.kcalTargetBase) + nz(d.cardioKcal);
  const eaten = nz(t.kcal);
  const protTarget = nz(p.proteinTargetG);
  const protEaten = nz(t.protein);
  const protGap = Math.max(0, Math.round((protTarget - protEaten) * 10) / 10);
  const userNote = String(note || '').trim();

  return [
    '只回一段 JSON，放在 ```json 程式碼框裡，框外一個字都不要寫。',
    '不要開場白（例如「幫您估算如下」）、不要說明、不要問我問題、不要先給文字版再給 JSON。',
    '',
    '照這個結構，欄位名一字不可改：',
    '',
    '```json',
    photoJsonExample(theDate, mealKey),
    '```',
    '',
    '## 規則',
    `- \`type\` 固定 "meal_estimate"、\`date\` 填 "${theDate}"、\`meal\` 填 "${mealKey}"`,
    '- 最外層只能有 type、date、meal、items、notes 五個欄位，多一個我的程式就會擋掉',
    '- 照片裡的菜色**一樣一筆**，不可以只給一個合計。便當要拆成白飯、主菜、每一樣配菜',
    '- 每一筆都要有 name、grams、kcal、kcal_low、kcal_high、protein、fat、carb、sodium、confidence',
    '- 數字就是數字：不要帶單位、不要寫成 "200-250" 這種區間字串',
    '- `kcal_low` ≤ `kcal` ≤ `kcal_high`；`sodium` 單位毫克，估不出來填 null',
    '- `confidence` 只能是 "high"、"medium"、"low"',
    '- 範圍：kcal 0–5000、protein 0–300、fat 0–300、carb 0–600、grams 0–5000、sodium 0–20000',
    '- `notes` 一兩句：哪幾樣的份量你最沒把握，以及這一餐對我今天剩下的額度有什麼影響',
    '',
    '## 錯誤示範（這樣我的程式會整筆擋掉）',
    '```json',
    JSON.stringify({ name: '豬肉滿福堡', grams: 180, kcal: 389, protein: 22 }),
    '```',
    '食物的欄位直接放在最外層、沒有信封，就是錯的。食物一定要放在 `items` 陣列裡。',
    '',
    '## 我的情況（估算時用）',
    '- 我在減脂，肌肉一公斤都不能掉，所以**蛋白質請抓準**；克數不確定時寧可把熱量估高，不要低估。',
    `- 今天熱量上限 ${ceiling} kcal，已吃 ${Math.round(eaten)}，還剩 ${Math.round(ceiling - eaten)}。`,
    `- 蛋白質目標 ${protTarget} g，已吃 ${num(protEaten)} g，還差 ${protGap} g。`,
    '',
    '## 我的補充說明',
    userNote || '（這次沒有補充說明，請完全依照片判斷。）',
  ].join('\n');
}

function photoJsonExample(date, meal) {
  return JSON.stringify({
    type: 'meal_estimate',
    date,
    meal,
    items: [
      {
        name: '白飯',
        grams: 200,
        kcal: 280,
        kcal_low: 252,
        kcal_high: 308,
        protein: 5.2,
        fat: 0.6,
        carb: 62,
        sodium: 2,
        confidence: 'high',
      },
      {
        name: '炸雞腿（已去皮）',
        grams: 110,
        kcal: 215,
        kcal_low: 185,
        kcal_high: 260,
        protein: 24.5,
        fat: 11.8,
        carb: 3.2,
        sodium: 420,
        confidence: 'medium',
      },
      {
        name: '滷白菜',
        grams: 80,
        kcal: 45,
        kcal_low: 35,
        kcal_high: 60,
        protein: 1.1,
        fat: 2.8,
        carb: 3.6,
        sodium: 310,
        confidence: 'low',
      },
    ],
    notes: '白飯的壓實程度看不出來，克數最不確定；滷白菜的油量也只能猜。',
  }, null, 2);
}

/* ---------- 提示詞二：期間分析報告 ---------- */

export function buildReportPrompt({ profile, days, metrics, measuredTdee }) {
  const p = profile || {};
  const dayList = Array.isArray(days) ? days : [];
  const metricList = Array.isArray(metrics) ? metrics : [];
  const gym = metricList.filter(x => x.source === 'gym');
  const home = metricList.filter(x => x.source === 'home');
  const latestGym = gym.length ? gym[gym.length - 1] : BASELINE_METRIC;

  const lines = [
    '你是我的減脂教練兼數據分析師。以下是我這段期間的全部實測資料，請做一份期間分析報告。',
    '',
    '## 我是誰',
    `- ${isNum(p.age) ? p.age : 32} 歲，${p.sex === 'male' ? '男性' : '女性'}，身高 ${num(p.heightCm, 0)} cm`,
    `- 每日熱量目標 ${nz(p.kcalTargetBase)} kcal、蛋白質目標 ${nz(p.proteinTargetG)} g、` +
      `公式估 TDEE ${nz(p.tdeeFormula)} kcal（活動係數 ${num(p.activityFactor, 3)}）`,
    `- 階段目標：體脂 ${num(p.goalBodyFatPct, 0)}%、體重 ${num(p.goalWeightKg)} kg，` +
      `期程 ${num(p.goalWeeks, 0)} 週`,
    `- 最近一次健身房量測（${latestGym.date}）：體重 ${num(latestGym.weightKg)} kg、` +
      `體脂率 ${num(latestGym.bodyFatPct)}%、肌肉量 ${num(latestGym.muscleKg)} kg、` +
      `除脂體重 ${num(latestGym.ffmKg)} kg、BMR ${num(latestGym.bmrKcal, 0)} kcal、` +
      `細胞外液比例 ${num(latestGym.ecwRatio)}%`,
    '',
    '## 讀這份資料前必須知道的三件事',
    '',
    `1. **掉肌肉比掉得慢更嚴重。** 我的肌肉量 ${num(latestGym.muscleKg)} kg 已經貼在理想範圍下緣 38.5 kg。`,
    '   請據此判斷我的熱量赤字是不是開得太大：只要健身房量測顯示肌肉量或除脂體重在下降，',
    '   不管體重掉得多漂亮都要發警告，並直接告訴我熱量要往上調幾 kcal、蛋白質要加幾克。',
    '   「減得太慢」可以忍，「掉肌肉」不可以。',
    '',
    `2. **看移動平均，不要看單日。** 我的細胞外液比例 ${num(latestGym.ecwRatio)}% 偏高，單日體重波動比一般人大。`,
    '   任何關於體重趨勢的判斷都請用 7 日移動平均或線性回歸，不要拿某兩天的單日數字相減下結論。',
    '   看到單日跳動先想到水分、鈉、經期、便祕，不要當成脂肪變化。',
    '',
    '3. **兩台體脂機的數字不可以混在一起比較。** 它們有系統性偏差：',
    '   - `gym`（健身房 TANITA MC-780MA）是**基準**，看絕對值與目標達成，頻率低',
    '   - `home`（家裡簡易型）看**趨勢斜率**，頻率高',
    '   請分開當兩條獨立的數列算，禁止把兩台的數值放進同一條趨勢線，也不要互相換算補值。',
    '',
    '## 每日攝取與活動',
    '',
    '| 日期 | 熱量 | 蛋白 | 脂肪 | 碳水 | 鈉 | 水 | 有氧 | 重訓 |',
    '|---|---|---|---|---|---|---|---|---|',
  ];

  for (const d of dayList) {
    const t = sumDay(d);
    lines.push(`| ${d.date} | ${Math.round(t.kcal)} | ${num(t.protein)} | ${num(t.fat)} | ` +
      `${num(t.carb)} | ${num(t.sodium, 0)} | ${nz(d.waterMl)} | ` +
      `${isNum(d.cardioKcal) ? d.cardioKcal : 0} | ${d.didResistance ? '有' : '無'} |`);
  }
  if (!dayList.length) lines.push('| （這段期間沒有任何飲食紀錄） | | | | | | | | |');

  lines.push('', '## 身體量測 · 健身房 gym（基準，看絕對值）', '',
    '| 日期 | 體重 | 體脂率 | 肌肉量 | 骨骼肌 | 除脂體重 | BMR | 內臟脂肪 | 細胞外液 | 腰 | 臀 |',
    '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const x of gym) lines.push(metricRow(x));
  if (!gym.length) lines.push('| （這段期間沒有健身房量測） | | | | | | | | | | |');

  lines.push('', '## 身體量測 · 家裡 home（看趨勢斜率，不要跟 gym 混算）', '',
    '| 日期 | 體重 | 體脂率 | 肌肉量 | 骨骼肌 | 除脂體重 | BMR | 內臟脂肪 | 細胞外液 | 腰 | 臀 |',
    '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const x of home) lines.push(metricRow(x));
  if (!home.length) lines.push('| （這段期間沒有家裡量測） | | | | | | | | | | |');

  lines.push('', '## 實測 TDEE（我的程式算的，公式：平均攝取 + 體重變化 kg × 7700 / 天數）', '');
  if (measuredTdee && isNum(measuredTdee.tdee)) {
    lines.push(`- 實測 TDEE ${Math.round(measuredTdee.tdee)} kcal`,
      `- 取樣 ${measuredTdee.daysUsed} 天，期間體重變化 ${num(measuredTdee.weightDeltaKg, 2)} kg，` +
      `平均攝取 ${Math.round(nz(measuredTdee.avgIntake))} kcal`,
      `- 對照公式估值 ${nz(p.tdeeFormula)} kcal，差距 ${Math.round(measuredTdee.tdee - nz(p.tdeeFormula))} kcal`);
  } else {
    lines.push('- 資料不足 7 天，還算不出實測值。請在報告裡說明「目前只能用公式估值」，不要假裝算得出來。');
  }

  lines.push('',
    '## 請你回報的項目',
    '',
    '以下 12 項，**資料夠就回、資料不夠就明說哪一項缺什麼資料**，不要憑印象補洞：',
    '',
    '1. **實測 TDEE**：用 14 天滾動回歸重算一次，並指出有沒有代謝適應（實測值一路往下掉）。',
    '2. **減重速率診斷**：健康區間是每週 0.5% 到 1% 體重。太快代表在掉肌肉、太慢代表赤字不夠，' +
      '兩種都請直接給「熱量該調整幾 kcal」的數字。',
    '3. **平台期判定**：先排除鈉、經期、便祕、前一天高碳水這些假平台，確認是真平台才建議降熱量或 refeed。',
    '4. **體組成改善**：體重不動但圍度在減就是成功。這一項對我特別重要，' +
      '因為我的目標本來就是換組成不是掉重，請優先看圍度與體脂率而不是體重數字。',
    '5. **食物層級歸因**：這段期間熱量前五名的食物，以及蛋白質 CP 值排行（蛋白 g 除以 kcal）。',
    '6. **蛋白缺口補法**：用我實際吃過的食物算，「再加 X 克 Y 就補滿目標，多 Z kcal」。',
    '7. **平日與週末落差**：攝取、達成率、體重走勢各差多少。',
    '8. **滯後相關**：前一天高鈉或高碳水對隔天體重的影響，以及喝水量與體重波動的關係。',
    '9. **預測**：照目前速率幾週到目標；要在特定日期前達標，熱量要調到多少。',
    '10. **區間不要單點**：任何估算值請給區間並標明哪部分是估的。',
    '11. **本週回顧**：一頁，含這段期間攝取、達成率、體重趨勢、圍度變化，以及**下週要改的一件事**（只給一件）。',
    '12. **肌肉流失預警**：見上面第 1 點。肌肉量或除脂體重只要往下，就算體重掉得漂亮也要發警告。',
    '',
    '## 回覆格式',
    '',
    '用繁體中文、純文字或 Markdown 回我，分節寫，每一項結論後面附上你用到的數字。',
    '**這份報告不要回 JSON**（JSON 格式是我另一個「照片估熱量」功能在用的）。',
    '算不出來或資料不足的項目請直接寫「資料不足」，不要推測補洞。',
  );

  return lines.join('\n');
}

function metricRow(x) {
  return `| ${x.date} | ${num(x.weightKg)} | ${num(x.bodyFatPct)} | ${num(x.muscleKg)} | ` +
    `${num(x.smmKg)} | ${num(x.ffmKg)} | ${num(x.bmrKcal, 0)} | ${num(x.visceral, 0)} | ` +
    `${num(x.ecwRatio)} | ${num(x.waistCm)} | ${num(x.hipCm)} |`;
}

function sumDay(day) {
  const out = { kcal: 0, protein: 0, fat: 0, carb: 0, sodium: 0 };
  const meals = (day && day.meals) || {};
  for (const key of MEAL_KEYS) {
    for (const it of meals[key] || []) {
      out.kcal += nz(it.kcal);
      out.protein += nz(it.protein);
      out.fat += nz(it.fat);
      out.carb += nz(it.carb);
      out.sodium += nz(it.sodium);
    }
  }
  return out;
}

/* ---------- 解析 AI 回覆 ---------- */

// AI 的輸出是外部輸入，一律不可信任。這裡只負責把第一個合法 JSON 物件挖出來，
// 內容對不對交給 validatePayload。
export function parseAiReply(text) {
  const raw = typeof text === 'string' ? text : '';
  if (!raw.trim()) {
    return { ok: false, error: '沒有內容', detail: '請先把 AI 回覆貼進來。' };
  }

  let firstSyntaxError = null;
  const found = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== '{') continue;
    const end = matchBrace(raw, i);
    if (end < 0) continue;
    const slice = raw.slice(i, end + 1);
    try {
      const value = JSON.parse(slice);
      if (value && typeof value === 'object' && !Array.isArray(value)) found.push(value);
    } catch (err) {
      if (!firstSyntaxError) firstSyntaxError = err.message;
    }
  }
  // 挑「最像信封」的那一個，不是第一個。AI 先講一段話再附 JSON 時，
  // 文字裡可能夾著別的大括號；而回一串食物時第一個物件會是某一道菜。
  const envelope = found.find(v => v.type === 'meal_estimate' && Array.isArray(v.items))
    || found.find(v => Array.isArray(v.items));
  if (envelope) return { ok: true, payload: envelope };
  if (found.length) return { ok: true, payload: found[0] };

  return {
    ok: false,
    error: '找不到合法的 JSON 物件',
    detail: firstSyntaxError
      ? `貼進來的內容裡有看起來像 JSON 的段落，但解析失敗：${firstSyntaxError}`
      : '貼進來的內容裡沒有大括號包起來的 JSON。請把 AI 回覆整段複製，連大括號一起。',
  };
}

// 從 open 這個 '{' 往後找配對的 '}'，字串內的括號與轉義都要跳過。
function matchBrace(s, open) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// AI 常見的兩種走樣：只回一串食物、或把一樣食物的欄位直接攤在最外層。
// 這兩種我們自己包得回來——而且日期與餐次本來就該用畫面上選的那個，
// 讓模型填只是多一個出錯點。回傳 fixes 說明動了什麼，畫面上要照實講。
// 注意：這裡只修「形狀」，營養數字一律照樣進 validatePayload 嚴格驗。
export function coerceEnvelope(value, context) {
  const ctx = context || {};
  const fixes = [];
  let src = value;
  let items = null;

  if (Array.isArray(value)) {
    items = value;
    src = {};
    fixes.push('AI 只回了一串食物，已自動包成一餐');
  } else if (value && typeof value === 'object') {
    if (Array.isArray(value.items)) {
      items = value.items;
    } else if (looksLikeItem(value)) {
      items = [value];
      src = {};
      fixes.push('AI 把食物欄位放在最外層（沒有信封），已自動包成一餐');
    }
  }
  if (!items) return { payload: value, fixes: [] };

  const date = DATE_RE.test(ctx.date || '') ? ctx.date
    : (typeof src.date === 'string' && DATE_RE.test(src.date) ? src.date : todayIsoDate());
  const meal = MEAL_KEYS.includes(ctx.meal) ? ctx.meal
    : (MEAL_KEYS.includes(src.meal) ? src.meal : MEAL_KEYS[0]);

  if (typeof src.date === 'string' && src.date !== date) {
    fixes.push(`AI 填的日期是 ${src.date}，改用畫面上選的 ${date}`);
  }
  if (typeof src.meal === 'string' && src.meal !== meal) {
    fixes.push(`AI 填的餐次是 ${src.meal}，改用畫面上選的 ${meal}`);
  }
  if (src.type !== undefined && src.type !== 'meal_estimate') {
    fixes.push(`AI 的 type 是 ${JSON.stringify(src.type)}，已改成 meal_estimate`);
  }

  const extra = Object.keys(src).filter(k => !TOP_FIELDS.includes(k));
  if (extra.length) fixes.push(`忽略 AI 多給的欄位：${extra.join('、')}`);

  return {
    payload: {
      type: 'meal_estimate',
      date,
      meal,
      items,
      notes: typeof src.notes === 'string' ? src.notes : '',
    },
    fixes,
  };
}

// 「看起來是一筆食物」：有名字，而且至少有一個營養數字。
// 條件放這麼鬆是因為包錯了也只是進驗證然後被擋，不會寫進資料。
function looksLikeItem(o) {
  if (typeof o.name !== 'string' || !o.name.trim()) return false;
  return ['kcal', 'grams', 'protein', 'fat', 'carb'].some(k => isNum(o[k]));
}

/* ---------- 驗證 ---------- */

// 回 {ok:true, normalized} 或 {ok:false, errors}。errors 是字串陣列，逐條講清楚錯在哪。
export function validatePayload(payload) {
  const errors = [];

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['最外層必須是一個 JSON 物件。'] };
  }

  const extra = Object.keys(payload).filter(k => !TOP_FIELDS.includes(k));
  if (extra.length) {
    errors.push(`出現契約以外的頂層欄位：${extra.join('、')}（只允許 ${TOP_FIELDS.join('、')}）`);
  }

  if (payload.type !== 'meal_estimate') {
    errors.push(`type 必須是 "meal_estimate"，實際是 ${show(payload.type)}`);
  }

  if (typeof payload.date !== 'string' || !DATE_RE.test(payload.date) || !isRealDate(payload.date)) {
    errors.push(`date 必須是 YYYY-MM-DD 格式的日期，實際是 ${show(payload.date)}`);
  }

  if (!MEAL_KEYS.includes(payload.meal)) {
    errors.push(`meal 必須是 ${MEAL_KEYS.join('、')} 其中之一，實際是 ${show(payload.meal)}`);
  }

  const items = [];
  if (!Array.isArray(payload.items)) {
    errors.push(`items 必須是陣列，實際是 ${show(payload.items)}`);
  } else if (payload.items.length < 1) {
    errors.push('items 至少要有 1 筆，實際是空陣列。');
  } else {
    payload.items.forEach((item, i) => {
      const normalized = validateItem(item, i, errors);
      if (normalized) items.push(normalized);
    });
  }

  if (payload.notes != null && typeof payload.notes !== 'string') {
    errors.push(`notes 必須是字串，實際是 ${show(payload.notes)}`);
  }

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    normalized: {
      type: 'meal_estimate',
      date: payload.date,
      meal: payload.meal,
      items,
      notes: typeof payload.notes === 'string' ? payload.notes : '',
    },
  };
}

function validateItem(item, i, errors) {
  const at = `items[${i}]`;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    errors.push(`${at} 必須是物件，實際是 ${show(item)}`);
    return null;
  }

  let bad = false;

  if (typeof item.name !== 'string' || !item.name.trim()) {
    errors.push(`${at}.name 必須是非空字串，實際是 ${show(item.name)}`);
    bad = true;
  }

  const nums = {};
  for (const field of Object.keys(ITEM_RANGE)) {
    const v = item[field];
    if (!isNum(v)) {
      errors.push(`${at}.${field} 不是數字，實際是 ${show(v)}`);
      bad = true;
      continue;
    }
    const [lo, hi] = ITEM_RANGE[field];
    if (v < lo || v > hi) {
      errors.push(`${at}.${field} 超出 ${lo} 到 ${hi} 的範圍，實際是 ${v}`);
      bad = true;
      continue;
    }
    nums[field] = v;
  }

  let sodium = null;
  if (item.sodium != null) {
    if (!isNum(item.sodium)) {
      errors.push(`${at}.sodium 必須是 null 或數字，實際是 ${show(item.sodium)}`);
      bad = true;
    } else if (item.sodium < SODIUM_RANGE[0] || item.sodium > SODIUM_RANGE[1]) {
      errors.push(`${at}.sodium 超出 ${SODIUM_RANGE[0]} 到 ${SODIUM_RANGE[1]} 的範圍，實際是 ${item.sodium}`);
      bad = true;
    } else {
      sodium = item.sodium;
    }
  }

  // kcal_low / kcal_high 缺少就用 kcal 補。
  let low = item.kcal_low;
  let high = item.kcal_high;
  if (low == null) low = nums.kcal;
  else if (!isNum(low)) {
    errors.push(`${at}.kcal_low 必須是 null 或數字，實際是 ${show(item.kcal_low)}`);
    bad = true;
  }
  if (high == null) high = nums.kcal;
  else if (!isNum(high)) {
    errors.push(`${at}.kcal_high 必須是 null 或數字，實際是 ${show(item.kcal_high)}`);
    bad = true;
  }
  if (isNum(low) && isNum(high) && isNum(nums.kcal)) {
    if (!(low <= nums.kcal && nums.kcal <= high)) {
      errors.push(`${at} 的 kcal_low ${low} 小於等於 kcal ${nums.kcal} 小於等於 kcal_high ${high} 不成立`);
      bad = true;
    }
  }

  if (bad) return null;

  return {
    name: item.name.trim(),
    grams: nums.grams,
    kcal: nums.kcal,
    kcal_low: low,
    kcal_high: high,
    protein: nums.protein,
    fat: nums.fat,
    carb: nums.carb,
    sodium,
    confidence: CONFIDENCES.includes(item.confidence) ? item.confidence : null,
  };
}

function isRealDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function show(v) {
  if (v === undefined) return '（沒有這個欄位）';
  if (v === null) return 'null';
  if (typeof v === 'string') return `"${v}"`;
  if (Array.isArray(v)) return `陣列（${v.length} 筆）`;
  if (typeof v === 'object') return '物件';
  return String(v);
}

/* ---------- 轉成 DayItem ---------- */

// 吃 validatePayload 回的 normalized。存的是算好的絕對值快照（契約 §1）。
export function payloadToDayItems(payload) {
  const items = (payload && payload.items) || [];
  const addedAt = new Date().toISOString();
  return items.map(it => ({
    id: newId(),
    foodId: null,
    name: it.name,
    amount: it.grams,
    unit: 'g',
    servingLabel: null,
    kcal: it.kcal,
    protein: it.protein,
    fat: it.fat,
    carb: it.carb,
    sodium: it.sodium,
    source: 'ai',
    addedAt,
  }));
}

function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'ai-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}
