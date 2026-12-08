// Slim · 外觀零件。配色一「檸檬黃」的形狀規則，寫一次給五個畫面共用。
// 規格：.claude/design-spec-20261208.md §2。顏色一律走 tokens，這裡不寫死色票。
//
// 為什麼不放在 app.css：畫面模組的樣式是 inline style 物件（契約 §5），
// 要讓五個畫面長得一樣，最省事的方式是共用「產生 style 物件」的函式。

import { TK, SANS } from './tokens.js';

export const LIFT = '0 4px 0 rgba(31,45,61,.78), inset 0 2px 0 rgba(255,255,255,.55),'
  + ' 0 8px 14px rgba(31,45,61,.14)';
export const CARD_SHADOW = '0 2px 0 rgba(31,45,61,.10), 0 6px 12px rgba(31,45,61,.08)';
export const SUNK = 'inset 0 3px 6px rgba(31,45,61,.16)';

// 檸檬底上浮起來的一張卡。區塊之間留 12px 的縫，底色從縫裡透出來。
export function card(extra) {
  return Object.assign({
    background: TK.card,
    borderRadius: '20px',
    padding: '14px 16px',
    margin: '12px 18px',
    boxShadow: CARD_SHADOW,
  }, extra || {});
}

// 整列到底、內容自己貼邊的卡（表格用）。
export function cardFlush(extra) {
  return card(Object.assign({ padding: '0', overflow: 'hidden' }, extra || {}));
}

function btnBase(extra) {
  return Object.assign({
    display: 'block',
    width: '100%',
    border: '0',
    borderRadius: '14px',
    fontFamily: SANS,
    fontSize: '15px',
    fontWeight: '700',
    padding: '13px 0',
    letterSpacing: '1px',
    boxShadow: LIFT,
    cursor: 'pointer',
  }, extra || {});
}

// 主要動作：打食物、儲存。
export function solidBtn(extra) {
  return btnBase(Object.assign({ background: TK.ink, color: TK.paper }, extra || {}));
}

// 次要動作：＋100、填 200。
export function ghostBtn(extra) {
  return btnBase(Object.assign({ background: TK.card, color: TK.ink }, extra || {}));
}

// 藍色動作：存、確認。白字只能壓在 accentDeep 上（accent 只有 4.06:1）。
export function blueBtn(extra) {
  return btnBase(Object.assign({ background: TK.accentDeep, color: '#fff' }, extra || {}));
}

// 凹下去的輸入框，和凸起的按鈕成對。
export function sunkInput(extra) {
  return Object.assign({
    background: TK.cardSunk,
    border: '0',
    borderRadius: '14px',
    color: TK.ink,
    boxShadow: SUNK,
    padding: '10px 12px',
  }, extra || {});
}

// 標籤膠囊：餐別、狀態。
export function pill(extra) {
  return Object.assign({
    display: 'inline-block',
    borderRadius: '999px',
    background: TK.onBoard,
    padding: '2px 11px',
    fontSize: '13px',
    fontWeight: '700',
    letterSpacing: '1px',
  }, extra || {});
}

// 區塊標題：卡片之間的那一行小字。不再畫分隔線——層次由卡片的縫負責。
export function sectionLabelStyle(extra) {
  return Object.assign({
    fontSize: '13px',
    fontWeight: '700',
    color: TK.ink70,
    letterSpacing: '2px',
    padding: '16px 22px 2px',
  }, extra || {});
}
