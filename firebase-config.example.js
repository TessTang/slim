// 把這個檔複製成 firebase-config.js，再把下面六個值換成你自己專案的。
// 取得方式見 README.md 第 2 節（Firebase 主控台 → 專案設定 → 你的應用程式 → SDK 設定與配置）。
//
// 沒有 firebase-config.js 時 Slim 不會壞掉，會自動改用本機儲存（資料只留在這台裝置的瀏覽器裡）。
// 這份 web config 本來就設計成可以公開，真正的鎖在 Firestore 安全規則（README 第 3 節）。

export const firebaseConfig = {
  apiKey: 'AIzaSy...換成你的',
  authDomain: 'your-project.firebaseapp.com',
  projectId: 'your-project',
  storageBucket: 'your-project.firebasestorage.app',
  messagingSenderId: '000000000000',
  appId: '1:000000000000:web:0000000000000000000000',
};
