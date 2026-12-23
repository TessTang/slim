// Slim · Firestore 介面實作。只有在 firebase-config.js 存在時才會被載入。
// 集合路徑：users/{uid}/profile/me、users/{uid}/foods/{id}、users/{uid}/days/{date}、
//           users/{uid}/metrics/{date__source}。契約 §2。
//
// 四個 export 刻意切開，因為開機與登入是兩件事（契約 §2）：
//   probeAuth()          只探測，一行 popup 都沒有。開機走這條
//   interactiveSignIn()  只有使用者點擊才呼叫，popup 被擋就改整頁跳轉
//   createFirestoreStore() 收一個已經確認登入的 handle，自己不觸發任何登入
//   signOutOf()          登出。退回本機模式但人還在登入狀態時也要登得出來
//
// 回傳的 store 多幾個契約以外的東西：
//   store.checkMembership()、store.members  名單（見 access.js）
//   每個方法都被 guard() 包過：執行期間失敗 → 一行中文 toast ＋ 回一個安全的值，
//                            畫面照常重繪、她剛打的東西留在畫面上

import {
  DEFAULT_PROFILE, normalizeDay, metricDocId, newId, nowIso, METRIC_NUMBER_FIELDS,
} from './schema.js';
import { sortFoods } from './schema.js';
import { toast } from './ui.js';
import { ADMIN_EMAIL, firestoreErrorText } from './fberrors.js';

// 13.2.0 不是為了新功能，是為了 Firebase AI Logic：10.14.1 的 gstatic 上根本沒有
// firebase-ai.js（實測 404），最早出現在 11.8.0，而官方要求最低 12.17.0。
// 升到 13.2.0 一次到位。官方 CHANGELOG 查過 v11/v12/v13 的破壞性變更，
// 對 app/auth/firestore 這三顆沒有任何一條命中，所以只要換版號字串。
// 12.x 的版號在 gstatic 上不連續（12.20.0 不存在），要改版號先自己打一次看回不回 200。
const SDK = 'https://www.gstatic.com/firebasejs/13.2.0';

async function loadSdk() {
  const [app, auth, firestore, appCheck] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
    import(`${SDK}/firebase-app-check.js`),
  ]);
  return { app, auth, firestore, appCheck };
}

// reCAPTCHA Enterprise（主控台現名 Fraud Defense）的 site key。
// 這不是機密：它必然出現在送到瀏覽器的 JS 裡，保護來自「綁定網域」而不是保密。
// 真正的機密是本機開發的 debug token，那個東西一個字都不會進這個 repo（見下面）。
const RECAPTCHA_SITE_KEY = '6LdWJkQuAAAAAEdBX0mG6kpkPEYLq9DIufiv6qe-';
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

// 為什麼需要 App Check：Firebase 的 web 金鑰只「指認專案」，不授權
// （官方原文 "API keys ... not for authorization"）。而 repo 是公開的，
// 任何人抓走 firebase-config.js 就能用這個專案打 Gemini、花 Tess 的額度。
// Firestore 有安全規則加 uid 擋得住，Gemini 沒有「資料屬於誰」的概念，只能在門口擋。
// 2026-11-02 起 AI Logic 已自動全面強制，無有效 token 就是 403 PERMISSION_DENIED。
//
// 這支刻意不往外拋：App Check 建不起來（reCAPTCHA 被擋、網域沒註冊）只該讓 AI 打不通，
// 不可以連帶弄死開機與資料同步——那比 AI 用不了嚴重得多。
function initAppCheck(sdk, app) {
  const host = (typeof location === 'object' && location && location.hostname) || '';
  try {
    if (LOCAL_HOSTS.includes(host)) {
      // 官方做法：設成布林 true，SDK 自己在 Console 印一個 token 出來。
      // **刻意不寫任何 token 字串**——這是旗標不是 token，所以公開 repo 裡沒有機密。
      self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
      console.info(
        '[Slim] 本機開發模式：App Check 走 debug token。'
        + '下面 SDK 會印一行 "App Check debug token: ..."，'
        // 「偵錯符記」是繁中主控台對 debug token 的翻譯。這裡照抄畫面上的字，
        // 寫「debug 權杖」她會在選單裡找不到（2026-12-11 實際發生過）。
        + '把那串貼到 Firebase 主控台 → App Check → 應用程式 → slim 那列右邊的三點 → 管理偵錯符記，'
        + '登記之後這台電腦才打得通 Gemini。清掉瀏覽器資料會換一組，要重新登記。',
      );
    }
    return sdk.appCheck.initializeAppCheck(app, {
      provider: new sdk.appCheck.ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('[Slim] App Check 起不來，AI 會打不通（資料同步不受影響）：', err);
    return null;
  }
}

// AI 橋接要拿到同一顆 app 才附得上 App Check 權杖，而 app 只在 probeAuth 裡建一次。
// 所以在這裡記住它，讓 js/screens/ai.js 問得到。沒開機過就是 null。
let activeApp = null;

// 給 AI 橋接（契約 §0 的 D）用：回 { app, ai } 或 null。
// 這一層只管「把 SDK 跟 app 交出去」，模型、schema 與錯誤處理都在 D 那邊——
// 核心 A 不該知道 Gemini 的事。
export async function loadAi() {
  if (!activeApp) return null;
  const ai = await import(`${SDK}/firebase-ai.js`);
  return { app: activeApp, ai };
}

// 開機唯一允許走的路徑。初始化 app 與 auth、消化 redirect 回來的結果、
// 等一次 onAuthStateChanged，然後就回傳。有登入就有 user，沒有就是 null。
export async function probeAuth(config) {
  const sdk = await loadSdk();
  const app = sdk.app.initializeApp(config);
  // App Check 要在任何其他 Firebase 使用之前初始化，所以排在 getAuth 前面。
  initAppCheck(sdk, app);
  activeApp = app;
  const auth = sdk.auth.getAuth(app);

  // 從 signInWithRedirect 跳回來時，結果在這裡領。領不到不是錯，照常往下探測。
  let redirectError = null;
  try {
    await sdk.auth.getRedirectResult(auth);
  } catch (err) {
    redirectError = err;
  }

  const user = await new Promise((resolve) => {
    const stop = sdk.auth.onAuthStateChanged(auth, (u) => {
      stop();
      resolve(u || null);
    });
  });

  return { sdk, app, auth, user, redirectError };
}

// 只有使用者點擊才會進來。popup 被擋或被關掉就改走整頁跳轉；
// 跳轉會離開這個頁面，所以回傳 null 代表「還沒完成，等跳回來」。
export async function interactiveSignIn(handle) {
  const { sdk, auth } = handle;
  const provider = new sdk.auth.GoogleAuthProvider();
  // 每次都讓人選帳號，不然「換一個 Google 帳號」會直接登回原本那個。
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await sdk.auth.signInWithPopup(auth, provider);
    return result.user || null;
  } catch (err) {
    const code = err && err.code;
    if (code === 'auth/popup-blocked' || code === 'auth/popup-closed-by-user') {
      await sdk.auth.signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
}

// 退回本機模式時 store 是 LocalStore，但人還在 Firebase 的登入狀態裡。
// 沒有這個 export，她就只能靠清瀏覽器資料才登得出來。
export async function signOutOf(handle) {
  if (!handle || !handle.sdk) return null;
  await handle.sdk.auth.signOut(handle.auth);
  return null;
}

// 並行查詢的兩個陷阱，安全規則擋下讀取時會一起踩到（四個查詢同時失敗）：
//   1. Promise.all 在第一個 reject 就回，其餘的 reject 沒有人接 → unhandled rejection
//   2. 清單裡任何一支**同步**拋出，前面已經建好的 promise 也沒有人接
// 所以收的是 thunk 不是 promise：先全部包成非同步、等全部 settle、再拋第一個錯。
async function allOrFirstError(thunks) {
  const settled = await Promise.allSettled(thunks.map((fn) => (async () => fn())()));
  const bad = settled.find((r) => r.status === 'rejected');
  if (bad) throw bad.reason;
  return settled.map((r) => r.value);
}

export async function createFirestoreStore(handle) {
  const { sdk, app, auth, user } = handle;
  if (!user) throw new Error('createFirestoreStore 需要已經登入的使用者');
  // 不給 tabManager 的話，預設是單分頁模式：離線快取同時只有一個分頁「持有」，
  // 其他分頁要嘛等接手、要嘛退掉持久化（SDK 內建的訊息是 "Failed to obtain
  // exclusive access to the persistence layer"）。改成多分頁模式就沒有這個搶法。
  //
  // ⚠️ 2026-12-11 實測更正：我原本說「第二個分頁會整頁空白」——**那是錯的**。
  // 用舊寫法開兩個分頁做過受控實驗，兩邊都正常渲染（各 431 字），Console 也沒有
  // 相關訊息。所以 2026-12-10 那次白畫面**不是這一行造成的**，原因仍然不明。
  // 這個改法留著是因為它是官方給多分頁用的設定、代價極小，不是因為它修好了白畫面。
  const db = sdk.firestore.initializeFirestore(app, {
    localCache: sdk.firestore.persistentLocalCache({
      tabManager: sdk.firestore.persistentMultipleTabManager(),
    }),
  });
  const F = sdk.firestore;

  // 離線時 getDocs 不會拋錯：快取裡沒有就回一個空清單，長得跟「真的一筆都沒有」一樣。
  // 拿它去決定「要不要種起始食物」或「有沒有同名食物」會寫壞資料，所以當成讀取失敗。
  const notFromEmptyCache = (snap) => {
    if (snap.empty && snap.metadata && snap.metadata.fromCache) {
      const err = new Error('離線中，而且這台裝置沒有快取');
      err.code = 'unavailable';
      throw err;
    }
    return snap;
  };

  // setDoc／deleteDoc 的 promise 要等伺服器回覆才會完成，離線時永遠不會。
  // 但寫入當下就已經進了本機快取、連線後會自動送出，所以離線時不必等。
  // 太晚才失敗的（例如連線後被規則擋下）還是要講，不然那一筆會無聲消失。
  const ACK_WAIT_MS = 4000;
  const written = (promise) => {
    let left = false;
    const offline = typeof navigator === 'object' && navigator && navigator.onLine === false;
    const ack = promise.catch((err) => {
      if (!left) throw err;
      say(`剛才有一筆沒有存進雲端。${firestoreErrorText(err)}`);
    });
    const queued = new Promise((resolve) => {
      setTimeout(() => { left = true; resolve(); }, offline ? 0 : ACK_WAIT_MS);
    });
    return Promise.race([ack, queued]);
  };

  const myEmail = String(user.email || '').toLowerCase();
  const root = `users/${user.uid}`;
  const docRef = (...segs) => F.doc(db, root, ...segs);
  const colRef = (name) => F.collection(db, root, name);
  const deletionRef = () => docRef('meta', 'deletion');

  // raw 只管「跟 Firestore 講話」。模式、登入與錯誤處理都在下面那層。
  const raw = {
    async getProfile() {
      const snap = await F.getDoc(docRef('profile', 'me'));
      return { ...DEFAULT_PROFILE, ...(snap.exists() ? snap.data() : {}) };
    },
    async setProfile(patch) {
      const next = { ...patch, updatedAt: nowIso() };
      await written(F.setDoc(docRef('profile', 'me'), next, { merge: true }));
      return raw.getProfile();
    },

    async listFoods() {
      const snap = notFromEmptyCache(await F.getDocs(colRef('foods')));
      return sortFoods(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
    },
    async upsertFood(food) {
      const id = food.id || newId('food');
      const next = { ...food, id, updatedAt: nowIso() };
      await written(F.setDoc(docRef('foods', id), next));
      return next;
    },
    async bumpFoodUse(foodId) {
      await written(F.setDoc(
        docRef('foods', foodId),
        { useCount: F.increment(1), lastUsedAt: nowIso(), updatedAt: nowIso() },
        { merge: true },
      ));
    },
    async deleteFood(foodId) {
      await written(F.deleteDoc(docRef('foods', foodId)));
    },

    async getDay(date) {
      const snap = await F.getDoc(docRef('days', date));
      return normalizeDay(snap.exists() ? snap.data() : null, date);
    },
    async setDay(date, day) {
      const next = { ...normalizeDay(day, date), date, updatedAt: nowIso() };
      await written(F.setDoc(docRef('days', date), next));
      return next;
    },
    async listDays(fromDate, toDate) {
      const q = F.query(
        colRef('days'),
        F.where('date', '>=', fromDate),
        F.where('date', '<=', toDate),
        F.orderBy('date'),
      );
      const snap = await F.getDocs(q);
      return snap.docs.map((d) => normalizeDay(d.data(), d.id));
    },

    // 一台一份文件逐一讀，不用查詢：離線時查詢會回「沒有」，直接讀才會說讀不到。
    async getMetrics(date, ids = ['gym', 'home']) {
      const got = await allOrFirstError(ids.map((id) => () => F.getDoc(docRef('metrics', metricDocId({ date, source: id })))));
      return Object.fromEntries(ids.map((id, i) => [id, got[i].exists() ? got[i].data() : null]));
    },
    async setMetric(metric) {
      const next = { ...metric, note: metric.note || '', updatedAt: nowIso() };
      for (const f of METRIC_NUMBER_FIELDS) {
        if (next[f] === undefined) next[f] = null;
      }
      await written(F.setDoc(docRef('metrics', metricDocId(next)), next));
      return next;
    },
    async deleteMetric(date, source) {
      await written(F.deleteDoc(docRef('metrics', metricDocId({ date, source }))));
    },
    async listMetrics(fromDate, toDate) {
      const q = F.query(
        colRef('metrics'),
        F.where('date', '>=', fromDate),
        F.where('date', '<=', toDate),
        F.orderBy('date'),
      );
      const snap = await F.getDocs(q);
      return snap.docs.map((d) => d.data());
    },

    async exportAll() {
      const [profile, foods, daySnap, metricSnap] = await allOrFirstError([
        // 匯出一律問伺服器。離線時的快取可能只有一部分，匯出來卻長得像完整備份，
        // 等到要還原才發現少了幾個月，那時已經來不及了。
        () => F.getDocFromServer(docRef('profile', 'me')),
        () => F.getDocsFromServer(colRef('foods')),
        () => F.getDocsFromServer(colRef('days')),
        () => F.getDocsFromServer(colRef('metrics')),
      ]);
      return {
        profile: { ...DEFAULT_PROFILE, ...(profile.exists() ? profile.data() : {}) },
        foods: sortFoods(foods.docs.map((d) => ({ ...d.data(), id: d.id }))),
        days: daySnap.docs.map((d) => normalizeDay(d.data(), d.id)).sort((a, b) => a.date.localeCompare(b.date)),
        metrics: metricSnap.docs.map((d) => d.data()).sort((a, b) => a.date.localeCompare(b.date)),
        exportedAt: nowIso(),
      };
    },
    async importAll(obj) {
      const counts = { foods: 0, days: 0, metrics: 0 };
      if (!obj || typeof obj !== 'object') return counts;
      if (obj.profile) await raw.setProfile(obj.profile);
      for (const f of Array.isArray(obj.foods) ? obj.foods : []) {
        await raw.upsertFood(f);
        counts.foods += 1;
      }
      for (const d of Array.isArray(obj.days) ? obj.days : []) {
        if (!d || !d.date) continue;
        await raw.setDay(d.date, d);
        counts.days += 1;
      }
      for (const m of Array.isArray(obj.metrics) ? obj.metrics : []) {
        if (!m || !m.date || !m.source) continue;
        await raw.setMetric(m);
        counts.metrics += 1;
      }
      return counts;
    },
  };

  // ---- 執行期間的失敗不可以弄死畫面 ----
  //
  // 她中途把規則改壞、或離線、或登入過期，Firestore 的每一個讀寫都會 reject。
  // 這些呼叫散在五個畫面的 onclick 裡，沒有人接，於是畫面停在一半、她剛打的東西看不出有沒有存進去。
  // 所以在這一層一次接完：一行中文 toast ＋ 回一個**符合契約形狀**的安全值，
  // 畫面照常重繪、輸入留在原處。契約 §2 的回傳形狀就是這張表的依據。
  const SAFE = {
    getProfile: () => ({ ...DEFAULT_PROFILE }),
    setProfile: (patch) => ({ ...DEFAULT_PROFILE, ...patch }),
    listFoods: () => [],
    upsertFood: (food) => ({ ...food, id: food.id || newId('food') }),
    bumpFoodUse: () => undefined,
    deleteFood: () => undefined,
    getDay: (date) => normalizeDay(null, date),
    setDay: (date, day) => ({ ...normalizeDay(day, date), date }),
    listDays: () => [],
    getMetrics: (date, ids = ['gym', 'home']) => Object.fromEntries(ids.map((id) => [id, null])),
    setMetric: (metric) => ({ ...metric }),
    deleteMetric: () => undefined,
    listMetrics: () => [],
    exportAll: () => ({
      profile: { ...DEFAULT_PROFILE }, foods: [], days: [], metrics: [], exportedAt: nowIso(),
    }),
    importAll: () => ({ foods: 0, days: 0, metrics: 0 }),
  };

  // 同一個錯誤在一次操作裡會連環出現（例如 setDay 之後接 bumpFoodUse）。
  // 連吐三四個一樣的 toast 只會蓋住畫面，所以同一句話六秒內只講一次。
  let lastSaid = '';
  let lastSaidAt = 0;
  function say(text) {
    const now = Date.now();
    if (text === lastSaid && now - lastSaidAt < 6000) return;
    lastSaid = text;
    lastSaidAt = now;
    toast(text, 'alert');
  }

  const store = {
    mode: 'firestore',
    configured: true,
    user: { uid: user.uid, email: user.email || '', displayName: user.displayName || '', photoURL: user.photoURL || '' },

    // 問這個帳號在不在名單。失敗直接往上拋，由 access.js 分辨「不在名單」與「問不到」。
    // 一定要問伺服器：離線快取可能是舊的，拿它說「你沒被邀請」會冤枉人。
    async checkMembership() {
      const [member, gone] = await allOrFirstError([
        () => F.getDocFromServer(F.doc(db, 'allowlist', myEmail)),
        () => F.getDocFromServer(deletionRef()),
      ]);
      // 管理者不必寫在名單裡，免得把自己鎖在外面。
      const admin = myEmail === ADMIN_EMAIL;
      return { member: admin || member.exists(), admin, deleting: gone.exists(), wiping: gone.exists() && gone.data().wiping === true };
    },

    // 成員名單，只有管理者用得到。名單是「誰能進來」，所以每一步都等伺服器回覆才算數。
    members: {
      async list() {
        const snap = await F.getDocsFromServer(F.collection(db, 'allowlist'));
        const rows = snap.docs.map((d) => ({ email: d.id, ...d.data() }));
        if (!rows.some((x) => x.email === myEmail)) rows.push({ email: myEmail });
        return rows.sort((a, b) => a.email.localeCompare(b.email));
      },
      add: (email) => F.setDoc(F.doc(db, 'allowlist', email), { addedAt: nowIso() }),
      remove: (email) => F.deleteDoc(F.doc(db, 'allowlist', email)),
    },

    // 登出與刪除帳號用的（流程在 account.js）。這裡都等伺服器真的回覆，不用 written()。
    account: {
      async reauth() {
        const provider = new sdk.auth.GoogleAuthProvider();
        provider.setCustomParameters({ login_hint: user.email || '' });
        await sdk.auth.reauthenticateWithPopup(auth.currentUser, provider);
      },
      // 還沒送到伺服器的寫入都送完了嗎。等到 ms 還沒完就回 false。
      flushed: (ms) => Promise.race([
        F.waitForPendingWrites(db).then(() => true, () => true),
        new Promise((resolve) => { setTimeout(() => resolve(false), ms); }),
      ]),
      // 合併寫入：別的裝置可能已經記下「開始刪了」，不能把它蓋掉。
      begin: () => F.setDoc(deletionRef(), { startedAt: F.serverTimestamp() }, { merge: true }),
      // 真的要動手刪資料之前改成這個，所有裝置就都知道不能反悔了。
      seal: () => F.setDoc(deletionRef(), { startedAt: F.serverTimestamp(), wiping: true }),
      unmark: () => F.deleteDoc(deletionRef()),
      // 「刪除中」的標記最後才刪，中途斷掉下次才接得下去。
      async wipe() {
        for (const name of ['days', 'metrics', 'foods', 'profile']) {
          const { docs } = await F.getDocsFromServer(colRef(name));
          for (let i = 0; i < docs.length; i += 400) {
            const batch = F.writeBatch(db);
            docs.slice(i, i + 400).forEach((d) => batch.delete(docRef(name, d.id)));
            await batch.commit();
          }
        }
        await F.deleteDoc(deletionRef());
      },
      removeUser: () => sdk.auth.deleteUser(auth.currentUser),
      // 清掉這台裝置的離線快取。別的分頁還開著時清不掉，不算失敗。之後要重新整理頁面。
      forget: () => Promise.race([
        F.terminate(db).then(() => F.clearIndexedDbPersistence(db)).catch(() => {}),
        new Promise((resolve) => { setTimeout(resolve, 3000); }),
      ]),
    },

    async signIn() { return store.user; },
    async signOut() {
      await sdk.auth.signOut(auth);
      store.user = null;
      return null;
    },
  };

  for (const name of Object.keys(SAFE)) {
    store[name] = async (...args) => {
      try {
        return await raw[name](...args);
      } catch (err) {
        say(firestoreErrorText(err));
        store.lastError = { code: err && err.code ? String(err.code) : '', message: String((err && err.message) || err) };
        return SAFE[name](...args);
      }
    };
  }

  // 「先讀再寫」一律走這一組，不走上面那組。
  // 上面那組讀取失敗時會回一個空的 Day，拿它加一筆再存回去，等於用空白蓋掉當天全部紀錄。
  // 這一組讀不到就拋出，寫入那一行根本不會執行。err.message 已經是給人看的中文。
  store.strict = {};
  for (const name of Object.keys(SAFE)) {
    store.strict[name] = async (...args) => {
      try {
        return await raw[name](...args);
      } catch (err) {
        store.lastError = { code: err && err.code ? String(err.code) : '', message: String((err && err.message) || err) };
        const out = new Error(firestoreErrorText(err));
        out.code = store.lastError.code;
        throw out;
      }
    };
  }

  return store;
}
