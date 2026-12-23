// 「我在看哪一塊」要活過切日期。
//
// 為什麼需要這個檔：切日期走 index.html 的 setDate() → mountScreen()，而 mountScreen()
// 會 unmount、清空 DOM、重新跑一次畫面模組的 mount()。每支畫面的 state 都宣告在 mount()
// 函式**裡面**，所以 mount 一重跑，那些 binding 全部重新初始化。程式裡**沒有**任何一行
// 「把 source 設回 gym」——重設是 mount 本身造成的，所以用搜尋找不到。
//
// 存 localStorage 而不是 sessionStorage：2026-12-11 Tang 裁決「關掉 app 再開也要記得」。
// 她的機器就是家用那一台、量的指標也固定，這是長期偏好不是臨時檢視。
//
// 只放「使用者選的檢視狀態」。輸入中的草稿、已選未存的清單、搜尋字、已選照片一律不放——
// 那些是「對某一天做的事」，跟著日期走掉才合理。

import { scopedKey, onScopeChange } from './scope.js';

const NAME = 'viewPrefs';

let cache = null;
onScopeChange(() => { cache = null; });

function load() {
  if (cache) return cache;
  cache = {};
  try {
    const raw = localStorage.getItem(scopedKey(NAME));
    if (raw) {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) cache = obj;
    }
  } catch (err) {
    // 無痕模式、配額滿、或上一版寫壞的 JSON。偏好讀不到就是回預設值，不該讓畫面掛掉。
  }
  return cache;
}

// allowed 是必填的白名單。少了它，localStorage 裡一個手改或舊版遺留的值
// （例如 source: 'xyz'）就會讓畫面渲染出空白，而且完全看不出原因。
export function viewPref(name, fallback, allowed) {
  const v = load()[name];
  if (!Array.isArray(allowed)) throw new Error('viewPref 要給 allowed 白名單：' + name);
  return allowed.indexOf(v) >= 0 ? v : fallback;
}

export function setViewPref(name, value) {
  const next = load();
  if (next[name] === value) return;
  next[name] = value;
  try {
    localStorage.setItem(scopedKey(NAME), JSON.stringify(next));
  } catch (err) {
    // 寫不進去也要讓 cache 生效——至少這次開著的期間還記得。
  }
}
