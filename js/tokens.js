// Slim · 設計 token 的 JS 鏡像。色值的唯一真相在 css/tokens.css，這裡照抄一份
// 給需要寫 inline style 的畫面用。
//
// 2026-12-08 為什麼要有這個檔：原本每個畫面各自在檔頭宣告一份自己的 TK 色表，
// 同一個色值抄了四份；而 body.js / trend.js 的樣板字串寫的是
// `var(--bone14, rgba(...))`，但 tokens.css 定義的名字是 `--bone-14`——
// 名字對不上，那些 var() 全部查不到、一路吃後面的 fallback。
// 也就是說改 tokens.css 根本改不動那兩個畫面。所以收斂成這一份。
//
// 2026-12-08 第二次改版（配色一「檸檬藍」）：色值全部換過一輪，見 css/tokens.css 檔頭。
// 對比度規則：**accent 藍 #3081D0 只當面與條，不當字**（對檸檬底只有 3.45:1）；
// 需要藍色的字一律用 accentInk #1F5FA8（5.47:1）。白字只能壓在 accentDeep 上。
// tests.html §13 會機械驗這件事。

export const TK = {
  // 面
  paper: '#F4F27E',
  card: '#FFFEF4',
  cardSunk: '#EFEDCE',
  board: '#1F2D3D',
  boardUp: '#2C3F54',

  // 墨
  ink: '#1F2D3D',
  inkStrong: '#0E1821',
  ink70: 'rgba(31,45,61,0.76)',
  ink62: 'rgba(31,45,61,0.68)',
  ink40: 'rgba(31,45,61,0.42)',

  // 線
  lineFaint: 'rgba(31,45,61,0.08)',
  line: 'rgba(31,45,61,0.18)',
  lineStrong: 'rgba(31,45,61,0.32)',

  // 深色板上的墨
  onBoard: '#FFF5C2',
  onBoard72: 'rgba(255,245,194,0.74)',
  onBoard55: 'rgba(255,245,194,0.58)',
  onBoardLine: 'rgba(255,245,194,0.20)',
  onBoardFaint: 'rgba(255,245,194,0.10)',

  // 重點與警示
  accent: '#3081D0',
  accentSoft: 'rgba(48,129,208,0.16)',
  accentInk: '#1F5FA8',
  accentDeep: '#2A6FB5',   // 按鈕底：白字壓在它上面才有 5.2:1
  accent2: '#6DB9EF',      // 已達成、次要的面
  alert: '#FF7E7E',
  alertSoft: 'rgba(255,126,126,0.22)',
  alertInk: '#C0392B',

  // 兩台磅秤
  seriesGym: '#1F5FA8',
  seriesHome: '#1F2D3D',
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
