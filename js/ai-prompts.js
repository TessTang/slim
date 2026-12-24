// AI 剪貼簿橋接：提示詞產生與 AI 回覆解析／驗證。
// 純邏輯，不碰 DOM、不碰 store。照片永遠不進這裡，只走剪貼簿。
import { machineName, primaryOf, sourcesOf, bodyFrom } from './machines.js';
import { cutBlock } from './targets.js';
import { PARTS, usedParts, girthOf } from './girths.js';
import { MEALS, foodIdentityKey, nowIso } from './schema.js';
import { foodFromPortion } from './nutrition.js';
import { rangeOf, personAge } from './ranges.js';
import { periodSpans } from './period.js';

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
// 鈉毫克、纖維公克、糖公克。估不出來或標示沒印就是 null。
const EXTRA_RANGE = { sodium: [0, 20000], fiber: [0, 200], sugar: [0, 600] };

function readExtras(src, at, errors) {
  const out = {};
  let bad = false;
  for (const [key, [lo, hi]] of Object.entries(EXTRA_RANGE)) {
    const v = src[key];
    out[key] = null;
    if (v == null) continue;
    if (!isNum(v)) { errors.push(`${at}.${key} 必須是 null 或數字，實際是 ${show(v)}`); bad = true; }
    else if (v < lo || v > hi) { errors.push(`${at}.${key} 超出 ${lo} 到 ${hi} 的範圍，實際是 ${v}`); bad = true; }
    else out[key] = v;
  }
  return { bad, out };
}
const extrasOf = (x) => Object.fromEntries(Object.keys(EXTRA_RANGE).map((k) => [k, isNum(x[k]) ? x[k] : null]));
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

// 估算一份餐點不需要知道是誰在吃：身體數字、每日目標、今天已經吃了多少都不送出去
// （設計第 5 節）。只留「目標方向」，因為它決定拿不準的時候要往哪一邊估。
//
// 2026-12-16：多了一條「沒拍照，用打的」。同一支提示詞分岔，不另開一支——
// 規則有十幾條（信封、範圍、錯誤示範），複製一份出去兩邊遲早漂移，而漂移的症狀
// 是某一條路上的 AI 開始回我的程式擋不掉的形狀。hasPhotos 為假時有三處會變成假話：
// 「照片裡的菜色」、結尾的「請完全依照片判斷」、還有畫面上那段隱私說明（在 ai.js）。
export function buildPhotoPrompt({ profile, body, note, meal, date, hasPhotos = true }) {

  const mealKey = MEAL_KEYS.includes(meal) ? meal : MEAL_KEYS[0];
  // 日期只有兩個來源：畫面上選的，或今天。以前還會退到「最後一次量測的日期」，
  // 那會讓提示詞寫著一個幾天前的日期。
  const theDate = DATE_RE.test(date || '') ? date : todayIsoDate();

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
    hasPhotos
      ? '- 照片裡的菜色**一樣一筆**，不可以只給一個合計。便當要拆成白飯、主菜、每一樣配菜'
      : '- 我寫的每一樣東西**一樣一筆**，不可以只給一個合計。我只寫「便當」就拆成白飯、主菜、每一樣配菜',
    '- 每一筆都要有 name、grams、kcal、kcal_low、kcal_high、protein、fat、carb、sodium、fiber、sugar、confidence',
    '- 數字就是數字：不要帶單位、不要寫成 "200-250" 這種區間字串',
    '- `kcal_low` ≤ `kcal` ≤ `kcal_high`；`sodium` 單位毫克，`fiber`（膳食纖維）與 `sugar`（總糖）單位公克，這三項估不出來填 null',
    '- `grams` 要填**你算這些營養素時用的那個重量**，也就是真正吃進去的部分。' +
      '我如果寫的是帶皮、帶骨、帶殼的重量（例如「香蕉含皮重 220 g」），' +
      '請先扣掉不吃的部分再填，並在 `notes` 說你扣成多少',
    '- `confidence` 只能是 "high"、"medium"、"low"',
    '- 範圍：kcal 0–5000、protein 0–300、fat 0–300、carb 0–600、grams 0–5000、sodium 0–20000、fiber 0–200、sugar 0–600',
    '- `notes` 一兩句：哪幾樣的份量你最沒把握、為什麼',
    '',
    '## 錯誤示範（這樣我的程式會整筆擋掉）',
    '```json',
    JSON.stringify({ name: '豬肉滿福堡', grams: 180, kcal: 389, protein: 22 }),
    '```',
    '食物的欄位直接放在最外層、沒有信封，就是錯的。食物一定要放在 `items` 陣列裡。',
    '',
    '## 估算時請注意',
    `- ${ESTIMATE_LEAN[effectiveGoal(profile, body && body.weightKg ? body : null)]}`,
    '',
    hasPhotos ? '## 我的補充說明' : '## 我吃了什麼',
    hasPhotos
      ? (userNote || '（這次沒有補充說明，請完全依照片判斷。）')
      // 沒照片時這段是唯一的輸入，所以畫面那邊不准讓它空著（ai.js 的 askEstimate）。
      : (userNote || '（沒有照片也沒有說明——這樣估不出來，請回一筆 name 為「無法估算」的項目。）'),
  ].join('\n');
}

// 拿不準的時候往哪一邊估。減脂怕低估熱量，增肌怕高估，沒有目標就取中間。
const ESTIMATE_LEAN = {
  cut: '我的目標是減脂，**蛋白質請抓準**；克數不確定時寧可把熱量估高，不要低估。',
  gain: '我的目標是增肌，**蛋白質請抓準**；克數不確定時寧可把熱量與蛋白質估低一點，免得以為已經吃夠了。',
  keep: '**蛋白質請抓準**；克數不確定時取最可能的數字，不要刻意高估或低估。',
};

// 健康狀況不送出去，但不提供減脂的人（懷孕、病史、過瘦…）不該收到減脂導向的說法。
// 沒有量測可以看的時候，用存目標當時的體重判斷。
const noCut = (p, body) => !!cutBlock(p, body || (p && p.targetsBasis), personAge(p, nowIso().slice(0, 10)));
function effectiveGoal(profile, body) {
  const p = profile || {};
  if (Array.isArray(p.conditions) && p.conditions.includes('eatingDisorder')) return 'keep';
  if (p.goal === 'cut' && noCut(p, body)) return 'keep';
  return p.goal === 'cut' || p.goal === 'gain' ? p.goal : 'keep';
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
        fiber: 0.8,
        sugar: 0.2,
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
        fiber: 0.1,
        sugar: 0.5,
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
        fiber: 1.2,
        sugar: 1.8,
        confidence: 'low',
      },
    ],
    notes: '白飯的壓實程度看不出來，克數最不確定；滷白菜的油量也只能猜。',
  }, null, 2);
}

/* ---------- 提示詞二：期間分析報告 ---------- */

const GOAL_ITEMS = {
  cut: [
    '2. **減重速率診斷**：健康區間是每週 0.5% 到 1% 體重。太快容易掉肌肉、太慢代表赤字不夠，' +
      '兩種都請直接給「熱量該調整幾 kcal」的數字。',
    '3. **平台期判定**：先排除鈉、經期、便祕、前一天高碳水這些假平台，確認是真平台才建議調整熱量。',
  ],
  gain: [
    '2. **增重速率診斷**：每週增加超過體重 0.5%，多出來的多半是脂肪；幾乎沒增加代表吃得不夠。' +
      '兩種都請直接給「熱量該調整幾 kcal」的數字。',
    '3. **停滯判定**：體重不動時，先看熱量、蛋白質、重訓天數哪一項沒跟上。',
  ],
  keep: [
    '2. **體重穩不穩定**：用 7 日平均看，一週變化超過 0.5% 就說明可能的原因。',
    '3. **假變化**：先排除鈉、經期、便祕、前一天高碳水造成的水分變化。',
  ],
};

export function buildReportPrompt({ profile, days, metrics, measuredTdee, includePeriod }) {
  const p = profile || {};
  const dayList = Array.isArray(days) ? days : [];
  const metricList = Array.isArray(metrics) ? metrics : [];
  const main = primaryOf(p);
  // 主要機器排第一。沒有紀錄的機器只列主要那台，免得一串空表格。
  const machines = [main, ...sourcesOf(p, metricList).filter((id) => id !== main)]
    .map((id) => ({ id, name: machineName(p, id), rows: metricList.filter((x) => x.source === id) }))
    .filter((m) => m.rows.length || m.id === main);
  const mine = machines[0].rows;
  const latestGym = mine.length ? mine[mine.length - 1] : BASELINE_METRIC;

  const body = bodyFrom(metricList, p);
  const blocked = noCut(p, body.weightKg ? body : null);
  const goal = effectiveGoal(p, body.weightKg ? body : null);
  const lastDate = dayList.length ? dayList[dayList.length - 1].date : todayIsoDate();
  const age = personAge(p, lastDate);
  // 沒有設的目標整項略過：寫 0 會讓 AI 真的拿 0 去算達成率。
  const targets = [
    p.kcalTargetBase ? `每日熱量上限 ${p.kcalTargetBase} kcal` : '',
    p.kcalFloor ? `熱量下限 ${p.kcalFloor} kcal` : '',
    p.proteinTargetG ? `蛋白質目標 ${p.proteinTargetG} g` : '',
    p.tdeeFormula ? `公式估 TDEE ${p.tdeeFormula} kcal`
      + (!p.activity && isNum(p.activityFactor) ? `（活動係數 ${num(p.activityFactor, 3)}）` : '') : '',
  ].filter(Boolean);
  const stage = blocked ? [] : [
    p.goalBodyFatPct ? `體脂 ${num(p.goalBodyFatPct)}%` : '',
    p.goalWeightKg ? `體重 ${num(p.goalWeightKg)} kg` : '',
  ].filter(Boolean);
  if (stage.length && p.goalDate) stage.push(`希望在 ${p.goalDate} 前達到`);
  else if (stage.length && isNum(p.goalWeeks)) stage.push(`期程 ${num(p.goalWeeks, 0)} 週`);
  const rate = targets.length ? '達成率、' : '';
  const muscle = rangeOf('muscleKg', p, latestGym, lastDate);
  const ecw = rangeOf('ecwRatio', p, latestGym, lastDate);
  const ecwHigh = ecw && ecw.max !== null && isNum(latestGym.ecwRatio) && latestGym.ecwRatio > ecw.max;
  const kcalWord = goal === 'gain' ? '熱量是不是吃得不夠' : '熱量是不是壓得太低';

  const lines = [
    `你是我的${{ cut: '減脂', gain: '增肌', keep: '健康管理' }[goal]}教練兼數據分析師。以下是我這段期間的全部實測資料，請做一份期間分析報告。`,
    '',
    '## 我是誰',
    `- 年齡 ${age === null ? '未提供' : `${age} 歲`}，性別 ${{ male: '男性', female: '女性' }[p.sex] || '未提供'}，` +
      `身高 ${isNum(p.heightCm) ? `${num(p.heightCm)} cm` : '未提供'}`,
    `- 目標方向：${p.goal ? { cut: '減脂', gain: '增肌', keep: '維持' }[goal] : '沒有設定，請不要自己假設我要減重'}${p.goal && blocked ? '，請不要建議我減重' : ''}`,
    targets.length ? `- ${targets.join('、')}` : '- 我沒有設每日目標，請不要自己補一個，也不要算達成率',
    ...(stage.length ? [`- 階段目標：${stage.join('、')}`] : []),
    ...(latestGym.date ? [
      `- 最近一次專業機台量測（${latestGym.date}）：體重 ${num(latestGym.weightKg)} kg、` +
      `體脂率 ${num(latestGym.bodyFatPct)}%、肌肉量 ${num(latestGym.muscleKg)} kg、` +
      `除脂體重 ${num(latestGym.ffmKg)} kg、BMR ${num(latestGym.bmrKcal, 0)} kcal、` +
      `細胞外液比例 ${num(latestGym.ecwRatio)}%`] : ['- 還沒有專業機台的量測']),
    '',
    '## 讀這份資料前必須知道的三件事',
    '',
    '1. **掉肌肉要優先講。** ' + (isNum(latestGym.muscleKg)
      ? `我的肌肉量是 ${num(latestGym.muscleKg)} kg${muscle && muscle.min !== null ? `，理想範圍的下緣是 ${muscle.min} kg` : ''}。` : ''),
    `   請據此判斷我的${kcalWord}：只要專業機台的量測顯示肌肉量或除脂體重在下降，`,
    '   不管體重走勢多漂亮都要發警告，並直接告訴我熱量要往上調幾 kcal、蛋白質要加幾克。',
    '',
    '2. **看移動平均，不要看單日。**' + (ecwHigh
      ? ` 我的細胞外液比例 ${num(latestGym.ecwRatio)}%，高於參考上限 ${ecw.max}%，單日體重波動可能比較大。` : ''),
    '   任何關於體重趨勢的判斷都請用 7 日移動平均或線性回歸，不要拿某兩天的單日數字相減下結論。',
    '   看到單日跳動先想到水分、鈉、經期、便祕，不要當成脂肪變化。',
    '',
    '3. **不同量測機器的數字不可以混在一起比較。** 它們有系統性偏差：',
    `   - 「${machineName(p, main)}」是**基準**，看絕對值與目標達成`,
    ...machines.slice(1).map((m) => `   - 「${m.name}」看**趨勢斜率**，不看絕對值`),
    '   請把每一台當成獨立的數列算，禁止把不同機器的數值放進同一條趨勢線，也不要互相換算補值。',
    '',
    '## 每日攝取與活動',
    '',
    '| 日期 | 熱量 | 蛋白 | 脂肪 | 碳水 | 鈉 mg | 纖維 g | 糖 g | 水 | 有氧 | 重訓 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];

  for (const d of dayList) {
    const t = sumDay(d);
    lines.push(`| ${d.date} | ${Math.round(t.kcal)} | ${num(t.protein)} | ${num(t.fat)} | ` +
      `${num(t.carb)} | ${extra(t.sodium, 0)} | ${extra(t.fiber)} | ${extra(t.sugar)} | ${nz(d.waterMl)} | ` +
      `${isNum(d.cardioKcal) ? d.cardioKcal : 0} | ${d.didResistance ? '有' : '無'} |`);
  }
  if (!dayList.length) lines.push('| （這段期間沒有任何飲食紀錄） | | | | | | | | | | |');
  else lines.push('', '鈉、纖維、糖不是每樣食物都有資料，「沒填」是沒有資料、不是 0，有數字的那幾天實際也可能更高。糖是標示上的總糖。');

  // 範圍看這份報告實際有資料的第一天到最後一天：沒記食物但有量體重的那幾天也要算。
  const seen = dayList.map((d) => d.date).concat(metricList.map((m) => m.date)).sort();
  const marked = includePeriod && seen.length ? periodSpans(p, dayList, todayIsoDate(), seen[0], seen[seen.length - 1]) : [];
  if (marked.length) lines.push('', `這幾天是生理期：${marked.join('、')}。體重可能因為水分偏高，看趨勢時請把這幾天分開看。`);

  machines.forEach((m, n) => {
    lines.push('', `## 身體量測 · ${m.name}（${n ? '看趨勢斜率，不要跟其他機器混算' : '基準，看絕對值'}）`, '',
      '| 日期 | 體重 | 體脂率 | 肌肉量 | 骨骼肌 | 除脂體重 | BMR | 內臟脂肪 | 細胞外液 | 腰 | 臀 |',
      '|---|---|---|---|---|---|---|---|---|---|---|');
    for (const x of m.rows) lines.push(metricRow(x));
    if (!m.rows.length) lines.push('| （這段期間沒有量測） | | | | | | | | | | |');
  });

  // 腰和臀已經在表裡，其他有量的部位另外列。
  const parts = PARTS.slice(2, 5).concat(usedParts(p, metricList));
  const girthLines = metricList.map((m) => [m, parts.filter((x) => girthOf(m, x.key) !== null)]).filter(([, l]) => l.length)
    .map(([m, l]) => `- ${m.date}：${l.map((x) => `${x.label} ${num(girthOf(m, x.key))}`).join('、')}`);
  if (girthLines.length) lines.push('', '## 其他圍度（公分）', '', ...girthLines);

  lines.push('', '## 實測 TDEE（我的程式算的，公式：平均攝取 − 體重變化 kg × 7700 ÷ 兩次量測相隔天數）', '');
  if (measuredTdee && isNum(measuredTdee.tdee)) {
    lines.push(`- 實測 TDEE ${Math.round(measuredTdee.tdee)} kcal`,
      `- 兩次量測相隔 ${measuredTdee.daysUsed} 天，期間體重變化 ${num(measuredTdee.weightDeltaKg, 2)} kg，` +
      `平均攝取 ${Math.round(nz(measuredTdee.avgIntake))} kcal`,
      ...(p.tdeeFormula
        ? [`- 對照公式估值 ${p.tdeeFormula} kcal，差距 ${Math.round(measuredTdee.tdee - p.tdeeFormula)} kcal`] : []));
  } else {
    lines.push('- 資料不足 7 天，還算不出實測值。' + (p.tdeeFormula
      ? '請在報告裡說明「目前只能用公式估值」，不要假裝算得出來。' : '請在報告裡照實說，不要自己估一個。'));
  }

  lines.push('',
    '## 請你回報的項目',
    '',
    '以下 12 項，**資料夠就回、資料不夠就明說哪一項缺什麼資料**，不要憑印象補洞：',
    '',
    '1. **實測 TDEE**：用 14 天滾動回歸重算一次，並指出有沒有代謝適應（實測值一路往下掉）。',
    ...GOAL_ITEMS[goal],
    '4. **體組成改善**：請優先看圍度與體脂率，不要只看體重數字。體重不動但腰圍在減，也是進步。',
    '5. **食物層級歸因**：這段期間熱量前五名的食物，以及蛋白質 CP 值排行（蛋白 g 除以 kcal）。',
    p.proteinTargetG
      ? '6. **蛋白缺口補法**：用我實際吃過的食物算，「再加 X 克 Y 就補滿目標，多 Z kcal」。'
      : '6. **蛋白質來源**：我沒有設蛋白目標，請只列出平均吃了多少、主要來自哪幾樣食物。',
    '7. **平日與週末落差**：攝取、' + rate + '體重走勢各差多少。',
    '8. **滯後相關**：前一天高鈉或高碳水對隔天體重的影響，以及喝水量與體重波動的關係。',
    stage.length
      ? '9. **預測**：照目前速率幾週到目標；要在特定日期前達標，熱量要調到多少。'
      : '9. **預測**：我沒有設階段目標，請只講照目前速率，四週後大概會在哪裡。',
    '10. **區間不要單點**：任何估算值請給區間並標明哪部分是估的。',
    '11. **本週回顧**：一頁，含這段期間攝取、' + rate + '體重趨勢、圍度變化，以及**下週要改的一件事**（只給一件）。',
    '12. **肌肉流失預警**：見上面第 1 點。肌肉量或除脂體重只要往下，就算體重走勢漂亮也要發警告。',
    '',
    '## 回覆格式',
    '',
    '用繁體中文、純文字或 Markdown 回我，分節寫，每一項結論後面附上你用到的數字。',
    '**這份報告不要回 JSON**（JSON 格式是我另一個「照片估熱量」功能在用的）。',
    '算不出來或資料不足的項目請直接寫「資料不足」，不要推測補洞。',
    '',
    '## 最後請附一段「圖片摘要」（格式固定，不要改）',
    '',
    '我會把這份報告整理成一張圖存檔，圖上只放得下四句話，所以請在**整份報告的最後**',
    '照下面這個格式再寫一次最重要的四句——標題與破折號一個字都不要改，我的程式是照字面找它的：',
    '',
    '```',
    SUMMARY_HEADING,
    '- 觀察一：（40 字以內，這段期間最值得注意的一件事，要帶數字）',
    '- 觀察二：（40 字以內）',
    '- 觀察三：（40 字以內）',
    '- 下週要改的一件事：（40 字以內，只給一件，要具體到數字或動作）',
    '```',
    '',
    '這四句是從上面那十二項裡挑出來的結論，不是另外想的；挑不出三條觀察就寫幾條算幾條，不要湊數。',
  );

  return lines.join('\n');
}

// 圖片摘要那一段的標題。提示詞與解析器共用同一個字串常數——
// 分開寫兩次的話，改了提示詞而忘了改解析器，圖上的分析區就會默默變成空的，
// 而且不會有任何錯誤訊息（是「找不到就當沒有」的那種壞法）。
export const SUMMARY_HEADING = '### 圖片摘要';

// 從模型回的散文裡撈出那四句。撈不到就回 null——呼叫端要把「沒有摘要」畫成
// 一行說明，而不是畫成空白的一塊。
//
// 刻意寫得寬鬆：標題前後多幾個井號、項目符號用星號、冒號打成半形、
// 「觀察一」寫成「觀察 1.」，這些都還算數。真正要求的只有「標題找得到」
// 以及「下面是幾行列點」。模型偶爾不照格式是常態，不是例外。
export function parseReportHighlights(reportText) {
  const src = String(reportText || '');
  if (!src) return null;
  const lines = src.split('\n');
  let at = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].indexOf('圖片摘要') >= 0) { at = i; break; }
  }
  if (at < 0) return null;

  const points = [];
  let oneThing = '';
  let blanks = 0;
  for (let i = at + 1; i < lines.length; i += 1) {
    const raw = lines[i].trim();
    if (!raw || raw === '```') {
      blanks += 1;
      // 連著兩個空行就當這一段結束了。只有一個空行還算同一段（模型愛在列點間空行）。
      if (blanks >= 2 && (points.length || oneThing)) break;
      continue;
    }
    if (raw.charAt(0) === '#') break;
    const item = stripBullet(raw);
    if (!item) continue;
    blanks = 0;
    if (item.label.indexOf('下週') >= 0 || item.label.indexOf('下周') >= 0) {
      if (!oneThing) oneThing = item.body;
    } else if (points.length < 3) {
      points.push(item.body);
    }
    if (points.length >= 3 && oneThing) break;
  }

  if (!points.length && !oneThing) return null;
  return { points, oneThing };
}

// 「- 觀察一：吃得不夠」→ { label: '觀察一', body: '吃得不夠' }
// 沒有標籤的純列點也收，body 就是整行。
function stripBullet(raw) {
  let s = raw;
  const bullet = /^([-*＊·•]|\d+[.)、])\s*/;
  if (!bullet.test(s)) return null;
  s = s.replace(bullet, '').trim();
  if (!s) return null;
  const cut = s.search(/[：:]/);
  if (cut > 0 && cut <= 14) {
    return { label: s.slice(0, cut), body: s.slice(cut + 1).trim() || s };
  }
  return { label: '', body: s };
}

function metricRow(x) {
  return `| ${x.date} | ${num(x.weightKg)} | ${num(x.bodyFatPct)} | ${num(x.muscleKg)} | ` +
    `${num(x.smmKg)} | ${num(x.ffmKg)} | ${num(x.bmrKcal, 0)} | ${num(x.visceral, 0)} | ` +
    `${num(x.ecwRatio)} | ${num(x.waistCm)} | ${num(x.hipCm)} |`;
}

const extra = (v, digits) => (isNum(v) ? num(v, digits) : '沒填');

function sumDay(day) {
  const out = { kcal: 0, protein: 0, fat: 0, carb: 0, sodium: null, fiber: null, sugar: null };
  const meals = (day && day.meals) || {};
  for (const key of MEAL_KEYS) {
    for (const it of meals[key] || []) {
      out.kcal += nz(it.kcal);
      out.protein += nz(it.protein);
      out.fat += nz(it.fat);
      out.carb += nz(it.carb);
      for (const k of Object.keys(EXTRA_RANGE)) if (isNum(it[k])) out[k] = nz(out[k]) + it[k];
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
export function matchBrace(s, open) {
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

  // 2026-12-10 分流：營養標示（food_label）的頂層欄位與營養值形狀都不一樣，
  // 不可以偷用 meal_estimate 那條路。下面 meal_estimate 的判斷式一行不動——
  // 這是在前面加一層，不是改寫原本的。
  if (isFoodLabelReply(payload)) return validateFoodLabel(payload);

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

  const extras = readExtras(item, at, errors);
  if (extras.bad) bad = true;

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
    ...extras.out,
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
    ...extrasOf(it),
    source: 'ai',
    addedAt,
  }));
}

function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'ai-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/* ---------- 營養標示匯入（food_label）---------- */

// 頂層只有這三個；多一個就列進 errors（跟 meal_estimate 同樣的紀律，但清單不同）。
const FOOD_TOP_FIELDS = ['type', 'items', 'notes'];

// 一欄營養值要有的四個數字。鈉是可有可無的第五個。
const COLUMN_FIELDS = ['kcal', 'protein', 'fat', 'carb'];
const COLUMN_RANGE = { kcal: [0, 5000], protein: [0, 300], fat: [0, 300], carb: [0, 600] };
const SERVING_GRAMS_RANGE = [0, 5000];
const SERVINGS_PER_PACK_RANGE = [0, 1000];

// JSON 的欄位名 ↔ Food.basis 的值。順序就是預覽裡兩顆按鈕的順序。
const COLUMN_KEYS = [['per_100g', 'per100g'], ['per_serving', 'perServing']];
const BASES = COLUMN_KEYS.map(x => x[1]);

const FOOD_LABEL_EXAMPLE = {
  type: 'food_label',
  items: [{
    name: '鮪魚飯糰',
    brand: '7-ELEVEN',
    serving_grams: 110,
    serving_label: '個',
    servings_per_pack: 1,
    per_100g: { kcal: 168, protein: 4.5, fat: 2.1, carb: 32.0, sodium: 410, fiber: null, sugar: 2.4 },
    per_serving: { kcal: 185, protein: 5.0, fat: 2.3, carb: 35.2, sodium: 451, fiber: null, sugar: 2.6 },
  }],
  notes: '',
};

// 給「把營養成分表交給 AI」用。沒有參數：標示上有什麼就讀什麼，不需要我這邊的任何上下文。
// 三條子列陷阱是這支提示詞存在的理由——不寫的話 AI 給的脂肪與碳水會系統性偏高。
export function buildFoodLabelPrompt() {
  return [
    '只回一段 JSON，放在 ```json 程式碼框裡，框外一個字都不要寫。',
    '不要開場白（例如「幫您讀取如下」）、不要說明、不要問我問題、不要先給文字版再給 JSON。',
    '',
    '我會給你商品的營養標示（照片或文字）。請照這個結構讀出來，欄位名一字不可改：',
    '',
    '```json',
    JSON.stringify(FOOD_LABEL_EXAMPLE, null, 2),
    '```',
    '',
    '## 子列不可以加進母列（這三條最常錯）',
    '- 「飽和脂肪」「反式脂肪」是**脂肪的子列**，不可以加進 `fat`。`fat` 只取「脂肪」那一列的數字。',
    '- 「糖」是**碳水化合物的子列**，不可以加進 `carb`。`carb` 只取「碳水化合物」那一列的數字。',
    '  「糖」那一列另外填進 `sugar`，「膳食纖維」那一列填進 `fiber`。',
    '- 「每一份量 X 公克」填進 `serving_grams`，「本包裝含 Y 份」填進 `servings_per_pack`。',
    '',
    '## 單位陷阱',
    '- 熱量如果標的是 kJ（千焦），一律換成 kcal 再填：1 kcal = 4.184 kJ。',
    '- 飲料的標示常常是「每 100 毫升」不是每 100 公克。這種**不要填 `per_100g`**，',
    '  只填 `per_serving`，並把 `serving_label` 設成 "ml"、`serving_grams` 設成 null。',
    '',
    '## 其他規則',
    '- 最外層只能有 type、items、notes 三個欄位，多一個我的程式就會擋掉。',
    '- 台灣的標示本來就同時印「每份」與「每 100 公克」兩欄：**兩欄都要填**，',
    '  我的程式會讓我自己選要用哪一欄，所以不要幫我挑，也不要自己換算補另一欄。',
    '- 標示上真的沒有那一欄，就把整個 `per_100g`（或 `per_serving`）填 null，不要填 0。',
    '- 數字就是數字：不要帶單位、不要寫成 "32-35" 這種區間字串。',
    '- `sodium` 單位毫克（mg），`fiber` 與 `sugar` 單位公克；標示沒印就填 null，不要填 0。`brand` 看不出來就填 null。',
    '- 一張照片裡有好幾個商品就一樣一筆，全部放在 `items` 陣列裡。',
    '- 範圍：kcal 0–5000、protein 0–300、fat 0–300、carb 0–600、sodium 0–20000、fiber 0–200、sugar 0–600、',
    '  serving_grams 0–5000、servings_per_pack 0–1000。',
    '- `notes` 一兩句：標示上哪個數字模糊看不清、或你做過什麼單位換算。',
    '',
    '## 錯誤示範（這樣我的程式會整筆擋掉）',
    '```json',
    JSON.stringify({ name: '鮪魚飯糰', kcal: 185, protein: 5 }),
    '```',
    '營養值直接放在最外層、沒有分成 `per_100g` 與 `per_serving` 兩欄，就是錯的。',
  ].join('\n');
}

// 這份回覆該不該走營養標示那條路。分流的依據是 type，但 AI 把 type 打錯是常態
// （coerceEnvelope 整支就是為此而存在），所以 type 不對時再看形狀：兩欄營養值
// 是營養標示獨有的。meal_estimate 永遠優先，它那條路的行為一個字都不受影響。
export function isFoodLabelReply(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (payload.type === 'meal_estimate') return false;
  if (payload.type === 'food_label') return true;
  return Array.isArray(payload.items) && payload.items.some(
    it => it && typeof it === 'object' && ('per_100g' in it || 'per_serving' in it));
}

// validatePayload 在 isFoodLabelReply 為真時分流到這裡。回傳形狀與 meal_estimate 那條路一致。
function validateFoodLabel(payload) {
  const errors = [];

  const extra = Object.keys(payload).filter(k => !FOOD_TOP_FIELDS.includes(k));
  if (extra.length) {
    errors.push(`出現契約以外的頂層欄位：${extra.join('、')}（只允許 ${FOOD_TOP_FIELDS.join('、')}）`);
  }

  if (payload.type !== 'food_label') {
    errors.push(`type 必須是 "food_label"，實際是 ${show(payload.type)}`);
  }

  const items = [];
  if (!Array.isArray(payload.items)) {
    errors.push(`items 必須是陣列，實際是 ${show(payload.items)}`);
  } else if (payload.items.length < 1) {
    errors.push('items 至少要有 1 筆，實際是空陣列。');
  } else {
    payload.items.forEach((item, i) => {
      const normalized = validateFoodItem(item, i, errors);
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
      type: 'food_label',
      items,
      notes: typeof payload.notes === 'string' ? payload.notes : '',
    },
  };
}

function validateFoodItem(item, i, errors) {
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
  if (item.brand != null && typeof item.brand !== 'string') {
    errors.push(`${at}.brand 必須是字串或 null，實際是 ${show(item.brand)}`);
    bad = true;
  }
  if (item.serving_label != null && typeof item.serving_label !== 'string') {
    errors.push(`${at}.serving_label 必須是字串或 null，實際是 ${show(item.serving_label)}`);
    bad = true;
  }
  if (!inOptionalRange(item.serving_grams, SERVING_GRAMS_RANGE, `${at}.serving_grams`, errors)) bad = true;
  if (!inOptionalRange(item.servings_per_pack, SERVINGS_PER_PACK_RANGE, `${at}.servings_per_pack`, errors)) bad = true;

  // 兩欄各自驗。給了但不完整＝擋下（AI 讀錯一半比沒讀到更危險），沒給就是沒那一欄。
  const cols = {};
  for (const [field, basis] of COLUMN_KEYS) {
    if (item[field] == null) continue;
    const got = validateColumn(item[field], `${at}.${field}`, errors);
    if (got) cols[basis] = got;
    else bad = true;
  }

  // 哪些 basis 選得了，是資料算出來的，不是畫面上判斷的。預覽直接讀這一欄決定要停用哪顆。
  const allowedBases = BASES.filter(b => cols[b]);
  if (!allowedBases.length) {
    errors.push(`${at} 的 per_100g 與 per_serving 至少要有一組完整的 ${COLUMN_FIELDS.join('、')}。`);
    bad = true;
  }

  if (bad) return null;

  return {
    name: item.name.trim(),
    brand: typeof item.brand === 'string' && item.brand.trim() ? item.brand.trim() : null,
    serving_label: typeof item.serving_label === 'string' && item.serving_label.trim()
      ? item.serving_label.trim() : null,
    serving_grams: isNum(item.serving_grams) ? item.serving_grams : null,
    servings_per_pack: isNum(item.servings_per_pack) ? item.servings_per_pack : null,
    per_100g: cols.per100g || null,
    per_serving: cols.perServing || null,
    allowedBases,
  };
}

function validateColumn(col, at, errors) {
  if (!col || typeof col !== 'object' || Array.isArray(col)) {
    errors.push(`${at} 必須是物件或 null，實際是 ${show(col)}`);
    return null;
  }

  let bad = false;
  const out = {};
  for (const field of COLUMN_FIELDS) {
    const v = col[field];
    if (!isNum(v)) {
      errors.push(`${at}.${field} 不是數字，實際是 ${show(v)}`);
      bad = true;
      continue;
    }
    const [lo, hi] = COLUMN_RANGE[field];
    if (v < lo || v > hi) {
      errors.push(`${at}.${field} 超出 ${lo} 到 ${hi} 的範圍，實際是 ${v}`);
      bad = true;
      continue;
    }
    out[field] = v;
  }

  const extras = readExtras(col, at, errors);
  if (extras.bad) bad = true;
  Object.assign(out, extras.out);

  return bad ? null : out;
}

function inOptionalRange(v, range, at, errors) {
  if (v == null) return true;
  if (!isNum(v)) {
    errors.push(`${at} 必須是 null 或數字，實際是 ${show(v)}`);
    return false;
  }
  if (v < range[0] || v > range[1]) {
    errors.push(`${at} 超出 ${range[0]} 到 ${range[1]} 的範圍，實際是 ${v}`);
    return false;
  }
  return true;
}

// 同名比對用的鍵。trim、小寫，全形半形不處理（契約 §2.5）。
// 正規化搬去 schema.js 了（今天頁的「加入食物庫」要問同一件事）。
// 這裡留一個名字是因為本檔有五處在用它，改名的 diff 會蓋掉真正的改動。
const foodKey = foodIdentityKey;

/* ---------- 轉成 Food ---------- */

// 估算回來的那幾筆 → 食物庫。這條路跟營養標示那條（payloadToFoods）刻意不合併：
// 標示是廠商印在包裝上的權威數字，撞到同名直接覆蓋是對的；估算是 AI 猜的，
// **不可以**覆蓋她以前核對過的那一筆（2026-12-16 Tess 裁決 C：撞名就擋下來、
// 不覆蓋也不重複，讓她自己去食物庫決定）。
//
// picks 是 { [index]: 'per100g' | 'perServing' }，沒有那個 key＝這一筆不存。
// 回 { ok, foods, blocked, errors }：blocked 是「已經在食物庫裡」的名字，
// 它不是錯誤，是要原樣講給她聽的一句話。
export function estimateFoodsPlan(payload, picks, existingFoods) {
  const items = (payload && payload.items) || [];
  const sel = picks || {};
  const errors = [];
  const blocked = [];
  const foods = [];

  const have = new Set();
  for (const f of Array.isArray(existingFoods) ? existingFoods : []) {
    if (f && typeof f.name === 'string') have.add(foodKey(f));
  }

  const chosen = items
    .map((it, i) => [it, i])
    .filter(([, i]) => sel[i] === 'per100g' || sel[i] === 'perServing');

  if (!chosen.length) errors.push('一筆都沒勾，沒有東西要存進食物庫。');

  for (const [it, i] of chosen) {
    const at = `第 ${i + 1} 筆（${(it && it.name) || '沒有名字'}）`;
    if (have.has(foodKey(it))) {
      blocked.push(String(it.name || '').trim());
      continue;
    }
    try {
      // grams 是「算這些營養素時用的那個重量」（提示詞裡那條規則），所以
      // 它就是 foodFromPortion 要的 amount。往返不變量由 nutrition.js 那邊保證。
      foods.push(foodFromPortion({
        name: it.name,
        amount: it.grams,
        unit: 'g',
        kcal: it.kcal,
        protein: it.protein,
        fat: it.fat,
        carb: it.carb,
        ...extrasOf(it),
        source: 'ai',
      }, { basis: sel[i] }));
    } catch (err) {
      // 目前只有一種：grams 不是大於 0 的數字。validatePayload 擋得掉 0 以外的形狀，
      // 但 grams 可以合法地是 0（範圍是 0–5000），而 0 會除出 Infinity。
      errors.push(`${at} ${err && err.message ? err.message : String(err)}`);
    }
  }

  return { ok: errors.length === 0 && foods.length > 0, foods, blocked, errors };
}


// 吃 validateFoodLabel 回的 normalized。choices 是 { [index]: 'per100g' | 'perServing' }，
// 來自預覽裡每筆的選擇。existingFoods 是 store.listFoods() 的結果，用來做同名合併——
// 這一層是純的，所以 store 由呼叫端讀好傳進來。
//
// 回傳 { ok:true, foods } 或 { ok:false, errors }。選了某個 basis 而那一欄是 null
// 一律擋下，**不會**拿另一欄換算回來：標示上兩欄的數字是廠商各自四捨五入的，
// 換算會造出一個標示上根本不存在的數字。
export function payloadToFoods(payload, choices, existingFoods) {
  const items = (payload && payload.items) || [];
  const picks = choices || {};
  const byKey = new Map();
  for (const f of Array.isArray(existingFoods) ? existingFoods : []) {
    if (!f || typeof f.name !== 'string') continue;
    // 食物庫裡本來就可能有兩筆同名的（這個功能之前沒有合併這一步）。
    // listFoods 依 useCount 遞減排序，所以留第一筆＝留吃得最兇的那筆，
    // 分層依據才不會被丟掉。後面撞到的同名一律不覆蓋。
    const key = foodKey(f);
    if (!byKey.has(key)) byKey.set(key, f);
  }

  const errors = [];
  const foods = [];

  if (!items.length) errors.push('沒有任何要寫入的食物。');

  items.forEach((it, i) => {
    const at = `第 ${i + 1} 筆（${(it && it.name) || '沒有名字'}）`;
    const basis = picks[i] === 'per100g' || picks[i] === 'perServing' ? picks[i] : null;
    if (!basis) {
      errors.push(`${at} 還沒選單位：請選「每 100 公克」或「每份」。`);
      return;
    }

    const colLabel = basis === 'per100g' ? '每 100 公克' : '每份';
    const col = basis === 'per100g' ? (it && it.per_100g) : (it && it.per_serving);
    if (!col || typeof col !== 'object' || !COLUMN_FIELDS.every(k => isNum(col[k]))) {
      errors.push(`${at} 選了「${colLabel}」，但標示上沒有${colLabel}那一欄。` +
        '不會拿另一欄換算回來——兩欄的數字是廠商各自四捨五入的，換算會造出標示上不存在的數字。');
      return;
    }

    const hit = byKey.get(foodKey(it));
    const label = typeof it.serving_label === 'string' && it.serving_label.trim()
      ? it.serving_label.trim() : null;

    const food = {
      name: String(it.name).trim(),
      brand: typeof it.brand === 'string' && it.brand.trim() ? it.brand.trim() : null,
      basis,
      // perServing 的東西沒有份量名稱就顯示不出來（契約 §1 說必填），退路是「份」。
      servingLabel: basis === 'perServing' ? (label || '份') : label,
      servingGrams: isNum(it.serving_grams) ? it.serving_grams : null,
      kcal: col.kcal,
      protein: col.protein,
      fat: col.fat,
      carb: col.carb,
      ...extrasOf(col),
      defaultAmount: basis === 'perServing' ? 1 : 100,
      defaultUnit: basis === 'perServing' ? 'serving' : 'g',
      source: 'label',
      // 撞到同名就把既有的次數與「最後一次吃到」帶回去。歸零的話
      // splitFoodsByUse 會把常吃的東西重新歸到「很少吃」（契約 §2.5）。
      useCount: hit && Number.isFinite(hit.useCount) ? hit.useCount : 0,
      lastUsedAt: hit && typeof hit.lastUsedAt === 'string' ? hit.lastUsedAt : null,
    };
    if (hit && hit.id) food.id = hit.id;
    foods.push(food);
  });

  if (errors.length) return { ok: false, errors };
  return { ok: true, foods };
}

/* ---------- 走 API 那條路（S3）：全部純函式，不碰 DOM、不碰 SDK ---------- */

// 沒有 Firebase app 可用時用這個當 code，分類器才分得出是哪一種失敗。
// getAI 的選項。放在這裡而不是寫死在畫面那支裡，是為了測得到——
// 這一個布林值決定 app 能不能用，而它錯的時候「看起來」像登記出了問題。
//
// 2026-12-11 實測（同一支探針、同一把 debug token，唯一變因就是這個值）：
//   true  → Gemini 正常回覆
//   false → 401 Firebase App Check token is invalid
// 這個專案的 AI Logic 強制要求**單次使用**（replay protection）的 App Check 權杖，
// 一般權杖會被判無效。SDK 的差別是 getLimitedUseToken() 與 getToken()。
export const AI_OPTIONS = { useLimitedUseAppCheckTokens: true };

export const NO_APP_CODE = 'slim/no-firebase-app';

export const AI_MODELS = [
  'gemini-4-hydrogen',   // 規格 §4.2c 選定的主力，官方 get-started 範例用的就是它
  'gemini-helium',       // 2026-12-18 發布，定位與 hydrogen 同級（當時規格書還沒收錄）
  'gemini-3.8-flash',    // 前一代 Flash，規格 §4.2c 本來就指定的備援
  'gemini-3.5-flash-lite', // 最後一顆：輕量、品質最低，但有答案勝過沒答案
];

// 單次請求總大小上限 20MB（規格 §4.5）。
// 那頁講的「圖片會被縮到最大 3072×3072」是 **Google 後端**的處理，不是這邊做的事——
// 上傳那段頻寬還是手機這端在付，所以送出前自己先縮一次（image-shrink.js）。
export const MAX_INLINE_BYTES = 20 * 1024 * 1024;

// 餐點估算的 responseSchema。欄位名就是 validateItem／validatePayload 認的那幾個，
// 一字不差——兩邊都照契約 §7.1 抄，對不起來就是這裡寫錯了。
//
// 這支只管**形狀**（欄位在不在、是不是數字）。範圍（脂肪 0–300、kcal 0–5000…）
// 一律還是 validatePayload 在擋：responseSchema 攔不住「脂肪 900 公克」。
//
// `meal` 與 `confidence` 刻意用 Schema.string 而不是 Schema.enumString，
// 把合法值寫進 description 裡：SDK 的 enumString 只加 `enum`、不加 `format: "enum"`，
// 而後端吃不吃這形狀**我沒打過、未實測**，為此換一個看不懂的 400 不值得。
// 這兩個欄位本來就有人把關——`meal` 會被 coerceEnvelope 用畫面上選的那個蓋掉，
// `confidence` 不在三選一裡 validateItem 就擋。
export function mealEstimateResponseSchema(Schema) {
  const g = (description) => Schema.number({ description });

  return Schema.object({
    description: '一張餐點照片估出來的結果。',
    properties: {
      type: Schema.string({ description: '固定字串 meal_estimate。' }),
      date: Schema.string({ description: '這一餐記在哪一天，YYYY-MM-DD。照提示詞給的那個填。' }),
      meal: Schema.string({
        description: `記在哪一餐，只能是 ${MEAL_KEYS.join('、')} 其中之一。照提示詞給的那個填。`,
      }),
      items: Schema.array({
        description: '照片裡的菜色**一樣一筆**。便當要拆成白飯、主菜、每一樣配菜，不可以只給一個合計。',
        items: Schema.object({
          properties: {
            name: Schema.string({ description: '這一樣菜叫什麼。' }),
            grams: g('這一樣的重量，公克。'),
            kcal: g('這一樣的熱量 kcal，取你估的中位數。'),
            kcal_low: g('熱量區間下界，必須小於或等於 kcal。'),
            kcal_high: g('熱量區間上界，必須大於或等於 kcal。'),
            protein: g('蛋白質公克，這一項請抓準。'),
            fat: g('脂肪公克。'),
            carb: g('碳水化合物公克。'),
            sodium: Schema.number({ description: '鈉，毫克。估不出來就填 null。', nullable: true }),
            fiber: Schema.number({ description: '膳食纖維公克。估不出來就填 null。', nullable: true }),
            sugar: Schema.number({ description: '總糖公克。估不出來就填 null。', nullable: true }),
            confidence: Schema.string({
              description: `你對這一筆份量的把握，只能是 ${CONFIDENCES.join('、')} 其中之一。`,
            }),
          },
        }),
      }),
      notes: Schema.string({
        description: '一兩句：哪幾樣的份量你最沒把握，以及這一餐對我今天剩下的額度有什麼影響。',
      }),
    },
  });
}

// responseSchema 的欄位名就是 validateFoodLabel 認的那幾個，一字不差——
// 兩邊都照契約 §7 抄，對不起來就是這裡寫錯了。
// Schema 由呼叫端注入（執行期是 firebase-ai.js 那一顆），所以這支測得起來。
// 13.2.0 的 ObjectSchema.toJSON 實測語意：properties 裡沒列進 optionalProperties 的
// 全部變成 required ⇒ 這裡一個 optional 都不給，標示上沒有的那一欄要 AI 明寫 null。
export function foodLabelResponseSchema(Schema) {
  const column = (desc) => Schema.object({
    description: desc,
    nullable: true,
    properties: {
      kcal: Schema.number({ description: '熱量 kcal。標示印的是 kJ 就除以 4.184 再填。' }),
      protein: Schema.number({ description: '蛋白質公克。' }),
      fat: Schema.number({ description: '只取「脂肪」那一列。飽和脂肪與反式脂肪是子列，不可以加進來。' }),
      carb: Schema.number({ description: '只取「碳水化合物」那一列。糖是子列，不可以加進來。' }),
      sodium: Schema.number({ description: '鈉，毫克。標示沒印就填 null。', nullable: true }),
      fiber: Schema.number({ description: '「膳食纖維」那一列，公克。標示沒印就填 null。', nullable: true }),
      sugar: Schema.number({ description: '「糖」那一列，公克。標示沒印就填 null。', nullable: true }),
    },
  });

  return Schema.object({
    description: '一張營養標示讀出來的結果。',
    properties: {
      type: Schema.string({ description: '固定字串 food_label。' }),
      items: Schema.array({
        description: '一個商品一筆。一張照片裡有好幾個商品就給好幾筆。',
        items: Schema.object({
          properties: {
            name: Schema.string({ description: '商品名稱。' }),
            brand: Schema.string({ description: '品牌。看不出來就填 null。', nullable: true }),
            serving_grams: Schema.number({ description: '「每一份量 X 公克」的 X。飲料標每 100 毫升的填 null。', nullable: true }),
            serving_label: Schema.string({ description: '一份叫什麼，例如「個」「包」「ml」。', nullable: true }),
            servings_per_pack: Schema.number({ description: '「本包裝含 Y 份」的 Y。', nullable: true }),
            per_100g: column('每 100 公克那一欄。標示上沒有就整個填 null，不要自己換算。'),
            per_serving: column('每份那一欄。標示上沒有就整個填 null，不要自己換算。'),
          },
        }),
      }),
      notes: Schema.string({ description: '一兩句：哪個數字模糊看不清、或你做過什麼單位換算。沒有就空字串。' }),
    },
  });
}

// FileReader 給的 data URL 切成 Gemini 要的 inlineData。切不開回 null，
// 由呼叫端擋下——不要送一包形狀不對的東西上去換一個看不懂的 400。
export function dataUrlToInline(dataUrl) {
  const m = /^data:([^;,]+);base64,([A-Za-z0-9+/=]*)$/.exec(String(dataUrl == null ? '' : dataUrl));
  if (!m || !m[2]) return null;
  return { inlineData: { mimeType: m[1], data: m[2] } };
}

// base64 還原成原始位元組數。用長度換算，不解碼。
function base64Bytes(b64) {
  const s = String(b64 || '');
  const pad = s.endsWith('==') ? 2 : (s.endsWith('=') ? 1 : 0);
  return Math.max(0, Math.floor(s.length * 3 / 4) - pad);
}

// 這一次總共要送出多少位元組。擋上限與「斷線時告訴她送了多大」共用同一個量法。
export function inlineBytes(parts) {
  const list = Array.isArray(parts) ? parts : [];
  return list.reduce(
    (n, p) => n + base64Bytes(p && p.inlineData && p.inlineData.data), 0);
}

// 超過上限要在送出前就講。回 null 代表可以送。
export function inlineBudgetError(parts, limitBytes) {
  const bytes = inlineBytes(parts);
  if (bytes <= limitBytes) return null;
  const mb = v => (v / 1048576).toFixed(1);
  return `照片總共 ${mb(bytes)}MB，超過一次能送的 ${mb(limitBytes)}MB。先刪掉一張，或改用拍小一點的。`;
}

// AI 打不通的時候要講得出「她現在能做什麼」。分這幾種是因為每一種對應不同的動作，
// 其餘一律歸到最後一條——分再細她也只能改用貼的。
// 錯誤形狀照 13.2.0 實測：AIError 有 .code（例 fetch-error），HTTP 狀態在
// .customErrorData.status。
const FALLBACK_TAIL = '你還可以用下面那條路：複製提示詞、貼到別的 AI，再把它回的 JSON 貼回來。';

// 斷線與逾時唯一有用的線索就是「送了多大、等了多久」。量不到就整句不提——
// 寧可少講一句，也不要讓她看到 NaN。
function sentNote(err) {
  const mb = Number(err && err.sentBytes);
  return Number.isFinite(mb) && mb > 0 ? `這次要送 ${(mb / 1048576).toFixed(1)}MB，` : '';
}

// 自動重試過就要講。不講的話她看到的是「等了 178 秒」，而她實際上站在那裡等了六分鐘
// ——那個落差會讓她以為是畫面卡住，而不是 Google 真的塞車。
function retryNote(err) {
  const n = err && Number(err.attempts);
  if (!Number.isFinite(n) || n <= 1) return '';
  return `（已經自動換過模型再送，總共送了 ${n} 次都沒排到。）`;
}

function waitNote(err) {
  const ms = Number(err && err.elapsedMs);
  return Number.isFinite(ms) && ms > 0 ? `（等了 ${Math.round(ms / 1000)} 秒）` : '';
}

// 「再送一次有機會好」的那幾種。判準刻意走 classifyAiError 而不是自己再認一次錯誤形狀：
// 兩套判準一定會漂開，而漂開的那天沒有任何東西會紅——重試會對著一個不該重試的錯誤
// 空轉，或對著排隊的錯誤不重試，兩種都只是「慢」不是「錯」。
//
// 只收排隊類（timeout／429），刻意不收 network：連線在半路斷掉時重送多半照樣斷，
// 只是讓她多等一倍的時間（2026-12-18 Tang 裁決）。denied／no-app／api-off 是設定問題，
// 送一百次都一樣。
export function isQueueError(err) {
  const kind = classifyAiError(err, { online: true }).kind;
  return kind === 'timeout' || kind === 'quota';
}

// 排隊類失敗就「換一顆模型」再送。抽在這裡而不是寫在畫面那支閉包裡，是為了測得到——
// 「重試寫了但沒接上送出那條路」在閉包裡是全綠的（image-shrink.js 的縮圖踩過同一個坑）。
//
// 為什麼換模型而不是對同一顆再求一次（2026-12-21 Tang 裁決）：HAR 證實失敗的是
// `GEMINI_DEVELOPER_OVERLOADED`——塞的是**那一顆模型的共用容量池**，不是她的額度。
// 對同一顆隔五秒再問一次等於再排同一條隊伍，換一顆才是換一條隊伍。
// ⚠️ 官方文件**沒有**任何一句話說某顆模型比較不會過載（2026-12-21 查過 ai.google.dev、
// firebase.google.com、aistudio.google.com，一句都沒有）⇒ 這是個有根據的假設，不是保證。
//
// once 收一個模型名：這個檔決定「第幾次用哪一顆」，怎麼送還是呼叫端的事——
// 這個檔照舊不知道 Gemini 怎麼送。sleep 可注入，所以測試不必真的等五秒。
export async function askWithRetry(once, opts) {
  const o = opts || {};
  const setNote = o.setNote || (() => {});
  const sleep = o.sleep || (ms => new Promise(res => setTimeout(res, ms)));
  // 沒給 models 就是「只有一顆、只送一次」。測試要的鏈由呼叫端明講。
  const models = (o.models && o.models.length) ? o.models : [undefined];
  for (let i = 0; i < models.length; i += 1) {
    try {
      return await once(models[i]);
    } catch (err) {
      // 設定問題（denied／no-app／api-off）與斷線換幾顆模型都一樣，當場擲出去。
      if (!isQueueError(err)) throw err;
      if (i === models.length - 1) {
        // 整條鏈都沒排到。把送了幾次標起來讓文案講得出來，不然她站在那裡等了十分鐘，
        // 看到的卻是「等了 39 秒」這種自打嘴巴的句子。
        if (err && typeof err === 'object') {
          err.attempts = models.length;
          if (models.length > 1) err.retried = true;
        }
        throw err;
      }
      setNote(retryText(o.note, { attempt: i + 2, total: models.length, model: models[i + 1] }));
      await sleep(o.waitMs || 0);
    }
  }
  // models 至少有一格，所以上面的迴圈一定 return 或 throw。走到這裡代表有人把它改壞了。
  throw new Error('askWithRetry: 一次都沒送出');
}

// note 給字串就照用，給函式就讓呼叫端自己拼「第幾次、換哪顆」。
// 畫面那邊要講給她聽的句子不該由這個檔決定。
function retryText(note, info) {
  if (typeof note === 'function') return note(info);
  return note || '';
}

export function classifyAiError(err, opts) {
  const o = opts || {};
  const code = err && err.code ? String(err.code) : '';
  const raw = String((err && err.message) || err || '');
  // customErrorData.status 是正規管道，2026-12-11 實測它確實給得出 401。
  // 從訊息原文撈只是退路：我一開始誤以為它是 undefined（其實是我只認 403、
  // 根本沒走到那個分支），留著當保險，但不要把它當成主要來源。
  const fromData = err && err.customErrorData ? Number(err.customErrorData.status) : NaN;
  const inText = raw.match(/\[\s*(\d{3})\s*\]/);
  const status = Number.isFinite(fromData) ? fromData : (inText ? Number(inText[1]) : NaN);

  if (o.online === false) {
    return { kind: 'offline', text: '現在連不上網路，所以問不到 AI。' + FALLBACK_TAIL };
  }
  if (code === NO_APP_CODE) {
    return {
      kind: 'no-app',
      text: '這台裝置還沒接上 Firebase（沒登入、或設定檔不在），所以不能直接問 AI。' + FALLBACK_TAIL,
    };
  }
  // 401 與 403 都是「門口把你擋下來」。2026-12-11 實測拿到的是 401
  // （訊息原文 "Firebase App Check token is invalid"），不是我原先從原始碼推的 403。
  if (status === 401 || status === 403) {
    return {
      kind: 'denied',
      text: `Google 擋下了這次請求（${status}）：App Check 的權杖不被接受。`
        + '本機開發要把 Console 印出來的 App Check debug token 貼到 Firebase 主控台 → '
        + 'App Check → 應用程式 → slim 那列右邊的三點 → 管理偵錯符記，存檔後重整這一頁；'
        + '正式網域則要確認 reCAPTCHA 的網域設定。' + FALLBACK_TAIL,
    };
  }
  if (status === 429) {
    // 429 有兩種：她按太快，以及 Google 那邊塞車（2026-12-11 實測真的遇到，
    // 原文是 "Gemini Developer API is overloaded"）。只寫第一種會讓她以為是自己的錯。
    return {
      kind: 'quota',
      text: '這次沒排到（429）：可能是按太密集，也可能是 Google 那邊現在太忙。'
        + retryNote(err)
        + '等一兩分鐘再按一次通常就過了。' + FALLBACK_TAIL,
    };
  }
  // 2026-12-16 實測：`Timeout has expired.` 這串**是 SDK 自己擲的**，不是 Google 回的。
  // firebase-ai.js 13.2.0 的 makeRequest 開了一個 180000ms 的 AbortController，
  // 時間到就 abort。所以它的意思是「請求活著，但三分鐘內沒跑完」——
  // 跟 Failed to fetch（連線當場斷掉）是不同階段，給的建議也不一樣：
  // 那邊是「換個訊號」，這邊是「少送一點」，因為撐得住三分鐘的連線不是訊號問題。
  if (/Timeout has expired/i.test(raw) || (err && err.name === 'AbortError')) {
    return {
      kind: 'timeout',
      text: `${sentNote(err)}等了三分鐘還沒回來，Firebase 就自己把這次請求收掉了${waitNote(err)}。`
        + '多半是 Google 那邊現在太忙——2026-12-16 的 HAR 實測：同一批請求有一次'
        + '排了 79 秒才回「Gemini Developer API is overloaded」，另外兩次直接撐滿三分鐘。'
        + '這不是你做錯什麼。' + retryNote(err) + '等個幾分鐘再按一次通常就過了。'
        + '不想等就走下面那條貼的路，那條完全不經過 Google 的排隊。' + FALLBACK_TAIL,
    };
  }
  // 連線在半路斷掉：沒有回應、沒有狀態碼，SDK 只能原樣轉述瀏覽器的 fetch 失敗。
  // 三種瀏覽器三種講法（Chrome: Failed to fetch／Firefox: NetworkError／Safari: Load failed），
  // 所以三種都認。navigator.onLine 是 true 才會走到這裡——她的網路「看起來」是通的，
  // 所以必須講清楚這不是她做錯什麼，而且要給一個真的會變好的下一步。
  if (/Failed to fetch|NetworkError|Load failed|ERR_NETWORK|net::ERR/i.test(raw)) {
    return {
      kind: 'network',
      text: `${sentNote(err)}照片送到一半連線就斷了，AI 那邊根本沒收到。`
        + '換個訊號好一點的地方、或改接 Wi-Fi 再按一次通常就過了；'
        + '照片多張時先刪到剩一張也會變好送。' + FALLBACK_TAIL,
    };
  }
  if (code === 'api-not-enabled') {
    return { kind: 'api-off', text: 'Firebase AI Logic 這個 API 還沒啟用。' + FALLBACK_TAIL };
  }
  return {
    kind: 'other',
    text: '問 AI 失敗：' + (raw || '沒有錯誤訊息') + '。' + FALLBACK_TAIL,
  };
}
