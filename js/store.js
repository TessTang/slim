// Slim · 資料層。契約 §2。
// createStore() 自動選模式：有 firebase-config.js、已經登入、而且**第一次讀取真的讀得到**
// 才用 firestore；其餘一律退回 local。
// 沒有 firebase-config.js 時整個 App 仍然完整可用，這是刻意的（可離線、可單機試）。
//
// 這裡的前提只有一條，而且是從兩次把 Tess 鎖死的事故裡換來的：
// **Firebase 路徑上的任何失敗都不是致命的。** 它只是同步層，掛掉就退回本機、照常全功能，
// 並且把「發生什麼事、下一步怎麼做」結構化地留在 store.fallbackReason 裡給介面講出來。

import {
  DEFAULT_PROFILE, emptyDay, normalizeDay, emptyMetric, metricDocId,
  newId, nowIso, METRIC_NUMBER_FIELDS,
} from './schema.js';
import { fbFallback } from './fberrors.js';

const PREFIX = 'slim:';
const K_PROFILE = `${PREFIX}profile`;
const K_FOODS = `${PREFIX}foods`;
const K_DAYS = `${PREFIX}days`;
const K_METRICS = `${PREFIX}metrics`;

export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function usableStorage(candidate) {
  try {
    const s = candidate || globalThis.localStorage;
    if (!s) return memoryStorage();
    const probe = `${PREFIX}__probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch (err) {
    return memoryStorage();
  }
}

function sortFoods(list) {
  return list.slice().sort((a, b) => {
    const d = (b.useCount || 0) - (a.useCount || 0);
    if (d !== 0) return d;
    return String(a.name).localeCompare(String(b.name), 'zh-Hant');
  });
}

function normalizeFood(raw) {
  const basis = raw.basis === 'perServing' ? 'perServing' : 'per100g';
  return {
    id: raw.id || newId('food'),
    name: String(raw.name || '').trim(),
    brand: raw.brand || null,
    basis,
    servingLabel: raw.servingLabel || null,
    servingGrams: Number.isFinite(raw.servingGrams) ? raw.servingGrams : null,
    kcal: Number(raw.kcal) || 0,
    protein: Number(raw.protein) || 0,
    fat: Number(raw.fat) || 0,
    carb: Number(raw.carb) || 0,
    sodium: Number.isFinite(raw.sodium) ? raw.sodium : null,
    defaultAmount: Number.isFinite(raw.defaultAmount) ? raw.defaultAmount : (basis === 'perServing' ? 1 : 100),
    // 預設份量用哪個單位算。per100g 的東西本來就只有克；perServing 的東西
    // 只有在知道「一份幾克」時才准用克（不然換算不出來）。見 nutrition.defaultPortion。
    defaultUnit: raw.defaultUnit === 'g' || raw.defaultUnit === 'serving'
      ? raw.defaultUnit
      : (basis === 'perServing' ? 'serving' : 'g'),
    source: raw.source === 'ai' || raw.source === 'manual' ? raw.source : 'label',
    useCount: Number.isFinite(raw.useCount) ? raw.useCount : 0,
    // 最後一次真的吃到它。normalizeFood 是白名單，少寫這一欄的話
    // 匯出再匯入之後全部東西都會變成「很少吃」（importAll 走的是 upsertFood）。
    lastUsedAt: typeof raw.lastUsedAt === 'string' ? raw.lastUsedAt : null,
    updatedAt: raw.updatedAt || nowIso(),
  };
}

function normalizeMetric(raw) {
  const out = emptyMetric(raw.date, raw.source === 'home' ? 'home' : 'gym');
  for (const f of METRIC_NUMBER_FIELDS) {
    if (Number.isFinite(raw[f])) out[f] = raw[f];
  }
  out.note = typeof raw.note === 'string' ? raw.note : '';
  out.updatedAt = raw.updatedAt || nowIso();
  return out;
}

export function createLocalStore(storageArg) {
  const storage = usableStorage(storageArg);

  const read = (key, fallback) => {
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  };
  const write = (key, value) => { storage.setItem(key, JSON.stringify(value)); };

  const store = {
    mode: 'local',
    configured: false,
    user: null,

    async signIn() { return null; },
    async signOut() { return null; },

    async getProfile() {
      const got = read(K_PROFILE, null);
      if (got) return { ...DEFAULT_PROFILE, ...got };
      const fresh = { ...DEFAULT_PROFILE, updatedAt: nowIso() };
      write(K_PROFILE, fresh);
      return fresh;
    },
    async setProfile(patch) {
      const current = await store.getProfile();
      const next = { ...current, ...patch, updatedAt: nowIso() };
      write(K_PROFILE, next);
      return next;
    },

    async listFoods() {
      const map = read(K_FOODS, {});
      return sortFoods(Object.values(map));
    },
    async upsertFood(food) {
      const map = read(K_FOODS, {});
      const next = normalizeFood({ ...food, updatedAt: nowIso() });
      map[next.id] = next;
      write(K_FOODS, map);
      return next;
    },
    async bumpFoodUse(foodId) {
      const map = read(K_FOODS, {});
      const hit = map[foodId];
      if (!hit) return;
      hit.useCount = (Number(hit.useCount) || 0) + 1;
      // lastUsedAt 跟 updatedAt 要分開：updatedAt 編輯食物也會動，
      // 拿它當「最近吃過」會讓剛改過名字的東西誤判成常吃。
      hit.lastUsedAt = nowIso();
      hit.updatedAt = nowIso();
      write(K_FOODS, map);
    },
    async deleteFood(foodId) {
      const map = read(K_FOODS, {});
      delete map[foodId];
      write(K_FOODS, map);
    },

    async getDay(date) {
      const map = read(K_DAYS, {});
      return normalizeDay(map[date], date);
    },
    async setDay(date, day) {
      const map = read(K_DAYS, {});
      const next = { ...normalizeDay(day, date), date, updatedAt: nowIso() };
      map[date] = next;
      write(K_DAYS, map);
      return next;
    },
    async listDays(fromDate, toDate) {
      const map = read(K_DAYS, {});
      return Object.keys(map)
        .filter((d) => d >= fromDate && d <= toDate)
        .sort()
        .map((d) => normalizeDay(map[d], d));
    },

    async getMetrics(date) {
      const map = read(K_METRICS, {});
      const gym = map[`${date}__gym`];
      const home = map[`${date}__home`];
      return {
        gym: gym ? normalizeMetric(gym) : null,
        home: home ? normalizeMetric(home) : null,
      };
    },
    async setMetric(metric) {
      const map = read(K_METRICS, {});
      const next = { ...normalizeMetric(metric), updatedAt: nowIso() };
      map[metricDocId(next)] = next;
      write(K_METRICS, map);
      return next;
    },
    async listMetrics(fromDate, toDate) {
      const map = read(K_METRICS, {});
      return Object.values(map)
        .filter((m) => m.date >= fromDate && m.date <= toDate)
        .map(normalizeMetric)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.source.localeCompare(b.source)));
    },

    async exportAll() {
      const dayMap = read(K_DAYS, {});
      const metricMap = read(K_METRICS, {});
      return {
        profile: await store.getProfile(),
        foods: sortFoods(Object.values(read(K_FOODS, {}))),
        days: Object.keys(dayMap).sort().map((d) => normalizeDay(dayMap[d], d)),
        metrics: Object.values(metricMap).map(normalizeMetric)
          .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.source.localeCompare(b.source))),
        exportedAt: nowIso(),
      };
    },
    async importAll(obj) {
      const counts = { foods: 0, days: 0, metrics: 0 };
      if (!obj || typeof obj !== 'object') return counts;
      if (obj.profile) await store.setProfile(obj.profile);
      for (const f of Array.isArray(obj.foods) ? obj.foods : []) {
        await store.upsertFood(f);
        counts.foods += 1;
      }
      for (const d of Array.isArray(obj.days) ? obj.days : []) {
        if (!d || !d.date) continue;
        await store.setDay(d.date, d);
        counts.days += 1;
      }
      for (const m of Array.isArray(obj.metrics) ? obj.metrics : []) {
        if (!m || !m.date || !m.source) continue;
        await store.setMetric(m);
        counts.metrics += 1;
      }
      return counts;
    },
  };

  // 本機模式沒有「連不上」這種失敗，所以兩組是同一組。契約 §2 的 strict 見 js/firebase.js。
  store.strict = store;
  return store;
}

const defaultLoadConfig = async () => {
  const mod = await import('../firebase-config.js');
  return mod.firebaseConfig || mod.default || null;
};
const defaultLoadFirebase = () => import('./firebase.js');

// 四種狀態，不是兩種：
//   (a) 沒設定檔          → local，configured false
//   (b) 有設定檔、沒登入  → local，configured true，signIn() 是真的會登入的那一個
//   (c) 有設定檔、已登入、探測讀得到 → firestore
//   (d) 有設定檔、已登入、探測讀不到 → local，configured true，**user 保留**，
//                                      fallbackReason 記下 code 與原文
//
// (b) 曾經被塌成「本機模式」，而面板用 mode 判斷登入鈕能不能按，於是她永遠按不到登入 → 死結。
// (d) 是第二次的死結：store 建得起來，第一次實際讀取才撞權限錯，而那個錯沒有人接，
// 整頁變成「啟動失敗」。所以現在**建好就先探測一次**，在這裡失敗就退回本機，
// 絕不讓它流到畫面上。契約 §2。
export async function createStore(options = {}) {
  const local = () => createLocalStore(options.storage);
  if (options.forceLocal) return local();

  const loadConfig = options.loadConfig || defaultLoadConfig;
  const loadFirebase = options.loadFirebase || defaultLoadFirebase;

  let config = null;
  try {
    const got = await loadConfig();
    if (got && got.projectId) config = got;
  } catch (err) {
    config = null;   // 沒放設定檔是常態，不是錯誤，不必留原文給她看
  }
  if (!config) return local();

  // 退回本機，但該留的都留著：她確實登入了，這件事不可以丟。
  const asConfigured = (reason, user) => {
    const s = local();
    s.configured = true;
    s.projectId = config.projectId;
    if (reason) s.fallbackReason = reason;
    if (user) s.user = user;
    return s;
  };

  let fb = null;
  let handle = null;
  try {
    fb = await loadFirebase();
    handle = await fb.probeAuth(config);
  } catch (err) {
    return asConfigured(fbFallback(err));
  }

  const who = handle.user
    ? {
      uid: handle.user.uid,
      email: handle.user.email || '',
      displayName: handle.user.displayName || '',
    }
    : null;

  const withSignOut = (s) => {
    s.signOut = async () => {
      await fb.signOutOf(handle);
      s.user = null;
      return null;
    };
    return s;
  };

  if (who) {
    try {
      const store = await fb.createFirestoreStore(handle);
      // 建得起來不代表讀得到。安全規則是預設的全部拒絕時，store 一切正常，
      // 第一次 getDoc 才會拋 permission-denied——所以這一行探測是整個修正的核心。
      await store.probe();
      store.configured = true;
      store.projectId = config.projectId;
      return store;
    } catch (err) {
      return withSignOut(asConfigured(fbFallback(err), who));
    }
  }

  const store = asConfigured(fbFallback(null, 'not-signed-in'));
  store.signIn = async () => {
    const user = await fb.interactiveSignIn(handle);
    if (!user) return null;   // 改走整頁跳轉，這個頁面馬上就不存在了
    // 重跑一次 createStore 才會落到 firestore 模式，所以直接整頁重載
    location.reload();
    return { uid: user.uid, email: user.email || '', displayName: user.displayName || '' };
  };
  return withSignOut(store);
}

export { emptyDay };
