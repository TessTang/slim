// 把這個檔複製成 firebase-config.js，再把下面六個值換成你自己專案的。
// 取得方式見 README.md 第 2 節（Firebase 主控台 → 專案設定 → 你的應用程式 → SDK 設定與配置）。
//
// 沒有 firebase-config.js 時 Slim 不會壞掉，會自動改用本機儲存（資料只留在這台裝置的瀏覽器裡）。
// 這份 web config 本來就設計成可以公開，真正的鎖在 Firestore 安全規則（README 第 3 節）。

export const firebaseConfig = {
  apiKey: 'AIzaSyDuVHG1gBRmTQMdN8yDJg0qmDai_26jobM',
  authDomain: 'slim-3dea2.firebaseapp.com',
  projectId: 'slim-3dea2',
  storageBucket: 'slim-3dea2.firebasestorage.app',
  messagingSenderId: '598399148053',
  appId: '1:598399148053:web:d77830d622b49224d12e1c',
};
