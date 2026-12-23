// Slim · 切換畫面用的位置。每次切換都給新畫面一個自己的容器：
// 網路慢的時候，前一個畫面可能切走之後才讀完，它只會畫在已經拿掉的容器裡，蓋不到現在這一頁。

import { el, clear } from './ui.js';

export function createSlot(host) {
  let turn = 0;
  let leave = null;
  return {
    open() {
      const mine = turn += 1;
      if (leave) try { leave(); } catch (err) { console.warn('unmount 失敗', err); }
      leave = null;
      clear(host);
      const box = el('div');
      host.appendChild(box);
      return {
        box,
        live: () => mine === turn,
        // 晚到的畫面立刻收掉，不留下監聽與計時器。
        onLeave(fn) { if (typeof fn !== 'function') return; if (mine === turn) leave = fn; else fn(); },
      };
    },
  };
}
