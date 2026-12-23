// Slim · Firestore 失敗模式的唯一登記處。純字串與純函式，不碰 DOM、不碰 SDK。
//
// 為什麼要有這個檔：Firebase 路徑上的失敗以前被當成致命錯誤，整個 App 就死掉。
// 那個前提是錯的——Firebase 只是同步層，它掛掉時 App 必須退回本機模式繼續完整可用，
// 並且把「發生什麼事、下一步怎麼做」講清楚。講清楚需要一份對照表，就是這一份。
//
// 三個消費端共用它，所以同一個錯誤在任何地方的說法都一樣：
//   js/store.js    開機探測失敗時把 {code, message} 記成 fallbackReason
//   js/firebase.js 執行期間的讀寫失敗，用一行中文 toast
//   js/panel.js    面板與頂部橫幅的長版說明、規則全文、複製鈕

// 貼進 Firebase 主控台的規則全文，唯一來源。面板的「複製規則」用這一份，README 第 3 節照抄（測試會比對）。
// 用模擬器測過六種身分對自己與別人的資料的讀寫刪；改了要重測。
// 管理者只有這一個帳號。規則裡也寫同一個，改的時候兩邊一起改（測試會比對）。
export const ADMIN_EMAIL = 'z8937200@gmail.com';

export const FIRESTORE_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function signedIn() {
      return request.auth != null && request.auth.token.email_verified == true;
    }
    function myEmail() { return request.auth.token.email.lower(); }
    function isAdmin() {
      return signedIn() && myEmail() == 'z8937200@gmail.com';
    }
    function invited() {
      return isAdmin() || (signedIn() && exists(/databases/$(database)/documents/allowlist/$(myEmail())));
    }
    match /allowlist/{email} {
      allow get: if signedIn() && (email == myEmail() || isAdmin());
      allow list, create, update: if isAdmin();
      allow delete: if isAdmin() && email != myEmail();
    }
    match /users/{uid}/{document=**} {
      allow read, delete: if signedIn() && request.auth.uid == uid;
      allow create, update: if invited() && request.auth.uid == uid;
    }
    match /users/{uid}/meta/deletion {
      allow create, update: if signedIn() && request.auth.uid == uid
        && request.resource.data.keys().hasOnly(['startedAt', 'wiping'])
        && request.resource.data.startedAt is timestamp
        && request.resource.data.get('wiping', true) == true
        && (resource == null || !('wiping' in resource.data) || 'wiping' in request.resource.data);
    }
  }
}`;

export const RULES_WHERE = 'Firebase Console → Firestore Database → 規則（Rules）→ 貼上 → 發布';

export const RULES_WHY = '只有名單裡的人能新增與修改，而且只碰得到自己那一支資料。'
  + '讀取與刪除不看名單，所以被移除的人仍然拿得回、刪得掉自己的資料。';

// 一行版：toast 用。看得懂、不必往下捲。
const ONE_LINER = {
  'permission-denied': '資料庫的安全規則擋住了這次存取，沒有讀到也沒有存進去。請聯絡站長，確認你還在成員名單裡。',
  unauthenticated: '登入狀態過期了，Firestore 不收這次存取。重新登入一次就會接上。',
  unavailable: '連不到 Firestore，可能是離線或網路被擋。先存在這台裝置，連上之後再同步。',
  'failed-precondition': 'Firestore 資料庫還沒建立好，所以存取不了。請聯絡站長。',
};

// 長版：面板與橫幅用。title 是一句中文，steps 是照著做就會好的步驟。
const GUIDANCE = {
  'permission-denied': {
    title: 'Firestore 的安全規則擋住了存取。可能是規則還沒發布，設好之後重新整理就會接上。',
    rules: true,
    steps: [RULES_WHERE],
  },
  unauthenticated: {
    title: '這次存取沒有被 Firestore 認成已登入。登入狀態可能過期了。',
    rules: false,
    steps: ['在這個面板按一次「登出」，再按「登入 Google」。'],
  },
  unavailable: {
    title: '連不到 Firestore，可能是離線，也可能是網路把它擋掉了。連上線之後重新整理就會接上。',
    rules: false,
    steps: ['確認網路通了，再重新整理這個頁面。'],
  },
  'failed-precondition': {
    title: 'Firestore 資料庫還沒建立。通常是 Firebase 專案只開了 Authentication，沒有建資料庫。',
    rules: false,
    steps: [
      'Firebase Console → Firestore Database → 建立資料庫，位置選 asia-east1（台灣）。',
      '建好之後回來設規則，再重新整理這個頁面。',
    ],
  },
};

// 這些是「正常狀態」不是故障，面板不該把它們當錯誤講。
const QUIET = ['not-signed-in', 'config-missing'];

export const isQuietReason = (reason) => !reason || QUIET.includes(reason.code);

// 模組化 SDK 的 FirestoreError.code 是 'permission-denied' 這種形狀，
// Auth 的是 'auth/popup-blocked'。有些包裝過的錯誤會多一層前綴，剝掉再比。
// 完全沒有 code 的（例如自己 throw 的 Error）就從訊息認那句一定會出現的英文。
export function fbErrorCode(err) {
  const raw = String((err && err.code) || '').trim();
  if (raw) {
    if (raw.startsWith('auth/')) return raw;
    const tail = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
    return tail || 'unknown';
  }
  const msg = String((err && err.message) || err || '');
  if (/Missing or insufficient permissions/i.test(msg)) return 'permission-denied';
  return 'unknown';
}

export function fbErrorMessage(err) {
  const msg = String((err && err.message) || err || '').trim();
  return msg || '沒有錯誤訊息';
}

// store.fallbackReason 的形狀。結構化是刻意的：面板要靠 code 分流，
// 而原始訊息在沒收錄的錯誤上是唯一的線索，不能丟掉。
export function fbFallback(err, codeOverride) {
  return {
    code: codeOverride || fbErrorCode(err),
    message: fbErrorMessage(err),
  };
}

// 執行期間讀寫失敗時的一行中文。沒收錄的照舊附原文。
export function firestoreErrorText(err) {
  const code = fbErrorCode(err);
  if (ONE_LINER[code]) return ONE_LINER[code];
  return `Firestore 存取失敗：${fbErrorMessage(err)}`;
}

// 面板與橫幅的長版。沒收錄就回 null，由呼叫端照舊附原文。
export function firestoreGuidance(code) {
  return GUIDANCE[code] || null;
}
