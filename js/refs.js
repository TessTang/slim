// Slim · 參考數字與出處。計算（js/targets.js）與燈箱（js/reflight.js）共用這一份，畫面不各自寫死。
//
// 2026-12-23 逐項核對過官方原文。國健署現行版是 DRIs 第八版（總表 111 年）與 107 年版每日飲食指南；
// 第九版與新版指南 2026-03 還在預告草案，草案的數字不可以標成「國健署建議」。
//
// 出處：
//   蛋白質 1.1／1.2 g/kg、懷孕 +10、哺乳 +15（DRIs 第八版蛋白質章）
//     https://www.hpa.gov.tw/Pages/ashx/GetFile.ashx?lang=c&type=1&sid=a69411ddb08748cfbf0cbb9930a57f57
//   三大營養素比例 蛋白 10–20%、脂質 20–30%、碳水 50–60%（每日飲食指南手冊 107 年版）
//     https://www.hpa.gov.tw/Pages/ashx/GetFile.ashx?lang=c&type=1&sid=2bdfa986bf79482bb3d5f4c8315fc968
//   膳食纖維 AI、脂質 AMDR（DRIs 第八版總表）
//     https://www.hpa.gov.tw/Pages/ashx/GetFile.ashx?lang=c&type=1&sid=39051473d7c94d6ea1e34d55eba7fdd3
//   鈉 2300 mg（DRIs 第八版鈉章；舊宣導值 2400 不採用）
//     https://www.hpa.gov.tw/Pages/ashx/GetFile.ashx?lang=c&type=1&sid=4897b35f96f64520af8e2686a2b754d6
//   每天少 500 大卡、每週約 0.5 公斤  https://www.mohw.gov.tw/cp-4633-52590-1.html
//   不可低於 1200 大卡               https://www.hpa.gov.tw/Pages/Detail.aspx?nodeid=542&pid=9730
//   體重 × 係數                       https://www.hpa.gov.tw/Pages/Detail.aspx?nodeid=544&pid=728
//   添加糖不超過 10%                  https://www.mohw.gov.tw/cp-3795-42064-1.html
//   白開水 1500 ml 以上               https://www.mohw.gov.tw/cp-2638-22554-1.html
//   BMI 與腰圍                        https://www.hpa.gov.tw/Pages/Detail.aspx?nodeid=542&pid=9737
//   體脂率分級（TANITA，不是國健署）  https://www.tanita.com.tw/blogs/健康情報/164069
//   理想體重（TANITA 引國健署 BMI）   https://www.tanita.com.tw/blogs/健康情報/184132
//   ISSN 2017 蛋白質                  https://pmc.ncbi.nlm.nih.gov/articles/PMC5477153/
//   Morton 2018                       https://pmc.ncbi.nlm.nih.gov/articles/PMC5867436/
//   懷孕第二、三期纖維 +5 g、哺乳 +7 g  同上面的 DRIs 總表
//   Mifflin-St Jeor（9.99／4.92 取整成 10／5，是通用的寫法）  https://pmc.ncbi.nlm.nih.gov/articles/PMC7299486/
//   370 + 21.6 × 除脂體重             https://pmc.ncbi.nlm.nih.gov/articles/PMC8070373/table/jcm-10-01644-t001
//   每週不超過體重 1%（Helms 2014）   https://pmc.ncbi.nlm.nih.gov/articles/PMC4033492/

export const HPA = {
  proteinAdult: 1.1, proteinElder: 1.2, proteinLo: 10, proteinHi: 20,
  carbLo: 50, carbHi: 60, fatLo: 20, fatHi: 30,
  sodiumMax: 2300, kcalMin: 1200, waterMin: 1500,
  bmiLo: 18.5, bmiHi: 24, bmiObese: 27,
  waist: { male: 90, female: 80 },
};

// DRIs 第八版總表「膳食纖維 AI」。活動量四級照原表：低、稍低、適度、高。
// App 只問三級，依序對到低、稍低、適度（對應方式是 App 的判斷）。71 歲以上原表沒有「高」。
const FIBER = [
  { to: 18, male: [30, 35, 41, 47], female: [23, 27, 32, 36] },
  { to: 30, male: [26, 30, 34, 38], female: [20, 23, 27, 29] },
  { to: 50, male: [25, 29, 34, 37], female: [20, 23, 27, 29] },
  { to: 70, male: [24, 27, 32, 35], female: [20, 22, 25, 28] },
  { to: 999, male: [23, 27, 30], female: [18, 21, 24] },
];
const ACT_INDEX = { low: 0, mid: 1, high: 2 };

export function fiberRow(sex, age) {
  const row = FIBER.find((r) => age <= r.to);
  return row && row[sex] ? row[sex] : null;
}
export function fiberAi(sex, age, activity) {
  const row = fiberRow(sex, age);
  return row ? row[ACT_INDEX[activity] || 0] : null;
}

// TANITA 官網的體脂率分級。每一列是各級的起點：−標準、＋標準、輕度肥胖、肥胖。
const FAT = [
  { to: 39, label: '18–39 歲', male: [11, 17, 22, 27], female: [21, 28, 35, 40] },
  { to: 59, label: '40–59 歲', male: [12, 18, 23, 28], female: [22, 29, 36, 41] },
  { to: 99, label: '60–99 歲', male: [14, 20, 25, 30], female: [23, 30, 37, 42] },
];
const FAT_IDS = ['lean', 'std-', 'std+', 'mild', 'obese'];
export const FAT_LABELS = { lean: '消瘦', 'std-': '−標準', 'std+': '＋標準', mild: '輕度肥胖', obese: '肥胖' };

export function bodyFatRow(sex, age) {
  if (!Number.isFinite(age) || age < 18) return null;
  const row = FAT.find((r) => age <= r.to);
  return row && row[sex] ? { label: row.label, cuts: row[sex] } : null;
}

// 原表是整數，所以量到的小數先四捨五入再分級。min／max 是健康範圍（−標準到＋標準）。
// exact：拿來檢查「目標」時用原數字比，不然 20.5% 會被當成 21% 放行。
export function bodyFatBand(sex, age, pct, { exact = false } = {}) {
  const row = bodyFatRow(sex, age);
  if (!row || !Number.isFinite(pct)) return null;
  const v = exact ? pct : Math.round(pct);
  const id = FAT_IDS[row.cuts.filter((c) => v >= c).length];
  return { id, label: FAT_LABELS[id], min: row.cuts[0], max: row.cuts[2] - 1 };
}

// 燈箱要整張列出來時用的。
export const FIBER_AGES = ['18 歲', '19–30 歲', '31–50 歲', '51–70 歲', '71 歲以上'];
export const FAT_AGES = FAT.map((r) => r.label);
export const fiberRowsOf = (sex) => FIBER.map((r) => r[sex]);
export const fatRowsOf = (sex) => FAT.map((r) => r[sex]);
