// Slim · 使用同意：說明的內容、同意過沒有、要存什麼。純資料，畫面在 account.js。

// 說明的內容有變、需要大家重新同意時加一。
export const CONSENT_VERSION = 1;

export const needsConsent = (p) => !(p && p.consentAt && p.consentVersion >= CONSENT_VERSION);
export const consentPatch = (now = new Date()) => ({ consentAt: now.toISOString(), consentVersion: CONSENT_VERSION });

export const CONSENT_POINTS = [
  ['資料存在哪裡', '你的飲食、體重、體脂和健康狀況存在站長的 Firebase（Google 的雲端資料庫）。其他成員看不到你的資料，但站長在後台技術上看得到。'],
  ['什麼會送到 Google 的 AI', '你按「問 AI」時，照片、你打的文字和營養標示會送到 Google Gemini 的免費服務。Google 可能用這些內容改善產品，也可能有人工審閱。期間報告第一次送出前會再問你一次。不想送的話，每個功能都可以改用複製貼上。'],
  ['怎麼拿回或刪除', '「資料與設定」裡可以隨時匯出全部資料，也可以刪除全部資料和帳號。'],
  ['這不是醫療建議', '目標數字是依公式估算的，只供參考。有疾病、懷孕、哺乳或未滿 18 歲時，請以醫師或營養師的建議為準。'],
];

// 期間報告含體重與體脂，第一次一鍵送出前要先同意。後來才帶生理期的話再問一次。
export const reportNeedsConsent = (p, withPeriod) => !(p && p.aiReportOkAt) || (!!withPeriod && !p.aiReportOkPeriod);
export const reportConsentPatch = (p, withPeriod, now = new Date()) => ({
  aiReportOkAt: now.toISOString(), aiReportOkPeriod: !!withPeriod || !!(p && p.aiReportOkPeriod),
});

// 這幾項是「這個帳號同意過什麼」，不可以從別人的備份檔帶進來。
export const CONSENT_KEYS = ['consentAt', 'consentVersion', 'aiReportOkAt', 'aiReportOkPeriod'];
