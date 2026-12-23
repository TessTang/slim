// Slim · 初次啟動的種子資料。
// 2026-12-08 換掉原本七樣參考值的假資料，改成 Tess 自己拍的五張營養標示。
// 這五樣每一個欄位都抄自包裝背面，所以 source 一律 'label'（營養標示）。
// 每一樣都用 Atwater 交叉驗算過（蛋白×4 + 碳水×4 + 脂肪×9 ≈ 標示熱量），
// 算式與誤差寫在各自的註解裡。沒有標示的欄位一律 null，不補估計值。
//
// 2026-12-08：這裡原本還種了一筆真實的 InBody。repo 是公開的，所以身體數字一個都不留，
// 量測改成登入之後自己在「身體」補。種子只剩食物（市售包裝上的標示，不是個人資料）。

import { nowIso } from './schema.js';

const food = (id, name, basis, extra) => ({
  id,
  name,
  brand: null,
  basis,
  servingLabel: null,
  servingGrams: null,
  sodium: null,
  source: 'label',
  useCount: 0,
  ...extra,
});

export const SEED_FOODS = [
  // 冷凍野生藍莓 1 kg（加拿大）。標示：每份 100 g、本包裝 10 份。
  // Atwater：1×4 + 14×4 + 0×9 = 60，與標示 60 大卡完全相符。
  // 糖 10 g 已包含在碳水 14 g 裡，不另外計。
  food('seed-cb-blueberry', '野生藍莓（冷凍）', 'per100g', {
    brand: '誠麗莓果',
    kcal: 60, protein: 1, fat: 0, carb: 14, sodium: 1, defaultAmount: 100,
  }),

  // 冷凍黑櫻桃 1 kg（智利）。標示：每份 100 g、本包裝 10 份。
  // Atwater：1×4 + 19×4 + 0×9 = 80，與標示 80 大卡完全相符。
  food('seed-cb-cherry', '黑櫻桃（冷凍）', 'per100g', {
    brand: '誠麗莓果',
    kcal: 80, protein: 1, fat: 0, carb: 19, sodium: 0, defaultAmount: 100,
  }),

  // 福樂自然零無加糖優酪乳。標示：每份 306.6 ml、本包裝 3 份（＝920 ml 瓶）。
  // 這裡存的是「每 100 ml」那一欄，所以份量欄輸入的數字請當成毫升
  //（優酪乳 1 ml 約 1.03 g，差 3%，不影響判斷）。預設 300 ml。
  // Atwater：3.6×4 + 8.2×4 + 1×9 = 56.2，與標示 56 大卡相符。
  food('seed-fl-yogurt', '自然零無加糖優酪乳（每 100 ml）', 'per100g', {
    brand: '福樂',
    kcal: 56, protein: 3.6, fat: 1, carb: 8.2, sodium: 47, defaultAmount: 300,
  }),

  // 楓康奶香饅頭。標示：每份 60 g、本包裝 6 份 ⇒ 一份就是一個。
  // 存的是「每份」那一欄。Atwater：5.8×4 + 34.3×4 + 2.6×9 = 183.8，標示 185，差 0.6%。
  // 鈉 15.3 mg/份（＝25 mg/100 g）確實偏低，但標示就是這樣寫。
  food('seed-fk-mantou', '奶香饅頭', 'perServing', {
    brand: '楓康',
    servingLabel: '個', servingGrams: 60,
    kcal: 185, protein: 5.8, fat: 2.6, carb: 34.3, sodium: 15.3, defaultAmount: 1,
  }),

  // 奇芽籽（奇亞籽）。標示：每份 20 g、本包裝 45 份。
  // 存「每份」那一欄：94.3 大卡、蛋白 4.3、脂肪 6.5、碳水 7.3、膳食纖維 5.3、鈉 1 mg。
  // 這張標示的兩欄在照片上有錯位，我是用「每份 ×5 ＝每 100 g」逐列對回去的：
  //   94.3×5=471.5≈468.5、4.3×5=21.5≈21.4、6.5×5=32.5≈32.3、
  //   7.3×5=36.5≈36.2（碳水）、5.3×5=26.5≈26.3（膳食纖維）、1×5=5（鈉）。
  // Atwater 用可利用碳水（7.3−5.3=2）：4.3×4 + 2×4 + 6.5×9 = 83.7；
  // 用總碳水則是 105.7。標示 94.3 落在兩者之間，符合膳食纖維部分計熱量的算法。
  // 本程式沒有膳食纖維欄位，所以 5.3 g 沒有存進去，只記在這裡。
  food('seed-chia', '奇芽籽（奇亞籽）', 'perServing', {
    servingLabel: '份（20 g）', servingGrams: 20,
    kcal: 94.3, protein: 4.3, fat: 6.5, carb: 7.3, sodium: 1, defaultAmount: 1,
  }),
];

// 2026-12-08：原本這裡種了一筆 12-04 的 InBody（體重、體脂、肌肉量…）。
// 這個 repo 是公開的，而 Tess 裁決「所有資訊都應該是登入後才能取得，包含 inbody」，
// 所以身體數字一個都不留在原始碼裡——登入之後自己在「身體」補第一筆。
// 種子只剩食物，那五樣是市售包裝上的營養標示，不是個人資料。

// 2026-12-08 之前那一版種進去的七樣參考值假資料。
// 只有在「食物庫剛好就是這七樣、而且一次都沒用過」時才會被清掉，
// 條件差一點（她改過、加過、用過任何一樣）就完全不動手。
const LEGACY_SEED_NAMES = [
  '楓康饅頭', '無糖優格', '藍莓', '雞胸肉（去皮、生）', '茶葉蛋', '地瓜（蒸）', '無糖豆漿',
];

export function isUntouchedLegacySeed(foods) {
  if (!Array.isArray(foods) || foods.length !== LEGACY_SEED_NAMES.length) return false;
  if (foods.some((f) => (Number(f.useCount) || 0) !== 0)) return false;
  const have = new Set(foods.map((f) => f.name));
  return LEGACY_SEED_NAMES.every((n) => have.has(n));
}

export async function seedIfEmpty(store) {
  const result = { foods: 0, metrics: 0, removed: 0 };

  // 讀不到就拋出、什麼都不種：把「連不上」當成「食物庫是空的」會蓋掉她改過的那幾樣。
  let foods = await store.strict.listFoods();
  if (isUntouchedLegacySeed(foods)) {
    for (const f of foods) {
      await store.deleteFood(f.id);
      result.removed += 1;
    }
    foods = [];
  }

  // 只放一次：放過就記在 profile，之後自己把食物全部刪光也不會再放回來。
  const { seededAt } = await store.strict.getProfile();
  if (foods.length === 0 && !seededAt) {
    for (const f of SEED_FOODS) {
      await store.strict.upsertFood({ ...f, updatedAt: nowIso() });
      result.foods += 1;
    }
  }
  if (!seededAt) await store.strict.setProfile({ seededAt: nowIso() });

  // 量測不種任何東西（見上面）。result.metrics 永遠是 0，保留這個欄位是因為
  // index.html 的 toast 與測試都在讀它。
  return result;
}
