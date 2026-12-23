// Slim · 這台裝置上的資料屬於哪一個帳號。
//
// 兩個人共用一台裝置時，本機資料、看畫面的偏好、AI 報告都不可以互相看到，所以鍵名帶 uid。
// 沒有設定 Firebase 的單機用法沒有帳號，沿用原本的鍵名。
//
// 多人版之前留下來的資料沒有帳號。它只複製給一個帳號（claimLegacy），原本那份不刪；
// 只有 AI 結果是搬過去，因為登出時要能真的清掉它。

const PREFIX = 'slim:';
const CLAIMED = `${PREFIX}legacyOwner`;
const LEGACY_NAMES = ['profile', 'foods', 'days', 'metrics', 'viewPrefs', 'aiResult:reply', 'aiResult:report'];

let current = '';
const listeners = new Set();

export const prefixFor = (uid) => (uid ? `${PREFIX}u:${uid}:` : PREFIX);
export const scopedKey = (name) => prefixFor(current) + name;

// 換帳號時，記在記憶體裡的東西也要丟掉，不然會看到上一個人的。
export const onScopeChange = (fn) => { listeners.add(fn); };
export function setScope(uid) {
  const next = uid || '';
  if (next === current) return;
  current = next;
  listeners.forEach((fn) => fn());
}

// 把沒有帳號的舊資料複製給這個帳號。已經被別的帳號認領過就不動，這個帳號自己已有的也不蓋。
export function claimLegacy(uid, storageArg) {
  if (!uid) return false;
  try {
    const storage = storageArg || globalThis.localStorage;
    const owner = storage.getItem(CLAIMED);
    if (owner) return owner === uid;
    for (const name of LEGACY_NAMES) {
      const raw = storage.getItem(PREFIX + name);
      const mine = prefixFor(uid) + name;
      if (raw !== null && storage.getItem(mine) === null) storage.setItem(mine, raw);
      if (name.startsWith('aiResult:')) storage.removeItem(PREFIX + name);
    }
    storage.setItem(CLAIMED, uid);
    return true;
  } catch (err) {
    return false;   // 無痕模式或空間滿了：舊資料還在原地，下次再試
  }
}
