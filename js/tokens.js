// Slim · 設計 token 的 JS 鏡像。色值的唯一真相在 css/tokens.css，這裡照抄一份
// 給需要寫 inline style 的畫面用。
//
// 2026-12-08 為什麼要有這個檔：原本每個畫面各自在檔頭宣告一份自己的 TK 色表，
// 同一個色值抄了四份；而 body.js / trend.js 的樣板字串寫的是
// `var(--bone14, rgba(...))`，但 tokens.css 定義的名字是 `--bone-14`——
// 名字對不上，那些 var() 全部查不到、一路吃後面的 fallback。
// 也就是說改 tokens.css 根本改不動那兩個畫面。所以收斂成這一份。
//
// 對比度規則（詳見 css/tokens.css 檔頭）：**accent 橘色只當面與條，不當字**；
// 需要暖色的字一律用 accentInk。tests.html §13 會機械驗這件事。

export const TK = {
  // 面
  paper: '#EAECF0',
  card: '#FFFFFF',
  cardSunk: '#F2F3F6',
  board: '#233D4D',
  boardUp: '#2E4C5E',

  // 墨
  ink: '#233D4D',
  inkStrong: '#000000',
  ink70: 'rgba(35,61,77,0.70)',
  ink62: 'rgba(35,61,77,0.62)',
  ink40: 'rgba(35,61,77,0.40)',

  // 線
  lineFaint: 'rgba(35,61,77,0.08)',
  line: 'rgba(35,61,77,0.16)',
  lineStrong: 'rgba(35,61,77,0.30)',

  // 深色板上的墨
  onBoard: '#EAECF0',
  onBoard72: 'rgba(234,236,240,0.72)',
  onBoard55: 'rgba(234,236,240,0.55)',
  onBoardLine: 'rgba(234,236,240,0.18)',
  onBoardFaint: 'rgba(234,236,240,0.09)',

  // 重點與警示
  accent: '#FE7F2D',
  accentSoft: 'rgba(254,127,45,0.18)',
  accentInk: '#9A4A10',
  alert: '#000000',
  alertSoft: 'rgba(0,0,0,0.07)',
  alertInk: '#000000',

  // 兩台磅秤
  seriesGym: '#9A4A10',   // 細線要 5.3:1，不能用 accent 的 2.1:1
  seriesHome: '#233D4D',
};

export const SANS = "'GenSen Rounded TW', 'Noto Sans TC', -apple-system, "
  + "BlinkMacSystemFont, 'Segoe UI', 'Microsoft JhengHei', sans-serif";
// 源泉圓體的數字十個都是 555/1000 等寬（實量過），所以不需要另外換等寬字體。
export const MONO = SANS;
export const COND = SANS;

// 字級。標註類（FS.micro）不得小於 9px，其餘不得小於 12px —— Tess 2026-12-08 指定。
export const FS = {
  micro: '11px',
  tiny: '12px',
  label: '13px',
  base: '14px',
  body: '15px',
  h2: '17px',
  h1: '19px',
  hero: '42px',
};
