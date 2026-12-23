// Slim · 燈箱裡每一張參考表的內容（設計 4.17）。純資料：不碰 DOM，畫面在 js/reflight.js。
//
// 數字一律從 refs.js 與 targets.js 拿，這裡只負責排成表、標出「你」在哪一格。
// 國健署的排在最前面；不是國健署的分組，標題要寫明是文獻、廠商分級或 App 估算。

import {
  HPA, fiberRow, bodyFatRow, FAT_LABELS, FAT_AGES, FIBER_AGES, fatRowsOf, fiberRowsOf,
} from './refs.js';
import {
  ACTIVITY, PACE, ageOf, bmiOf, bmrOf, weightRange, proteinWeight, weightWord, defaultProteinPerKg,
  waterFor, recommend, has,
} from './targets.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const nf = (d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d });
const n0 = (v) => nf(0).format(v);
const n1 = (v) => nf(1).format(v);
const n2 = (v) => nf(2).format(v);

const row = (what, value, src, me = false) => ({ cells: [what, value, src], me: !!me });
const three = (title, unit, rows, tag) => ({
  title, tag: tag || '', kind: 'three', head: ['情況', unit, '依據'], rows,
});

const waistRows = (sex) => [
  row('男性', `未滿 ${HPA.waist.male} cm`, '國健署', sex === 'male'),
  row('女性', `未滿 ${HPA.waist.female} cm`, '國健署', sex === 'female'),
];

const sexesOf = (sex) => (sex ? [sex] : ['female', 'male']);
const sexWord = (s) => (s === 'male' ? '男性' : '女性');

const SHEETS = {
  protein({ p, age, weight, value }) {
    const base = defaultProteinPerKg(age);
    const preg = has(p, 'pregnant');
    const lact = has(p, 'lactating');
    const w = proteinWeight(weight, p.heightCm);
    return {
      title: '蛋白質參考', sub: '每公斤體重，每天吃幾克',
      groups: [
        three('國健署建議', '每公斤體重', [
          row('一般成人', `${HPA.proteinAdult} g`, 'DRIs 第八版', isNum(age) && age < 70 && !preg && !lact),
          row('70 歲以上', `${HPA.proteinElder} g`, 'DRIs 第八版', isNum(age) && age >= 70),
          row('懷孕', '每天 +10 g', 'DRIs 第八版', preg),
          row('哺乳', '每天 +15 g', 'DRIs 第八版', lact),
        ]),
        three('運動營養文獻', '每公斤體重', [
          row('有運動習慣', '1.4–2.0 g', 'ISSN 2017'),
          row('重訓、想增肌', '約 1.6 g', 'Morton 2018'),
        ], '高於國健署建議'),
      ],
      mine: isNum(value) ? [
        '你目前填的是 ', { b: `${n2(value)} g` },
        w ? `，乘上${weightWord(weight, p.heightCm)}是每天 ` : '', w ? { b: `${n0(value * w)} g` } : '', '。',
        value > base ? `高於國健署的建議 ${base} g。` : value < base ? `低於國健署的建議 ${base} g。` : '跟國健署的建議一樣。',
      ] : null,
      note: `${w && weight > w + 0.05 ? '體重超過 BMI 24 的部分只算四分之一（App 估算）。' : ''}有腎臟病的人請依醫師或營養師的建議。`,
    };
  },

  kcal({ p, body, weight, today, value, bmi }) {
    const bmr = bmrOf(p, body, today);
    const rec = recommend(p, body, today);
    const act = { low: 0, mid: 1, high: 2 }[p.activity];
    const col = bmi === null ? 0 : bmi < HPA.bmiLo ? 1 : bmi < HPA.bmiHi ? 2 : 3;
    const est = [];
    if (bmr && ACTIVITY[p.activity]) {
      const f = ACTIVITY[p.activity].factor;
      est.push(row('基礎代謝', `${n0(bmr.kcal)} kcal`, bmr.from === 'report' ? '機台報告' : '推算'));
      est.push(row(`每日消耗（× ${f}）`, `${n0(Math.round(bmr.kcal * f / 10) * 10)} kcal`, 'App 估算', rec.ok && !rec.noAuto && rec.goal === 'keep'));
      if (rec.ok && !rec.noAuto && rec.goal === 'cut') est.push(row(`減脂，${PACE[rec.pace].label}`, `${n0(rec.targets.kcalTargetBase)} kcal`, 'App 估算', true));
      if (rec.ok && !rec.noAuto && rec.goal === 'gain') est.push(row('增肌（+10%）', `${n0(rec.targets.kcalTargetBase)} kcal`, 'App 估算', true));
    }
    return {
      title: '熱量參考', sub: '一天大約需要多少',
      groups: [
        three('國健署建議', '熱量', [
          row('想減重', '每天少 500 kcal', '衛福部'),
          row('控制體重時', `最少 ${n0(HPA.kcalMin)} kcal`, '國健署'),
        ]),
        {
          title: '國健署，每公斤體重幾大卡', tag: '', kind: 'grid', head: ['活動量', '過輕', '正常', '過重'],
          rows: [['輕度', '35', '30', '20–25'], ['中度', '40', '35', '30'], ['重度', '45', '40', '35']]
            .map((cells, i) => ({ cells, me: i === act ? col : 0 })),
        },
        est.length ? three('App 估算', '熱量', est) : null,
      ].filter(Boolean),
      mine: isNum(value) ? ['你目前填的是 ', { b: `${n0(value)} kcal` },
        weight ? `，每公斤體重約 ${n0(value / weight)} kcal。` : '。',
        value < HPA.kcalMin ? '低於國健署的最低 1,200 kcal。' : ''] : null,
      note: '每個人的消耗不一樣，先照著吃 2 週，再看體重調整。',
    };
  },

  floor({ p, body, today, value }) {
    const bmr = bmrOf(p, body, today);
    const rec = recommend(p, body, today);
    return {
      title: '最低熱量參考', sub: '一天不要吃得比這個少',
      groups: [
        three('國健署建議', '熱量', [row('控制體重時', `最少 ${n0(HPA.kcalMin)} kcal`, '國健署')]),
        bmr ? three('App 估算', '熱量', [
          row('你的基礎代謝', `${n0(bmr.kcal)} kcal`, bmr.from === 'report' ? '機台報告' : '推算'),
          rec.ok && !rec.noAuto ? row('建議下限', `${n0(rec.floor)} kcal`, '兩者取高', true) : null,
        ].filter(Boolean)) : null,
      ].filter(Boolean),
      mine: isNum(value) ? ['你目前填的是 ', { b: `${n0(value)} kcal` }, '。',
        value < HPA.kcalMin ? '低於國健署的 1,200 kcal。' : ''] : null,
      note: '每日消耗本來就比較低的人，建議下限最多等於每日消耗。',
    };
  },

  carb({ p, kcal }) {
    const lo = p.carbPctLo;
    const hi = p.carbPctHi;
    const filled = isNum(lo) && isNum(hi);
    return {
      title: '碳水參考', sub: '佔一天熱量的百分比',
      groups: [
        three('國健署建議', '佔熱量', [row('一般成人', `${HPA.carbLo}–${HPA.carbHi}%`, '飲食指南', filled && lo >= 45)]),
        three('較低碳', '佔熱量', [row('較低碳', '35–45%', '個人選擇', filled && lo < 45)], '低於國健署建議'),
      ],
      mine: filled ? ['你目前填的是 ', { b: `${n1(lo)}–${n1(hi)}%` },
        kcal ? '，每天 ' : '', kcal ? { b: `${n0(kcal * lo / 400)}–${n0(kcal * hi / 400)} g` } : '', '。',
        lo < HPA.carbLo && lo >= 45 && hi >= HPA.carbLo ? '跟國健署建議的 50–60% 接近。' : lo < HPA.carbLo ? '低於國健署建議的 50–60%。' : hi > HPA.carbHi ? '高於國健署建議的 50–60%。' : '符合國健署建議的 50–60%。'] : null,
      note: '有糖尿病、正在用降血糖藥、懷孕或腎臟病的人，改低碳之前請先問醫師或營養師。',
    };
  },

  fat({ value, kcal }) {
    const g = (pct) => `${n0(kcal * pct / 900)} g`;
    return {
      title: '脂肪參考', sub: '熱量扣掉蛋白質和碳水之後剩下的',
      groups: [
        three('國健署建議', '佔熱量', [row('一般成人', `${HPA.fatLo}–${HPA.fatHi}%`, '飲食指南', true)]),
        kcal ? three('換成你的熱量', '每天', [
          row(`${HPA.fatLo}%`, g(HPA.fatLo), '換算'), row(`${HPA.fatHi}%`, g(HPA.fatHi), '換算'),
        ]) : null,
      ].filter(Boolean),
      mine: isNum(value) ? ['你填的最低是 ', { b: `${n0(value)} g` },
        kcal ? `，佔熱量 ${n0(value * 900 / kcal)}%。` : '。'] : null,
      note: '脂肪的上限不用填。想少吃一點脂肪，就把碳水或蛋白質調高。',
    };
  },

  sodium({ age, value }) {
    return {
      title: '鈉參考', sub: '一天最多幾毫克',
      groups: [three('國健署建議', '每天', [
        row('19–70 歲健康成人', `${n0(HPA.sodiumMax)} mg`, 'DRIs 第八版', isNum(age) && age >= 19 && age <= 70),
      ])],
      mine: isNum(value) ? ['你目前填的是 ', { b: `${n0(value)} mg` }, '。',
        value > HPA.sodiumMax ? '高於國健署建議。' : value < HPA.sodiumMax ? '比國健署的上限更低。' : '跟國健署的建議一樣。'] : null,
      note: '有高血壓或腎臟病的人請依醫師或營養師的建議。',
    };
  },

  fiber({ p, age, value }) {
    const mine = isNum(age) ? fiberRow(p.sex, age) : null;
    const act = { low: 1, mid: 2, high: 3 }[p.activity] || 0;
    const rec = mine && act ? mine[act - 1] : null;
    return {
      title: '纖維參考', sub: '一天幾克，欄位是活動量',
      groups: [
        ...sexesOf(p.sex).map((s) => ({
          title: `國健署建議，${sexWord(s)}`, tag: '', kind: 'grid', head: ['年齡', '低', '稍低', '適度', '高'],
          rows: fiberRowsOf(s).map((r, i) => ({
            cells: [FIBER_AGES[i], ...[0, 1, 2, 3].map((k) => (r[k] ? String(r[k]) : '—'))],
            me: r === mine ? act : 0,
          })),
        })),
        p.sex === 'male' ? null : three('國健署建議，懷孕與哺乳', '每天', [
          row('懷孕第一期', '不用另外加', 'DRIs 第八版'), row('懷孕第二、三期', '+5 g', 'DRIs 第八版'),
          row('哺乳', '+7 g', 'DRIs 第八版', has(p, 'lactating')),
        ]),
      ].filter(Boolean),
      mine: isNum(value) ? ['你目前填的是 ', { b: `${n0(value)} g` }, '。',
        !rec ? '' : value < rec ? `低於國健署建議的 ${rec} g。` : value > rec ? `高於國健署建議的 ${rec} g。` : '跟國健署的建議一樣。'] : null,
      note: '依據是 DRIs 第八版。多半坐著看「低」、常站常走看「稍低」、體力勞動看「適度」，這個對應是 App 的判斷。',
    };
  },

  water({ weight, value }) {
    return {
      title: '喝水參考', sub: '一天幾毫升',
      groups: [
        three('國健署建議', '每天', [row('白開水', `${n0(HPA.waterMin)} ml 以上`, '衛福部')]),
        three('常用估算', '每天', [row('體重 × 30 ml', weight ? `${n0(waterFor(weight))} ml` : '先填體重', '常用估算', !!weight)]),
      ],
      mine: isNum(value) ? ['你目前填的是 ', { b: `${n0(value)} ml` }, '。',
        value < HPA.waterMin ? '低於國健署建議的 1,500 ml。' : ''] : null,
      note: '腎臟病或心臟病需要限水的人，請依醫師的指示。',
    };
  },

  pace({ p, body, today }) {
    const rec = recommend(p, body, today);
    const mine = rec.ok && rec.paces;
    const at = (id) => `−${n0(mine ? mine[id].deficit : PACE[id].kcal)} kcal`;
    const on = (id) => rec.ok && rec.goal === 'cut' && rec.pace === id;
    return {
      title: '減重速度參考', sub: mine ? '每天少吃多少，已經算進你的熱量下限' : '每天少吃多少',
      groups: [
        three('國健署建議', '每天', [row('標準', at('std'), '衛福部', on('std'))]),
        three('App 估算', '每天', [row('溫和', at('slow'), 'App 估算', on('slow')), row('積極', at('fast'), 'App 估算', on('fast'))]),
      ],
      mine: null,
      note: '國健署建議每天少 500 大卡，約每週 0.5 公斤。不論選哪一種，每天最多少 750 kcal、每週最多減體重的 1%，也不會低於你的熱量下限。',
    };
  },

  goalWeight({ p, value }) {
    const r = weightRange(p.heightCm);
    const kg = (v) => (r ? `${n1(v)} kg` : '先填身高');
    return {
      title: '目標體重參考', sub: r ? `身高 ${n1(p.heightCm)} cm` : '填了身高就會換算成公斤',
      groups: [
        three('國健署建議', '體重', [
          row('健康範圍', r ? `${n1(r.lo)}–${n1(r.hi)} kg` : '先填身高', 'BMI 18.5–24', r && isNum(value) && value >= r.lo && value <= r.hi),
          row('過重起點', kg(r && r.over), 'BMI 24', r && isNum(value) && value > r.hi && value < r.obese),
          row('肥胖起點', kg(r && r.obese), 'BMI 27', r && isNum(value) && value >= r.obese),
        ]),
        three('腰圍也要看', '腰圍', waistRows(p.sex)),
      ],
      mine: isNum(value) ? ['你目前填的是 ', { b: `${n1(value)} kg` }, '。',
        !r ? '' : value < r.lo ? '低於健康範圍。' : value > r.hi ? '仍在過重範圍。' : '在健康範圍內。'] : null,
      note: '要減的量超過體重 10% 時，建議先設第一階段目標。',
    };
  },

  goalBodyFat({ p, age, value }) {
    const mine = bodyFatRow(p.sex, age);
    return {
      title: '體脂率參考', sub: '單位 %',
      groups: sexesOf(p.sex).map((s) => ({
        title: `TANITA 建議，${sexWord(s)}`, tag: '沒有查到國健署的標準', kind: 'grid',
        head: ['年齡', ...['lean', 'std-', 'std+', 'mild', 'obese'].map((id) => FAT_LABELS[id])],
        rows: fatRowsOf(s).map((c, i) => ({
          cells: [FAT_AGES[i], `≤${c[0] - 1}`, `${c[0]}–${c[1] - 1}`, `${c[1]}–${c[2] - 1}`, `${c[2]}–${c[3] - 1}`, `≥${c[3]}`],
          me: mine && c === mine.cuts && isNum(value) ? c.filter((x) => value >= x).length + 1 : 0,
        })),
      })),
      mine: isNum(value) ? ['你目前填的是 ', { b: `${n1(value)}%` }, '。'] : null,
      note: '「−標準」到「＋標準」是健康範圍。不同機器量出來的體脂率不能互相比較。',
    };
  },

  waist({ p, value }) {
    const max = HPA.waist[p.sex];
    return {
      title: '腰圍參考', sub: '',
      groups: [three('國健署建議', '腰圍', waistRows(p.sex))],
      mine: isNum(value) ? ['你目前填的是 ', { b: `${n1(value)} cm` }, '。',
        !max ? '' : value < max ? '符合國健署建議。' : `國健署建議未滿 ${max} cm。`] : null,
      note: '',
    };
  },
};

export const REF_KEYS = Object.keys(SHEETS);

// profile 是「畫面上目前填的」（問卷或設定的草稿），value 是那一格現在的數字。
export function refSheet(name, { profile, body, today, value } = {}) {
  const make = SHEETS[name];
  if (!make) return null;
  const p = profile || {};
  const b = body || {};
  const age = ageOf(p, today);
  const sheet = make({
    p, body: b, today, value: isNum(value) ? value : null,
    age: age === null && isNum(p.age) ? p.age : age,
    weight: isNum(b.weightKg) ? b.weightKg : null,
    bmi: bmiOf(b.weightKg, p.heightCm),
    kcal: isNum(p.kcalTargetBase) && p.kcalTargetBase > 0 ? p.kcalTargetBase : null,
  });
  sheet.note = `這張表只供參考，不會改動你填的數字。${sheet.note}`;
  return sheet;
}
