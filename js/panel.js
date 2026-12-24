// Slim · 資料與設定面板。
// 從頂部那顆狀態籤打開，是覆蓋層不是分頁：**不佔五格 tab、不改 hash**。
// 分四頁：資料/目標、顯示設定、量測功能、帳號設定。存檔的結果與「還沒儲存」都寫在最下面那一條（panel-bar.js）。

import { MEALS, EXTRA_KEYS } from './schema.js';
import { machineName } from './machines.js';
import { freezeDays, restampToday } from './snapshot.js';
import { todayKey } from './nutrition.js';
import { el, clear, toast } from './ui.js';
import { createLocalStore } from './store.js';
import { checkRestore } from './backup.js';
import { signOutSafely, openDelete } from './account.js';
import { prefixFor } from './scope.js';
import { cleanEmail } from './access.js';
import { mountGoals, screenImport } from './panel-goals.js';
import { mountDisplay } from './panel-display.js';
import { mountMachines } from './panel-machines.js';
import { mountGirths } from './panel-girths.js';
import { mountBar } from './panel-bar.js';
import { openBadge, badgeName, cleanNickname, NAME_MAX } from './badge.js';
import { PROVIDERS, AUTO, keyStore, cleanConfig, maskKey, modelWord, testKey, listModels } from './own-key.js';
import { usedParts, girthOf } from './girths.js';
import { periodDates, migrated, periodsOf, flaggedRuns, mergeRuns } from './period.js';
import {
  FIRESTORE_RULES, RULES_WHERE, RULES_WHY, firestoreGuidance, firestoreErrorText, isQuietReason,
} from './fberrors.js';

export { parseGoals } from './panel-goals.js';

const TABS = [['goals', '資料/目標'], ['display', '顯示設定'], ['measure', '量測功能'], ['account', '帳號設定']];

// ---- CSV ----

// Excel 開 UTF-8 的 CSV 不加 BOM 會把中文判成 ANSI，整份變亂碼。
const BOM = '﻿';

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header, rows) {
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(','));
  return BOM + lines.join('\r\n') + '\r\n';
}

const DIET_HEADER = [
  '日期', '餐次', '食物', '份量', '單位', '熱量kcal', '蛋白g', '脂肪g', '碳水g', '鈉mg', '纖維g', '糖g', '來源',
];

const SOURCE_LABEL = { label: '營養標示', ai: 'AI 估算', manual: '手動輸入' };

const unitWord = (item) => (item.unit === 'g' ? 'g' : (item.servingLabel || '份'));

export function dietCsv(days, profile, today) {
  const rows = [];
  // 有記過生理期才多一欄；那天沒有記食物也要留一列，不然標記會不見。
  const dates = periodDates(profile, days, today || '9999-12-31');
  const marked = dates.size > 0;
  const have = new Set((days || []).map((d) => d.date));
  const all = (days || []).concat([...dates].filter((d) => !have.has(d)).map((date) => ({ date })))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const day of all) {
    const on = dates.has(day.date);
    const before = rows.length;
    for (const meal of MEALS) {
      for (const item of (day.meals && day.meals[meal.key]) || []) {
        rows.push([
          day.date, meal.label, item.name, item.amount, unitWord(item),
          item.kcal, item.protein, item.fat, item.carb,
          ...EXTRA_KEYS.map((k) => (item[k] == null ? '' : item[k])),
          SOURCE_LABEL[item.source] || item.source || '',
          ...(marked ? [on ? '是' : ''] : []),
        ]);
      }
    }
    if (on && rows.length === before) rows.push([day.date, ...Array(DIET_HEADER.length - 1).fill(''), '是']);
  }
  return toCsv(marked ? DIET_HEADER.concat('生理期') : DIET_HEADER, rows);
}

const BODY_HEADER = [
  '日期', '量測來源', '體重kg', '體脂率%', '肌肉量kg', '骨骼肌kg', '除脂體重kg', '基礎代謝kcal',
  '內臟脂肪指數', '細胞外液比例%', '體內年齡', '腰圍cm', '臂圍cm', '臀圍cm', '大腿圍cm', '小腿圍cm', '備註',
];

const BODY_KEYS = [
  'weightKg', 'bodyFatPct', 'muscleKg', 'smmKg', 'ffmKg', 'bmrKcal',
  'visceral', 'ecwRatio', 'metabolicAge',
  'waistCm', 'armCm', 'hipCm', 'thighCm', 'calfCm',
];

export function bodyCsv(metrics, profile) {
  const more = usedParts(profile, metrics);   // 有量過的額外部位接在最後面，前面的欄位順序不變
  const rows = (metrics || []).map((m) => [
    m.date, machineName(profile, m.source),
    ...BODY_KEYS.map((k) => (m[k] == null ? '' : m[k])),
    m.note || '',
    ...more.map((x) => girthOf(m, x.key) ?? ''),
  ]);
  return toCsv(BODY_HEADER.concat(more.map((x) => `${x.label}cm`)), rows);
}

// ---- 下載 ----

export function download(filename, text, mime) {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
}

function stamp(now) {
  const d = now instanceof Date ? now : new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const backupName = (kind, now) => (kind === 'json'
  ? `slim-backup-${stamp(now)}.json`
  : `slim-${kind}-${stamp(now)}.csv`);

// ---- 退回本機的原因 ----

// 剪貼簿有兩條路：navigator.clipboard 需要安全情境，不給就退回 textarea + execCommand。
// 規則全文是她唯一能照著貼的東西，複製不了等於這一關過不去，所以兩條都寫。
export async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    const ta = el('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = !!(document.execCommand && document.execCommand('copy'));
    ta.remove();
    return ok;
  }
}

const copyRulesButton = (cls) => el('button', {
  type: 'button', class: cls, dataset: { testid: 'fb-copy-rules' },
  onclick: async () => {
    const ok = await copyToClipboard(FIRESTORE_RULES);
    toast(ok ? '規則已複製，去主控台貼上並發布' : '複製不了，請直接選取規則全文', ok ? 'info' : 'alert');
  },
}, '複製規則');

// 「根本沒放設定檔」與「還沒登入」都是正常狀態，不是故障，這裡一律回 null；
// 也不要把載不到模組的英文原文丟給她看。
//
// 真正的故障才走下面：有收錄的錯誤碼給中文、給下一步，permission-denied 還直接給規則全文
// 與一顆複製鈕——那是新專案最常撞的一關，而原文「Missing or insufficient permissions.」
// 對她完全沒有用。沒收錄的錯誤碼照舊附原文，那時候原文是唯一的線索。
export function fallbackHelp(reason, opts = {}) {
  if (isQuietReason(reason)) return null;
  if (/Failed to fetch dynamically imported module/i.test(reason.message || '')) return null;

  const guide = firestoreGuidance(reason.code);
  const box = el('div', { class: 'fb-help', dataset: { testid: 'fb-help' } });

  // 規則、建資料庫這些只有站長做得到，其他人看了只會困惑。
  const ownerOnly = reason.code === 'permission-denied' || reason.code === 'failed-precondition';
  if (ownerOnly && !opts.admin) {
    box.appendChild(el('p', { class: 'fb-help-title', dataset: { testid: 'fb-help-title' } },
      '資料庫沒有接受這次存取，請聯絡站長。'));
    return box;
  }

  box.appendChild(el('p', { class: 'fb-help-title', dataset: { testid: 'fb-help-title' } },
    guide ? guide.title : `同步層沒有接上（${reason.code}）。`));

  if (guide && guide.rules) {
    // 複製鈕永遠在最上面：她最常做的動作是「複製去貼」，不是「讀規則」。
    box.appendChild(el('div', { class: 'panel-btns' }, copyRulesButton('btn-solid')));
    box.appendChild(el('p', { class: 'panel-note is-mute' }, `貼在哪：${RULES_WHERE}`));

    // 規則全文有八行，攤開在手機頂部的橫幅上會吃掉半個螢幕，
    // 所以橫幅收起來（opts.collapsed）、面板攤開。兩邊都是同一份常數。
    const detail = el('details', { class: 'fb-fold', open: opts.collapsed ? null : '' },
      el('summary', { dataset: { testid: 'fb-fold-summary' } },
        opts.collapsed ? '看要貼的規則全文' : '要貼的規則全文'),
      el('pre', { class: 'fb-rules mono', dataset: { testid: 'fb-rules' } }, FIRESTORE_RULES),
      el('p', { class: 'panel-note is-mute' }, `這段在做什麼：${RULES_WHY}`));
    box.appendChild(detail);
  }

  // 規則那一關的步驟已經在上面講完了，其餘錯誤碼才在這裡列步驟。
  for (const step of (guide && !guide.rules ? guide.steps : [])) {
    box.appendChild(el('p', { class: 'panel-note is-mute' }, step));
  }

  if (!guide) {
    box.appendChild(el('p', { class: 'panel-note is-mute' }, `原文：${reason.message}`));
  }
  return box;
}

// 登入失敗時，原文是英文代碼，對她沒有任何用。這三個是她一定會撞到的，
// 都給中文與下一步；其他的照舊附原文，因為那時候原文是唯一的線索。
const AUTH_HINTS = {
  'auth/popup-blocked':
    '登入視窗被瀏覽器擋住了。請允許這個網站開啟彈出式視窗，再按一次「登入 Google」。還是不行的話，iPhone 請改用 Safari、安卓請改用 Chrome 開啟。',
  'auth/popup-closed-by-user':
    '登入視窗被關掉了。請再按一次「登入 Google」，在跳出的視窗裡選你的帳號。',
  'auth/unauthorized-domain':
    '這個網域不在 Firebase 的授權清單裡。到 Firebase 主控台 Authentication → Settings → Authorized domains 把它加進去；本機請用 localhost，不要用 127.0.0.1。',
  // 站長關閉新帳號註冊之後，陌生帳號會撞到這個。
  'auth/admin-restricted-operation': '您需要先取得同意才能使用。請聯絡站長。',
  'auth/operation-not-allowed':
    'Google 登入方式還沒啟用。到 Firebase 主控台 Authentication → Sign-in method 把 Google 開起來。',
};

export function authErrorText(err) {
  const code = (err && err.code) || '';
  if (AUTH_HINTS[code]) return AUTH_HINTS[code];
  const raw = (err && err.message) || String(err || '');
  return `登入失敗：${raw}`;
}

// ---- 面板 ----

export function openPanel(ctx) {
  const existing = document.getElementById('slim-panel');
  if (existing) existing.remove();

  const store = ctx.store;
  let profile = ctx.profile;

  let profileUnread = !!ctx.profileUnread;
  const reread = async () => {
    profile = await store.strict.getProfile();
    profileUnread = false;
    display.render(); machines.render(); girths.render();
    if (typeof ctx.onProfileSaved === 'function') ctx.onProfileSaved(profile);
  };

  let pending = null;   // 待確認的匯入：{ data, counts }
  const root = el('div', { id: 'slim-panel', class: 'panel-root', role: 'dialog', 'aria-modal': 'true', 'aria-label': '資料與設定' });

  const bar = mountBar();
  let ready = false;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    bar.stop();
    root.remove();
    if (typeof ctx.onClose === 'function') ctx.onClose();
  };
  function onKey(ev) {
    if (document.getElementById('slim-wiz')) return;   // 問卷開在上面時，Esc 不收掉底下的設定
    if (ev.key === 'Escape') { ev.preventDefault(); bar.leave(close); }
  }
  document.addEventListener('keydown', onKey);

  const sec = (title, note, ...kids) => el('section', {
    class: 'panel-sec',
    style: {
      background: 'var(--card)', borderRadius: 'var(--r-card)',
      margin: '12px 0', padding: '14px 16px', borderTop: 'none',
    },
  },
    el('h3', null, title),
    note ? el('p', { class: 'panel-note' }, note) : null,
    ...kids);

  const env = {
    store, sec, bar, today: todayKey(profile, new Date()), reread,
    onIncomplete: () => { if (ready) renderTabs(); },   // 分頁列還沒建好之前不畫
    getProfile: () => profile,
    unread: () => profileUnread,
    onSaved: (saved) => {
      profile = saved;
      if (typeof ctx.onProfileSaved === 'function') ctx.onProfileSaved(profile);
    },
  };
  const display = mountDisplay(env);
  const goals = mountGoals(env);
  env.onMachines = () => goals.reset();
  const machines = mountMachines(env);
  const girths = mountGirths(env);

  const line = (k, v) => el('div', { class: 'panel-line' },
    el('span', null, k), el('span', { class: 'mono' }, v));

  function modeSection() {
    const configured = store.configured === true;
    const user = store.user || null;
    const who = user && (user.email || user.displayName);
    const synced = store.mode === 'firestore';

    let note;
    if (!configured) {
      note = '現在存在這台裝置的瀏覽器裡。要跨手機與電腦同步，照 README 第 2 節放一份 firebase-config.js，再回來登入。';
    } else if (!user) {
      note = `設定檔讀到了（專案 ${store.projectId || '未知'}），還沒登入。按下面的按鈕登入。`;
    } else if (store.access === 'offline') {
      note = '現在連不上資料庫。照常可以記錄，先存在這台裝置，連線後會自動同步。';
    } else {
      note = '你輸入的資料會直接存進雲端資料庫，跟著這個 Google 帳號走，換手機或電腦登入都看得到。沒有網路時先存在這台裝置，連上網路會自動補存。';
    }

    return sec('模式與登入', note,
      line('資料存在', !synced ? '這台裝置' : store.access === 'offline' ? '這台裝置，等連線後補存' : '雲端資料庫'),
      line('登入狀態', who || '未登入'),
      el('div', { class: 'panel-btns' },
        el('button', {
          type: 'button', class: configured && !user ? 'btn-solid' : 'btn',
          disabled: !configured || !!user,
          dataset: { testid: 'panel-signin' },
          onclick: async (ev) => {
            ev.target.disabled = true;
            try {
              const got = await store.signIn();
              if (!got) { ev.target.disabled = false; return; }   // 沒有登入成功，讓他再按一次
              toast('已登入', 'info');
              close();
              ctx.onAuthChanged && ctx.onAuthChanged();
            } catch (err) {
              ev.target.disabled = false;
              toast(authErrorText(err), 'alert');
            }
          },
        }, '登入 Google'),
        el('button', {
          type: 'button', class: 'btn', disabled: !user,
          dataset: { testid: 'panel-signout' },
          onclick: async () => {
            try { if (!(await signOutSafely(store))) return; toast('已登出', 'info'); close(); ctx.onAuthChanged && ctx.onAuthChanged(); } catch (err) { toast(`登出失敗：${err.message || err}`, 'alert'); }
          },
        }, '登出')),
      fallbackHelp(store.fallbackReason, { admin: store.admin }),
      !configured
        ? el('p', { class: 'panel-note is-mute' }, '還沒放設定檔，所以沒有帳號可以登入，登入與登出都停用。')
        : null);
  }

  const fileInput = el('input', {
    type: 'file', accept: 'application/json,.json', class: 'panel-file',
    dataset: { testid: 'panel-import-file' },
    onchange: async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        const counts = {
          foods: Array.isArray(data.foods) ? data.foods.length : 0,
          days: Array.isArray(data.days) ? data.days.length : 0,
          metrics: Array.isArray(data.metrics) ? data.metrics.length : 0,
        };
        if (!counts.foods && !counts.days && !counts.metrics && !data.profile) {
          toast('這份檔案裡沒有 foods、days 或 metrics', 'alert');
          return;
        }
        pending = { data, counts, name: file.name };
        render();
      } catch (err) {
        toast(`讀不出這份 JSON：${err.message || err}`, 'alert');
      }
    },
  });

  // 寫完再從資料庫讀一次，跟檔案逐筆比。離線時寫入還在排隊，讀不到伺服器，就老實說還沒核對。
  let verdict = null;
  async function verifyRestore(data) {
    let after;
    try {
      after = await store.strict.exportAll();
    } catch (err) {
      return { ok: false, text: `已經寫入，但現在沒辦法讀回來核對。連上線之後再匯入一次就會核對。${(err && err.message) || err}` };
    }
    const r = checkRestore(data, after);
    const c = `食物 ${r.counts.foods} 筆、每日紀錄 ${r.counts.days} 天、量測 ${r.counts.metrics} 筆`;
    return r.ok ? { ok: true, text: `已寫入並核對：${c}，都跟檔案一樣` }
      : { ok: false, text: `寫入後核對不符：${r.problems.join('；')}` };
  }

  // 匯入前先檢查目標。離譜的數字（例如熱量 300）不寫進去，其他照寫，最後列出哪幾項沒有匯入。
  async function screen(data) {
    if (!data.profile) return [];
    const r = screenImport(data.profile, await store.strict.getProfile(), data.metrics, env.today);
    data.profile = r.profile;
    return r.dropped;
  }
  // 舊備份的生理期是每天打勾。現在這個帳號已經改成一段一段記的話，把那些勾併進清單，不然匯入後看不到。
  async function carryPeriods(data) {
    const runs = flaggedRuns(data.days);
    if (!runs.length || migrated(data.profile)) return;
    const now = await store.strict.getProfile();
    if (migrated(now)) data.profile = { ...(data.profile || {}), periods: mergeRuns(periodsOf(now), runs, env.today) };
  }
  const withLeft = (v, left) => (left.length ? { ...v, text: `${v.text}。這幾項沒有匯入，因為數字不合理，或要先確認是醫師或營養師給的（可以到設定自己填）：${left.join('；')}` } : v);

  // 匯入的目標也要套用到今天，跟在設定頁改目標一樣。檔案裡今天那一天自己帶著目標的話就照檔案的。
  async function followToday(data) {
    if (!data.profile) return;
    const now = await store.strict.getProfile();
    if ((data.days || []).some((d) => d.date === todayKey(now, new Date()) && d.targets)) return;
    await restampToday(store, now);
  }

  function importSection() {
    if (!pending) {
      return el('div', null,
        el('div', { class: 'panel-btns' },
          el('button', {
            type: 'button', class: 'btn', dataset: { testid: 'panel-import' },
            onclick: () => fileInput.click(),
          }, '匯入 JSON'),
          fileInput),
        verdict ? el('p', {
          class: 'panel-note', dataset: { testid: 'restore-verdict' },
          style: verdict.ok ? null : { color: 'var(--alert-ink)' },
        }, verdict.text) : null);
    }
    const c = pending.counts;
    return el('div', { class: 'panel-confirm', dataset: { testid: 'panel-import-confirm' } },
      el('strong', null, `將寫入 ${c.foods} 筆食物、${c.days} 天、${c.metrics} 筆量測`),
      el('p', { class: 'panel-note' },
        `來源檔 ${pending.name}。同一個日期、同一個食物 id 會被蓋掉，不會產生重複；檔案裡沒有的資料不會被刪。`),
      el('div', { class: 'panel-btns' },
        el('button', {
          type: 'button', class: 'btn-solid', dataset: { testid: 'panel-import-go' },
          onclick: async (ev) => {
            ev.target.disabled = true;
            try {
              await carryPeriods(pending.data);
              const left = await screen(pending.data);
              // 檔案裡的目標會蓋掉現在的，先把過去的日子釘在原本的目標上。
              if (pending.data.profile) await freezeDays(store, await store.strict.getProfile());
              await store.strict.importAll(pending.data);
              verdict = withLeft(await verifyRestore(pending.data), left);
              await followToday(pending.data);
              pending = null;
              profile = await store.strict.getProfile();
              profileUnread = false;
              display.render(); goals.reset(); machines.render(); girths.render();
              toast(verdict.text, verdict.ok ? 'info' : 'alert');
              if (typeof ctx.onImported === 'function') ctx.onImported(profile);
              render();
            } catch (err) {
              ev.target.disabled = false;
              toast(`匯入失敗：${err.message || err}`, 'alert');
            }
          },
        }, '確認寫入'),
        el('button', {
          type: 'button', class: 'btn',
          onclick: () => { pending = null; render(); },
        }, '取消')),
      fileInput);
  }

  // ---- 把這台裝置的本機資料上傳到雲端 ----
  //
  // 規則設好、接上 Firestore 之後，她在本機模式輸入過的東西**不會自己上去**。
  // 所以要有一個明確的動作，而且先報數字再動手——這是整個 App 裡唯一會大量覆寫雲端的操作。
  // 同 id 的處置：**覆蓋**（本機這一份贏）。理由是她剛剛才在這台裝置上輸入，
  // 雲端那一份如果存在，不是更舊就是同一筆；介面上直接寫明白，不讓她猜。
  let uploadPending = null;

  async function readLocalDump() {
    const dump = await createLocalStore(null, store.user && store.user.uid).exportAll();
    // 這台裝置上沒設過的目標是空白，不可以拿空白蓋掉雲端已經設好的。
    const set = Object.entries(dump.profile).filter(([k, v]) => v !== null && k !== 'dayRolloverHour' && k !== 'updatedAt');
    if (set.length) dump.profile = Object.fromEntries(set);
    else delete dump.profile;
    return dump;
  }

  // 登入後輸入的資料本來就直接進雲端。只有登入前（多人版之前的單機用法）留在這台裝置的舊紀錄才需要搬，
  // 所以真的有舊紀錄才出現，搬過就不再出現。
  let oldLocal = false;
  const movedMark = `${prefixFor(store.user && store.user.uid)}localMoved`;
  async function findOldLocal() {
    if (store.mode !== 'firestore') return;
    try {
      if (localStorage.getItem(movedMark)) return;
      const d = await readLocalDump();
      oldLocal = !!(d.foods.length || d.days.length || d.metrics.length);
    } catch (err) { return; }
    if (oldLocal) render();
  }

  function uploadSection() {
    if (!oldLocal) return null;

    if (!uploadPending) {
      return sec('這台裝置有登入前的舊紀錄',
        '這些是還沒登入時記的，不在你的帳號裡。按下面這顆會先數給你看，確認才寫進雲端。',
        el('div', { class: 'panel-btns' },
          el('button', {
            type: 'button', class: 'btn', dataset: { testid: 'upload-local' },
            onclick: async (ev) => {
              ev.target.disabled = true;
              try {
                const dump = await readLocalDump();
                uploadPending = {
                  dump,
                  counts: {
                    foods: dump.foods.length,
                    days: dump.days.length,
                    metrics: dump.metrics.length,
                  },
                };
                render();
              } catch (err) {
                ev.target.disabled = false;
                toast(`讀不到本機資料：${err.message || err}`, 'alert');
              }
            },
          }, '把舊紀錄搬進我的帳號')));
    }

    const c = uploadPending.counts;
    const nothing = !c.foods && !c.days && !c.metrics;
    return sec('這台裝置有登入前的舊紀錄', null,
      el('div', { class: 'panel-confirm', dataset: { testid: 'upload-confirm' } },
        el('strong', { dataset: { testid: 'upload-counts' } },
          nothing
            ? '這台裝置沒有本機資料可以上傳'
            : `將上傳 ${c.foods} 筆食物、${c.days} 天、${c.metrics} 筆量測`),
        el('p', { class: 'panel-note' },
          '同一個食物 id、同一個日期、同一筆量測（日期＋來源）在雲端已經有的話，'
          + '會被這台裝置的這一份蓋掉；雲端有、本機沒有的不會被刪。目標設定也會一起蓋上去。'),
        el('div', { class: 'panel-btns' },
          el('button', {
            type: 'button', class: 'btn-solid', disabled: nothing,
            dataset: { testid: 'upload-go' },
            onclick: async (ev) => {
              ev.target.disabled = true;
              try {
                await carryPeriods(uploadPending.dump);
                const left = await screen(uploadPending.dump);
                if (uploadPending.dump.profile) await freezeDays(store, await store.strict.getProfile());
                await store.strict.importAll(uploadPending.dump);
                verdict = withLeft(await verifyRestore(uploadPending.dump), left);
                await followToday(uploadPending.dump);
                uploadPending = null;
                if (verdict.ok) { oldLocal = false; localStorage.setItem(movedMark, '1'); }
                profile = await store.strict.getProfile();
                profileUnread = false;
                display.render(); goals.reset(); machines.render(); girths.render();
                toast(verdict.text, verdict.ok ? 'info' : 'alert');
                if (typeof ctx.onImported === 'function') ctx.onImported(profile);
                render();
              } catch (err) {
                ev.target.disabled = false;
                toast(`上傳失敗：${err.message || err}`, 'alert');
              }
            },
          }, '確認上傳'),
          el('button', {
            type: 'button', class: 'btn', dataset: { testid: 'upload-cancel' },
            onclick: () => { uploadPending = null; render(); },
          }, '取消'))));
  }

  // 三顆匯出鈕共用。讀不到就不產生檔案：一份空的備份檔比沒有備份更糟。
  async function exportWith(btn, make) {
    if (store.mode === 'local' && store.user) {
      toast('沒有匯出。現在讀不到你的雲端資料，這時候匯出的檔案會是不完整的。', 'alert');
      return;
    }
    btn.disabled = true;
    try {
      const dump = await store.strict.exportAll();
      make(dump);
      toast(`已匯出：食物 ${dump.foods.length} 筆、每日紀錄 ${dump.days.length} 天、量測 ${dump.metrics.length} 筆`, 'info');
    } catch (err) {
      toast(`沒有匯出，也沒有產生檔案。${(err && err.message) || err}`, 'alert');
    }
    btn.disabled = false;
  }

  // ---- 你的名字（進入時那張識別證上寫的）----
  let nick = null;   // null＝沒在改
  const nickNow = () => profile.nickname || '';
  async function saveNick() {
    try {
      profile = await store.strict.setProfile({ nickname: cleanNickname(nick) });
      if (typeof ctx.onProfileSaved === 'function') ctx.onProfileSaved(profile);
      nick = null;
      render();
      bar.saved();
      return true;
    } catch (err) {
      bar.fail(err);
      return false;
    }
  }
  function nameSection() {
    if (!store.user || profileUnread) return null;
    bar.edit('name', { changed: () => nick !== null && (cleanNickname(nick) || '') !== nickNow(), save: saveNick, cancel: () => { nick = null; render(); }, ids: ['name-cancel', 'name-save'] });
    return sec('你的名字', '進入 App 時，識別證上會寫這個名字。不填就用 Google 帳號的名字。',
      el('div', { class: 'panel-field' },
        el('label', { for: 'panel-nickname' }, '名字'),
        el('span', { class: 'panel-input' }, el('input', {
          id: 'panel-nickname', type: 'text', class: 'sunk-input is-text', maxlength: String(NAME_MAX), value: nick === null ? nickNow() : nick,
          placeholder: badgeName(null, store.user), dataset: { testid: 'name-input' },
          oninput: (ev) => { nick = ev.target.value; bar.refresh(); },
        }))),
      el('p', { class: 'panel-note is-mute' }, `最多 ${NAME_MAX} 個字。只存在你自己的帳號。`),
      el('div', { class: 'panel-btns' },
        el('button', {
          type: 'button', class: 'btn', dataset: { testid: 'name-preview' },
          onclick: () => openBadge({ name: badgeName({ nickname: cleanNickname(nick === null ? nickNow() : nick) }, store.user), photoUrl: store.user.photoURL, leaveText: '往下拉識別證，或點這裡關閉' }),
        }, '看我的識別證')));
  }

  // ---- 我的 AI 金鑰（只存在這台裝置）----
  const keys = keyStore(store.user && store.user.uid);
  let keyDraft = null;    // null＝沒在改；{ provider, key, model }
  let keyBusy = false;
  let keyModels = null;   // 「列出全部」查回來的 { provider, ids }
  const startDraft = () => { const have = keys.get(); return have ? { provider: have.provider, key: '', model: have.model } : { provider: '', key: '', model: '' }; };
  const editKey = (change) => { keyDraft = keyDraft || startDraft(); change(keyDraft); };
  const keyChanged = () => {
    if (!keyDraft) return false;
    const have = keys.get() || { provider: '', model: '' };
    return keyDraft.key.trim() !== '' || keyDraft.provider !== have.provider || keyDraft.model !== have.model;
  };
  function saveKey() {
    const r = cleanConfig(keyDraft, keys.get());
    if (r.error) { bar.fail(r.error, ''); return false; }
    try { keys.set(r.config); } catch (err) { bar.fail(`這台裝置存不進去（可能是無痕模式）。${(err && err.message) || err}`, ''); return false; }
    keyDraft = null;
    render();
    if (typeof ctx.onKeyChanged === 'function') ctx.onKeyChanged();   // AI 頁寫的「會送到哪一家」要跟著換
    bar.saved(`已儲存在這台裝置。之後問 AI 會先用你的 ${PROVIDERS[r.config.provider].label} 金鑰`);
    return true;
  }
  function keySection() {
    const have = keys.get();
    const note = keys.note();
    const d = keyDraft || startDraft();
    const p = PROVIDERS[d.provider] || null;
    bar.edit('key', { changed: keyChanged, save: saveKey, cancel: () => { keyDraft = null; render(); }, ids: ['key-cancel', 'key-save'] });
    const btn = (text, testid, onclick, cls = 'btn') => el('button', { type: 'button', class: cls, disabled: keyBusy, dataset: { testid }, onclick }, text);
    const opt = (value, text, on) => el('option', { value, selected: on ? 'selected' : null }, text);
    // 模型清單：內建的幾顆，加上「列出全部」查回來的，加上現在存著的那一顆（清單上沒有也要看得到）。
    const more = p && keyModels && keyModels.provider === d.provider ? keyModels.ids : [];
    const known = p ? p.models.map(([id]) => id) : [];
    const extra = [...new Set([...more, d.model].filter((id) => id && !known.includes(id)))];
    const provider = el('select', {
      id: 'panel-key-provider', class: 'sunk-input key-select', dataset: { testid: 'key-provider' },
      onchange: (ev) => { editKey((x) => { x.provider = ev.target.value; x.model = (PROVIDERS[x.provider] || {}).initial || ''; x.key = ''; }); render(); },
    }, opt('', '請選擇', !d.provider), ...Object.entries(PROVIDERS).map(([id, x]) => opt(id, x.label, d.provider === id)));
    const model = p ? el('select', {
      id: 'panel-key-model', class: 'sunk-input key-select', dataset: { testid: 'key-model' },
      onchange: (ev) => { editKey((x) => { x.model = ev.target.value; }); bar.refresh(); },
    }, p.pick ? opt('', '請選一顆', !d.model) : null,
    ...p.models.map(([id, hint]) => opt(id, id === AUTO ? hint : `${id}（${hint}）`, d.model === id)),
    ...extra.map((id) => opt(id, id, d.model === id))) : null;
    const field = (forId, label, input) => el('div', { class: 'panel-field key-field' }, el('label', { for: forId }, label), input);
    return sec('我的 AI 金鑰', '共用的 AI 額度是大家一起用的，常常排不到。選一家、貼上自己的金鑰，就先用你自己的額度；你的不能用了，會自動改用共用的，並告訴你。',
      el('div', { class: 'panel-line key-now' }, el('span', null, '目前'), el('span', { dataset: { testid: 'key-state' } },
        have ? `${PROVIDERS[have.provider].label} ${maskKey(have.key)}，模型 ${modelWord(have)}` : '用共用額度')),
      note && have ? el('div', { class: 'recap-tip', dataset: { testid: 'key-note' } }, `上次（${note.at.slice(5, 10).replace('-', '/')}）：${note.text}`) : null,
      field('panel-key-provider', '哪一家', provider),
      p ? field('panel-key', have && have.provider === d.provider ? '換一把（不換就留空）' : '貼上金鑰', el('input', {
        id: 'panel-key', type: 'password', class: 'sunk-input key-select', autocomplete: 'off', spellcheck: 'false', value: d.key,
        placeholder: '貼在這裡', dataset: { testid: 'key-input' },
        oninput: (ev) => { editKey((x) => { x.key = ev.target.value; }); bar.refresh(); },
      })) : null,
      p ? field('panel-key-model', '模型', model) : null,
      p ? el('p', { class: 'panel-note', dataset: { testid: 'key-how' } }, el('b', null, `${p.free}。`), '金鑰在這裡申請：',
        el('a', { class: 'key-link', href: p.keyUrl, target: '_blank', rel: 'noopener' }, p.keyUrl.replace('https://', '')), '。', p.keyHow) : null,
      have ? el('div', { class: 'panel-btns is-two' },
        btn(keyBusy ? '測試中' : '測試金鑰', 'key-test', async () => {
          keyBusy = true; render();
          const r = await testKey(have);
          keyBusy = false; render();
          if (r.ok) bar.saved(r.text); else bar.fail(r.text, '');
        }),
        btn('清除金鑰', 'key-clear', () => {
          try { keys.set(null); } catch (err) { bar.fail(err); return; }
          keyDraft = null; keyModels = null; render();
          if (typeof ctx.onKeyChanged === 'function') ctx.onKeyChanged();
          bar.saved('已清除，之後用共用額度');
        })) : null,
      have && !PROVIDERS[have.provider].noList && d.provider === have.provider ? el('div', { class: 'panel-btns' },
        btn(keyBusy ? '讀取中' : '列出這把金鑰能用的全部模型', 'key-list', async () => {
          keyBusy = true; render();
          try {
            keyModels = { provider: have.provider, ids: await listModels(have) };
            keyBusy = false; render();
            bar.saved(`找到 ${keyModels.ids.length} 顆，可以在「模型」那一格選`);
          } catch (err) {
            keyBusy = false; render();
            bar.fail(`清單讀不到。${(err && err.message) || err}`, '');
          }
        })) : null,
      el('p', { class: 'panel-note is-mute' }, '金鑰只存在這台裝置，不會上傳、不在備份檔裡，站長也看不到。換手機或換瀏覽器要再貼一次。不要在別人也會用的電腦上填。建議到那一家的後台設定用量上限。用自己的金鑰時，照片和文字是直接送到你選的那一家。'));
  }

  // ---- 成員名單（只有管理者看得到）----
  let members = null;      // null＝還沒讀到
  let membersError = '';
  let newMember = '';
  let removing = null;     // 等待確認移除的那一個
  async function loadMembers() {
    try { members = await store.members.list(); membersError = ''; } catch (err) {
      membersError = `名單讀不到。${firestoreErrorText(err)}`;
    }
    render();
  }
  async function changeMembers(btn, action, done) {
    if (navigator.onLine === false) { toast('現在離線，名單沒有改。', 'alert'); return; }
    btn.disabled = true;
    try {
      await action();
      removing = null;
      await loadMembers();     // 重新讀一次，畫面上的名單就是資料庫裡真的有的
      toast(done, 'info');
    } catch (err) {
      btn.disabled = false;
      toast(`名單沒有改。${firestoreErrorText(err)}`, 'alert');
    }
  }
  function membersSection() {
    if (!store.admin || !store.members) return null;
    const mine = String((store.user && store.user.email) || '').toLowerCase();
    const add = (btn) => {
      const email = cleanEmail(newMember);
      if (!email) { toast('這不像一個 Email，再看一次。', 'alert'); return; }
      if (members && members.some((m) => m.email === email)) { toast(`${email} 已經在名單裡`, 'info'); return; }
      changeMembers(btn, () => store.members.add(email).then(() => { newMember = ''; }), `已加入 ${email}，請他重新整理`);
    };
    return sec('成員名單', '名單裡的 Google 帳號才能使用。加入後請他重新整理就能進來。',
      el('div', { class: 'panel-btns' },
        el('span', { class: 'panel-input is-wide' }, el('input', {
          type: 'email', placeholder: '對方的 Gmail', autocomplete: 'off', 'aria-label': '對方的 Gmail',
          value: newMember, dataset: { testid: 'member-email' },
          oninput: (ev) => { newMember = ev.target.value; },
        })),
        el('button', {
          type: 'button', class: 'btn-solid', dataset: { testid: 'member-add' }, onclick: (ev) => add(ev.target),
        }, '加入')),
      membersError ? el('p', { class: 'panel-note', style: { color: 'var(--alert-ink)' } }, membersError) : null,
      members === null && !membersError ? el('p', { class: 'panel-note is-mute' }, '讀取中') : null,
      ...(members || []).map((m) => el('div', { class: 'member-row', dataset: { testid: 'member-row' } },
        el('span', { class: 'mono' }, m.email),
        m.email === mine ? el('span', { class: 'panel-note is-mute' }, '你自己')
          : el('button', {
            type: 'button', class: 'btn', onclick: () => { removing = m.email; render(); },
          }, '移除'))),
      removing ? el('div', { class: 'panel-confirm', dataset: { testid: 'member-confirm' } },
        el('strong', null, `移除 ${removing}？`),
        el('p', { class: 'panel-note' }, '他之後不能再記錄，也看不到一般畫面。登入後仍然可以匯出或刪除自己的資料，請通知他。他的帳號還能登入，要連 AI 一起停，請等他取回資料後，到 Firebase 主控台的 Authentication 停用帳號。'),
        el('div', { class: 'panel-btns' },
          el('button', {
            type: 'button', class: 'btn-solid', dataset: { testid: 'member-remove-go' },
            onclick: (ev) => { const email = removing; changeMembers(ev.target, () => store.members.remove(email), `已移除 ${email}`); },
          }, '確認移除'),
          el('button', { type: 'button', class: 'btn', onclick: () => { removing = null; render(); } }, '取消'))) : null,
      el('details', { class: 'fb-fold' },
        el('summary', null, '資料庫規則（貼到 Firebase 主控台用）'),
        el('p', { class: 'panel-note is-mute' }, `貼在哪：${RULES_WHERE}`),
        el('p', { class: 'panel-note is-mute' }, RULES_WHY),
        el('div', { class: 'panel-btns' }, copyRulesButton('btn')),
        el('pre', { class: 'fb-rules mono' }, FIRESTORE_RULES)));
  }

  function backupSection() {
    return sec('備份',
      '免費方案沒有自動備份，匯出是唯一的備份手段。JSON 是可以還原的完整備份，CSV 是給 Excel 看的。',
      el('div', { class: 'panel-btns' },
        el('button', {
          type: 'button', class: 'btn-solid', dataset: { testid: 'export-json' },
          onclick: (ev) => exportWith(ev.target, (dump) => {
            download(backupName('json'), JSON.stringify(dump, null, 2), 'application/json');
          }),
        }, '匯出 JSON（完整備份）'),
        el('button', {
          type: 'button', class: 'btn', dataset: { testid: 'export-csv-diet' },
          onclick: (ev) => exportWith(ev.target, (dump) => {
            download(backupName('diet'), dietCsv(dump.days, dump.profile, env.today), 'text/csv');
          }),
        }, '匯出 CSV · 每日飲食明細'),
        el('button', {
          type: 'button', class: 'btn', dataset: { testid: 'export-csv-body' },
          onclick: (ev) => exportWith(ev.target, (dump) => {
            download(backupName('body'), bodyCsv(dump.metrics, dump.profile), 'text/csv');
          }),
        }, '匯出 CSV · 每日體組成與圍度')),
      importSection());
  }

  function deleteSection() {
    if (!store.account || !store.user) return null;
    return sec('刪除帳號', '刪掉你的全部紀錄和登入帳號。刪掉之後救不回來，建議先匯出備份。',
      el('div', { class: 'panel-btns' }, el('button', {
        type: 'button', class: 'btn', dataset: { testid: 'panel-delete' }, onclick: () => openDelete({ store }),
      }, '刪除全部資料與帳號')));
  }

  // 還沒登入（或退回本機）的人第一件事是登入，其他時候先看目標。
  let tab = store.mode === 'local' && store.configured ? 'account' : 'goals';
  const account = el('div');
  const panes = { goals: [goals.host], display: [display.host], measure: [machines.host, girths.host], account: [account] };
  const tabsHost = el('div', { class: 'panel-tabs', role: 'tablist', 'aria-label': '設定分類' });
  const body = el('div', { class: 'panel-body' }, ...TABS.map(([id]) => el('div', {
    role: 'tabpanel', id: `panel-pane-${id}`, 'aria-labelledby': `panel-tab-${id}`, dataset: { pane: id },
  }, ...panes[id])));

  function renderTabs() {
    const had = tabsHost.contains(document.activeElement);
    clear(tabsHost);
    for (const [id, label] of TABS) {
      const missing = id === 'goals' && goals.incomplete();
      const node = el('button', {
        type: 'button', role: 'tab', id: `panel-tab-${id}`, 'aria-controls': `panel-pane-${id}`, tabindex: id === tab ? '0' : '-1',
        'aria-selected': String(id === tab), dataset: { testid: `tab-${id}` },
        onclick: () => show(id),
        onkeydown: (ev) => {
          const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
          if (!step) return;
          ev.preventDefault();
          show(TABS[(TABS.findIndex((t) => t[0] === id) + step + TABS.length) % TABS.length][0]);
        },
      }, label, missing ? el('i', { 'aria-hidden': 'true', dataset: { testid: 'tab-missing' } }, '!') : null);
      if (missing) node.setAttribute('aria-label', `${label}，還有資料沒填`);
      tabsHost.appendChild(node);
    }
    for (const pane of body.children) pane.hidden = pane.dataset.pane !== tab;
    if (had) tabsHost.querySelector('[aria-selected="true"]').focus({ preventScroll: true });
  }
  function show(id) {
    if (id === tab) return;
    bar.leave(() => { tab = id; bar.clearNote(); renderTabs(); body.scrollTop = 0; });
  }

  // 只重畫帳號那一頁。其他頁自己管自己，不然名單讀完會把正在打字的欄位換掉。
  function render() {
    const keep = body.scrollTop;
    clear(account);
    for (const x of [nameSection(), keySection(), modeSection(), membersSection(), uploadSection(), backupSection(), deleteSection()]) if (x) account.appendChild(x);
    body.scrollTop = keep;
  }

  root.appendChild(el('div', { class: 'panel-scrim', onclick: () => bar.leave(close) }));
  root.appendChild(el('div', { class: 'panel-sheet' },
    el('div', { class: 'panel-head' },
      el('strong', null, '資料與設定'),
      el('button', { type: 'button', class: 'panel-x', 'aria-label': '關閉', dataset: { testid: 'panel-close' }, onclick: () => bar.leave(close) }, '關閉')),
    tabsHost, body, bar.host));
  ready = true;
  renderTabs();
  render();
  document.body.appendChild(root);
  findOldLocal();
  if (store.admin && store.members) loadMembers();
  const first = root.querySelector('.panel-x');
  if (first) first.focus({ preventScroll: true });
  return close;
}
