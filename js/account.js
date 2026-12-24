// Slim · 帳號：同意畫面、登出、刪除全部資料與帳號（設計第 6 節）。
//
// 刪除的順序固定：確認身分 → 等紀錄同步 → 記下「刪除中」→ 刪資料 → 刪登入帳號 → 清這台裝置。
// 中途斷掉的話，下次登入看到「刪除中」就接著刪，不會把他當成新朋友重新建立資料。

import { el } from './ui.js';
import { openBox } from './reflight.js';
import { CONSENT_POINTS } from './consent.js';
import { clearAiResults } from './ai-job.js';
import { deletingKey, forgetDevice } from './scope.js';
import { firestoreErrorText } from './fberrors.js';
import { download, backupName, authErrorText } from './panel.js';

export const consentList = () => el('dl', { class: 'consent' },
  CONSENT_POINTS.map(([title, text]) => [el('dt', null, title), el('dd', null, text)]));

// ---- 問一句再做 ----

// safeFirst：「不要」才是安全的那個選擇，放前面而且比較醒目。
export function askBox({ title, body, yes, no, testid, safeFirst }) {
  return new Promise((resolve) => {
    let answer = false;
    const ok = el('button', { type: 'button', class: safeFirst ? 'btn' : 'btn-solid', dataset: { testid: `${testid}-yes` }, onclick: () => { answer = true; box.close(); } }, yes);
    const cancel = el('button', { type: 'button', class: safeFirst ? 'btn-solid' : 'btn', dataset: { testid: `${testid}-no` }, onclick: () => box.close() }, no);
    const box = openBox({
      title,
      onClose: () => resolve(answer),
      body: [...body, el('div', { class: 'gate-more' }, safeFirst ? [cancel, ok] : [ok, cancel])],
    });
  });
}

// where 是 own-key.js 的 destinationOf()：有填自己的金鑰就講那一家。
export const askReportConsent = (withPeriod, where = { own: false, name: 'Google' }) => askBox({
  title: `把這份報告送到 ${where.name}？`,
  testid: 'report-consent',
  body: [
    el('p', { class: 'box-p' }, '會送出這段期間的：'),
    el('ul', { class: 'box-list' },
      el('li', null, '年齡、性別、身高與你的目標'),
      el('li', null, '每天的熱量、營養素、喝水、有氧和重訓'),
      el('li', null, '體重、體脂率、肌肉量等量測，以及圍度'),
      withPeriod ? el('li', { dataset: { testid: 'report-consent-period' } }, '哪幾天是生理期') : null),
    el('p', { class: 'box-p', dataset: { testid: 'report-consent-where' } }, where.own
      ? `姓名、Email 和健康狀況不會送出。資料會${where.to}。${where.whose}`
      : '姓名、Email 和健康狀況不會送出。資料會送到 Google Gemini 的免費服務，Google 可能用於改善產品，也可能有人工審閱。'),
    el('p', { class: 'box-p' }, '不想送的話，用下面的「產生指令並複製」，自己貼到你信任的 AI。'),
  ],
  yes: '同意並送出',
  no: '先不要',
});

// ---- 登出 ----

// 回 true＝登出了。還有紀錄沒同步時先問，因為登出會清掉這台裝置上的暫存。
export async function signOutSafely(store) {
  const a = store.account;
  if (a && !(await a.flushed(1500))) {
    const go = await askBox({
      title: '還有紀錄沒有同步',
      testid: 'signout-pending',
      body: [el('p', { class: 'box-p' }, '有些紀錄還沒存到雲端。現在登出，這些紀錄會不見。請連上網路，等一下再登出。')],
      yes: '還是要登出',
      no: '先不登出',
      safeFirst: true,
    });
    if (!go) return false;
  }
  await store.signOut();
  clearAiResults();
  if (a) await a.forget();
  return true;
}

// ---- 刪除 ----

const fault = (code, message) => Object.assign(new Error(message), { code });
const LIMIT_MS = 30000;
const within = (promise, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(fault('timeout', '等太久沒有回應，請確認網路。')), ms);
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});

// 一步一步刪。resume＝之前刪到一半，直接從刪資料開始。reauth＝先重新登入（要在使用者按下按鈕的當下）。
// 失敗就往外拋。err.started＝已經按下去了，不能當作沒這回事；err.wiping＝這次真的動手刪資料了。
export async function runDeletion({ store, storage = globalThis.localStorage, resume, reauth, onStep = () => {}, waitMs = LIMIT_MS }) {
  const a = store.account;
  const key = deletingKey(store.user.uid);
  let started = !!resume;
  let wiping = false;
  const stage = storage.getItem(key);
  try {
    if (!resume || reauth) {
      onStep('請在跳出的視窗重新登入');
      await a.reauth();
    }
    if (!resume) {
      // 已經被移出名單的人，沒同步的紀錄本來就存不進去，不用等。
      if (store.access !== 'out') {
        onStep('等紀錄同步');
        if (!(await a.flushed(waitMs))) throw fault('not-synced', '還有紀錄沒有同步，所以還沒有刪除任何東西。請連上網路再試一次。');
      }
    }
    // 上次標記沒有送到的話要重送；雲端沒有記下來之前一筆都不刪，也都還能反悔。
    if (!resume || stage === 'asked') {
      storage.setItem(key, 'asked');
      try { await within(a.begin(), waitMs); } catch (err) {
        // 確定被拒絕才算沒開始；等不到回應時雲端可能已經記下了，要當成開始了。
        if (err.code === 'permission-denied') { storage.removeItem(key); started = false; throw err; }
        started = true;
        throw err;
      }
      started = true;
    }
    // 先讓雲端記下「開始刪了」，別的裝置才知道不能反悔。
    if (stage !== 'wiping') await within(a.seal(), waitMs);
    storage.setItem(key, 'wiping');   // 從這裡開始就不能反悔了
    wiping = true;
    onStep('刪除紀錄');
    await within(a.wipe(), waitMs * 4);
    onStep('刪除登入帳號');
    await within(a.removeUser(), waitMs);
  } catch (err) {
    err.started = started;
    err.wiping = wiping;
    throw err;
  }
  onStep('清除這台裝置');
  clearAiResults();
  await a.forget();
  forgetDevice(store.user.uid, storage);
}

// 按過刪除但一筆都還沒刪：可以反悔。別的裝置可能已經接著刪了，所以一定要先問過雲端。
export async function cancelDeletion({ store, storage = globalThis.localStorage, waitMs = 5000 }) {
  const key = deletingKey(store.user.uid);
  const late = () => fault('timeout', '已經開始刪除了，不能取消。請重新整理頁面。');
  if (storage.getItem(key) === 'wiping') throw late();
  let got;
  try { got = await within(store.checkMembership(), waitMs); } catch (err) { throw fault('timeout', '連不上資料庫，還不能取消。連上網路後再按一次。'); }
  if (got.wiping) { storage.setItem(key, 'wiping'); throw late(); }
  await within(store.account.unmark(), waitMs);
  storage.removeItem(key);
}

export function deletionErrorText(err) {
  const code = String((err && err.code) || '');
  if (code === 'auth/user-mismatch') return '你選的是另一個 Google 帳號。請選目前登入的這一個。';
  if (code === 'auth/popup-blocked') return '登入視窗被瀏覽器擋住了。請允許這個網站開啟彈出視窗，再按一次。';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return '登入視窗關掉了，請再按一次。';
  if (code === 'auth/requires-recent-login') return '紀錄都刪掉了。刪除登入帳號前要再登入一次，請按「繼續刪除」。';
  if (code === 'timeout' || code === 'not-synced') return err.message;
  return code.startsWith('auth/') ? authErrorText(err) : firestoreErrorText(err);
}

export function openDelete({ store, resume = false, storage, onDone = () => location.reload() }) {
  let running = false;
  let ran = false;
  let wiped = false;      // 資料開始刪了，備份就不完整了
  let started = resume;
  let done = false;
  let reauth = resume;    // 隔了一段時間才接著刪，要再確認一次是本人
  let agreed = false;
  const status = el('p', { class: 'box-p', role: 'status', dataset: { testid: 'delete-status' } });
  const say = (text, bad) => { status.textContent = text; status.classList.toggle('is-bad', !!bad); };

  const go = el('button', { type: 'button', class: 'btn-solid', dataset: { testid: 'delete-go' }, disabled: !agreed, onclick: run },
    resume ? '重新登入並繼續刪除' : '重新登入並刪除');
  const backup = el('button', {
    type: 'button', class: 'btn', dataset: { testid: 'delete-export' },
    onclick: async () => {
      backup.disabled = true;
      try {
        download(backupName('json'), JSON.stringify(await store.strict.exportAll(), null, 2), 'application/json');
        say('已下載備份，請先打開確認。');
      } catch (err) { say(`備份沒有匯出。${(err && err.message) || err}`, true); }
      backup.disabled = false;
    },
  }, '先匯出備份');
  const tick = el('input', { type: 'checkbox', dataset: { testid: 'delete-agree' }, onchange: (ev) => { agreed = ev.target.checked; go.disabled = !agreed; } });

  const body = el('div', null,
    el('p', { class: 'box-p' }, resume ? '會把剩下的紀錄、設定和登入帳號都刪掉。刪掉之後救不回來。'
      : '會刪掉你的每日紀錄、量測、食物庫、設定和登入帳號。刪掉之後救不回來。'),
    store.admin ? el('p', { class: 'box-p is-bad' }, '你是站長。刪除後，成員名單就沒有人能管理了。') : null,
    el('label', { class: 'check-row' }, tick, el('span', null, '我知道刪除後救不回來')),
    status,
    el('div', { class: 'gate-more' }, backup, go));

  const box = openBox({
    title: '刪除全部資料與帳號',
    body: [body],
    canClose: () => !running,
    // 已經開始刪就不能回去繼續用，重新整理後會停在「繼續刪除」。
    onClose: () => { if ((ran && (started || resume)) || done) onDone(); },
  });

  async function run() {
    if (running || !agreed) return;
    running = true; ran = true;
    go.disabled = true; backup.disabled = true; tick.disabled = true;
    try {
      await runDeletion({ store, storage, resume: started, reauth, onStep: (t) => say(`${t}…`) });
      done = true;
      body.replaceChildren(
        el('p', { class: 'box-p', dataset: { testid: 'delete-done' } }, '你的資料和帳號都刪掉了。'),
        el('p', { class: 'box-p' }, `名單上還留著 ${store.user.email}，請通知站長移除。`),
        el('div', { class: 'gate-more' }, el('button', { type: 'button', class: 'btn-solid', onclick: () => box.close() }, '完成')));
    } catch (err) {
      started = !!err.started;
      wiped = wiped || !!err.wiping;
      // 開始刪之後，下一次按的當下就先重新登入，免得視窗被瀏覽器擋掉。
      reauth = started && String(err.code || '').startsWith('auth/');
      say(deletionErrorText(err), true);
      if (started) go.textContent = '繼續刪除';
      go.disabled = false; backup.disabled = wiped; tick.disabled = wiped;
    }
    running = false;
  }
  return box;
}

// ---- 從 LINE、IG 裡面打開 ----

// Google 可能不讓人在這類內嵌瀏覽器登入。
export function embeddedIn(ua) {
  const s = String(ua || '');
  if (/\bLine\//i.test(s)) return 'LINE';
  if (/Instagram/i.test(s)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB/.test(s)) return 'Facebook';
  if (/;\s*wv\)/.test(s)) return '這個 App';
  return null;
}
