// Slim · 登入之後，這個帳號能不能用。畫面只是提示，真正的鎖是資料庫規則（fberrors.js）。
//
// store.access 四種值（設計 7.1）：
//   member   伺服器說在名單內
//   out      伺服器說不在名單。只有這一種可以說「你需要先取得同意」
//   offline  這次查不到，但這個帳號在這台裝置曾經通過 → 照常使用，連線後同步
//   unknown  這次查不到，也從未通過 → 不說沒被邀請，只說暫時連不上

import { prefixFor, deletingKey } from './scope.js';
import { fbFallback } from './fberrors.js';

const ASK_WAIT_MS = 10000;
const markKey = (uid) => `${prefixFor(uid)}passed`;

// 網路半通時 SDK 可能一直等。等太久就當成連不上，不讓人對著「確認中」發呆。
function withLimit(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Object.assign(new Error('等太久沒有回應'), { code: 'unavailable' }));
    }, ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export async function refreshAccess(store, storageArg, waitMs = ASK_WAIT_MS) {
  const storage = storageArg || globalThis.localStorage;
  const key = markKey(store.user.uid);
  const mark = (value) => {
    try { if (value) storage.setItem(key, value); else storage.removeItem(key); } catch (err) { /* 無痕模式 */ }
  };
  // 帳號刪到一半：這台裝置記得，或雲端說有，任一個成立就要接著刪。
  let stage = null;
  try {
    stage = storage.getItem(deletingKey(store.user.uid));
    store.deleting = !!stage;
    store.deleteUndo = stage === 'asked';   // 按過刪除，但一筆都還沒刪
  } catch (err) { /* 無痕模式 */ }
  try {
    const got = await withLimit(store.checkMembership(), waitMs);
    store.deleting = store.deleting || !!got.deleting;
    // 開始刪了沒有，以雲端記的為準：可能是別的裝置接著刪的。
    if (got.wiping) {
      store.deleteUndo = false;
      if (stage) try { storage.setItem(deletingKey(store.user.uid), 'wiping'); } catch (err) { /* 無痕模式 */ }
    } else if (got.deleting && !stage) store.deleteUndo = true;
    store.access = got.member ? 'member' : 'out';
    store.admin = !!(got.member && got.admin);
    mark(got.member ? (got.admin ? 'admin' : 'member') : null);
    delete store.fallbackReason;
  } catch (err) {
    let passed = null;
    try { passed = storage.getItem(key); } catch (e) { /* 無痕模式 */ }
    store.access = passed ? 'offline' : 'unknown';
    store.admin = passed === 'admin';
    store.fallbackReason = fbFallback(err);
  }
  return store.access;
}

export const canUse = (store) => !store.user || store.access === 'member' || store.access === 'offline';

// 打錯最常見的兩種：前後多了空白、大小寫不同。
export function cleanEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  return /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email) ? email : null;
}
