// Slim · 資料與設定面板。
// 從頂部那顆狀態籤打開，是覆蓋層不是分頁：**不佔五格 tab、不改 hash**。
// 裝的是三件事：模式與登入、備份（匯出與匯入）、Profile 的目標設定。

import { MEALS, SOURCES } from './schema.js';
import { el, clear, toast } from './ui.js';
import { createLocalStore } from './store.js';
import { checkRestore } from './backup.js';
import { clearAiResults } from './ai-job.js';
import { cleanEmail } from './access.js';
import {
  FIRESTORE_RULES, RULES_WHERE, RULES_WHY, firestoreGuidance, firestoreErrorText, isQuietReason,
} from './fberrors.js';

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
  '日期', '餐次', '食物', '份量', '單位', '熱量kcal', '蛋白g', '脂肪g', '碳水g', '鈉mg', '來源',
];

const SOURCE_LABEL = { label: '營養標示', ai: 'AI 估算', manual: '手動輸入' };

const unitWord = (item) => (item.unit === 'g' ? 'g' : (item.servingLabel || '份'));

export function dietCsv(days) {
  const rows = [];
  for (const day of days || []) {
    for (const meal of MEALS) {
      for (const item of (day.meals && day.meals[meal.key]) || []) {
        rows.push([
          day.date, meal.label, item.name, item.amount, unitWord(item),
          item.kcal, item.protein, item.fat, item.carb,
          item.sodium == null ? '' : item.sodium,
          SOURCE_LABEL[item.source] || item.source || '',
        ]);
      }
    }
  }
  return toCsv(DIET_HEADER, rows);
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

export function bodyCsv(metrics) {
  const rows = (metrics || []).map((m) => [
    m.date, SOURCES[m.source] || m.source,
    ...BODY_KEYS.map((k) => (m[k] == null ? '' : m[k])),
    m.note || '',
  ]);
  return toCsv(BODY_HEADER, rows);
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

// ---- Profile 的目標設定 ----

// optional 的欄位可以留白（存成 null＝沒有設目標，畫面只顯示吃了多少）。
const GOAL_FIELDS = [
  { key: 'heightCm', label: '身高', unit: 'cm', step: 0.5, min: 80, max: 250, optional: true },
  { key: 'age', label: '年齡', unit: '歲', step: 1, min: 10, max: 120, optional: true, int: true },
  { key: 'proteinTargetG', label: '蛋白目標', unit: 'g', step: 1, min: 0, max: 400, optional: true },
  { key: 'kcalTargetBase', label: '熱量基礎上限', unit: 'kcal', step: 10, min: 0, max: 6000, optional: true },
  { key: 'kcalFloor', label: '最低攝取', unit: 'kcal', step: 10, min: 0, max: 4000, optional: true },
  // 脂肪現在是推導值（碳水區間吃剩的那塊），唯一還能設的只有這條最低攝取線。
  { key: 'fatFloorG', label: '脂肪最低', unit: 'g', step: 1, min: 0, max: 300, optional: true },
  // 碳水正常區間＝熱量上限的 carbPctLo%~carbPctHi%，兩端都算不正常。
  { key: 'carbPctLo', label: '碳水下界 %', unit: '%', step: 1, min: 0, max: 100, optional: true },
  { key: 'carbPctHi', label: '碳水上界 %', unit: '%', step: 1, min: 0, max: 100, optional: true },
  { key: 'waterTargetMl', label: '飲水目標', unit: 'ml', step: 100, min: 0, max: 8000, optional: true },
  { key: 'dayRolloverHour', label: '換日時間', unit: '點', step: 1, min: 0, max: 23 },
  { key: 'goalWeightKg', label: '目標體重', unit: 'kg', step: 0.1, min: 0, max: 200, optional: true },
  { key: 'goalBodyFatPct', label: '目標體脂率', unit: '%', step: 0.1, min: 0, max: 70, optional: true },
];

export function parseGoals(draft) {
  const patch = {};
  const errors = [];
  for (const f of GOAL_FIELDS) {
    const raw = String(draft[f.key] ?? '').trim();
    if (raw === '') {
      if (f.optional) { patch[f.key] = null; continue; }
      errors.push(`${f.label}不能留空`);
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) { errors.push(`${f.label}要是數字`); continue; }
    if (n < f.min || n > f.max) { errors.push(`${f.label}要在 ${f.min} 到 ${f.max} 之間`); continue; }
    patch[f.key] = (f.int || f.key === 'dayRolloverHour') ? Math.round(n) : n;
  }
  return errors.length ? { ok: false, errors } : { ok: true, patch };
}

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
    '彈窗被瀏覽器擋住了，已自動改用整頁跳轉。請再按一次「登入 Google」。',
  'auth/popup-closed-by-user':
    '登入視窗被關掉了，已自動改用整頁跳轉。請再按一次「登入 Google」。',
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
  const draft = {};
  for (const f of GOAL_FIELDS) draft[f.key] = String(profile[f.key] ?? '');

  let profileUnread = !!ctx.profileUnread;
  const reread = async () => {
    profile = await store.strict.getProfile();
    profileUnread = false;
    for (const f of GOAL_FIELDS) draft[f.key] = String(profile[f.key] ?? '');
    if (typeof ctx.onProfileSaved === 'function') ctx.onProfileSaved(profile);
  };

  let pending = null;   // 待確認的匯入：{ data, counts }
  const root = el('div', { id: 'slim-panel', class: 'panel-root', role: 'dialog', 'aria-modal': 'true', 'aria-label': '資料與設定' });

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.remove();
    if (typeof ctx.onClose === 'function') ctx.onClose();
  };
  function onKey(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); close(); }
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

  const line = (k, v) => el('div', { class: 'panel-line' },
    el('span', null, k), el('span', { class: 'mono' }, v));

  // 她要的那一串就在這裡。沒有它寫不出 Firestore 安全規則，而面板以前完全沒顯示。
  function uidBlock(uid) {
    return el('div', { class: 'panel-confirm' },
      el('strong', null, '你的 uid'),
      el('p', {
        class: 'mono panel-uid', dataset: { testid: 'panel-uid' },
      }, uid),
      el('p', { class: 'panel-note' },
        '這是你在資料庫裡的資料夾名稱。站長第一次設定管理者時會用到。'),
      el('div', { class: 'panel-btns' },
        el('button', {
          type: 'button', class: 'btn', dataset: { testid: 'panel-copy-uid' },
          onclick: async () => {
            const ok = await copyToClipboard(uid);
            toast(ok ? 'uid 已複製' : '複製不了，請直接選取上面那一串', ok ? 'info' : 'alert');
          },
        }, '複製 uid')));
  }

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
      note = '資料存在 Firestore，離線也能輸入，連線後自動同步。';
    }

    return sec('模式與登入', note,
      line('模式', !synced ? '本機資料' : store.access === 'offline' ? '離線' : 'Firestore 同步'),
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
              if (!got) {
                // 彈窗被擋 → 已改走整頁跳轉，瀏覽器正在離開這個頁面
                toast('彈窗被擋住，已改用整頁跳轉，請稍等', 'info');
                return;
              }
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
            try { await store.signOut(); clearAiResults(); toast('已登出', 'info'); close(); ctx.onAuthChanged && ctx.onAuthChanged(); } catch (err) { toast(`登出失敗：${err.message || err}`, 'alert'); }
          },
        }, '登出')),
      user ? uidBlock(user.uid) : null,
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
              await store.strict.importAll(pending.data);
              verdict = await verifyRestore(pending.data);
              pending = null;
              profile = await store.strict.getProfile();
              profileUnread = false;
              for (const f of GOAL_FIELDS) draft[f.key] = String(profile[f.key] ?? '');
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

  function uploadSection() {
    if (store.mode !== 'firestore') return null;

    if (!uploadPending) {
      return sec('把本機資料搬上雲端',
        '你在本機模式輸入過的東西還留在這台裝置裡，不會自己上去。按下面這顆會先數給你看，確認才寫。',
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
          }, '把這台裝置的本機資料上傳到雲端')));
    }

    const c = uploadPending.counts;
    const nothing = !c.foods && !c.days && !c.metrics;
    return sec('把本機資料搬上雲端', null,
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
                await store.strict.importAll(uploadPending.dump);
                verdict = await verifyRestore(uploadPending.dump);
                uploadPending = null;
                profile = await store.strict.getProfile();
                profileUnread = false;
                for (const f of GOAL_FIELDS) draft[f.key] = String(profile[f.key] ?? '');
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
        el('p', { class: 'panel-note' }, '他之後不能再記錄，也看不到一般畫面。登入後仍然可以匯出自己的資料。'),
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
            download(backupName('diet'), dietCsv(dump.days), 'text/csv');
          }),
        }, '匯出 CSV · 每日飲食明細'),
        el('button', {
          type: 'button', class: 'btn', dataset: { testid: 'export-csv-body' },
          onclick: (ev) => exportWith(ev.target, (dump) => {
            download(backupName('body'), bodyCsv(dump.metrics), 'text/csv');
          }),
        }, '匯出 CSV · 每日體組成與圍度')),
      importSection());
  }

  function goalsSection() {
    if (profileUnread) {
      return sec('目標設定',
        '目前讀不到你的目標，所以先不能改，免得把原本的蓋掉。',
        el('div', { class: 'panel-btns' },
          el('button', {
            type: 'button', class: 'btn', dataset: { testid: 'goal-retry' },
            onclick: async (ev) => {
              ev.target.disabled = true;
              try {
                await reread();
                render();
              } catch (err) {
                ev.target.disabled = false;
                toast(`還是讀不到。${(err && err.message) || err}`, 'alert');
              }
            },
          }, '再讀一次')));
    }
    const rows = GOAL_FIELDS.map((f) => el('div', { class: 'panel-field' },
      el('label', { for: `panel-${f.key}` }, f.label),
      el('span', { class: 'panel-input' },
        el('input', {
          id: `panel-${f.key}`, type: 'number', inputmode: 'decimal',
          step: String(f.step), min: String(f.min), max: String(f.max),
          class: 'mono', value: draft[f.key], placeholder: f.optional ? '沒填也可以' : '必填',
          dataset: { testid: `goal-${f.key}` },
          oninput: (ev) => { draft[f.key] = ev.target.value; },
          style: {
            background: 'var(--card-sunk)', border: '0', borderRadius: 'var(--r-btn)',
            boxShadow: 'inset 0 3px 6px rgba(31,45,61,.16)', padding: '6px 10px',
          },
        }),
        el('span', { class: 'panel-unit' }, f.unit))));

    return sec('目標設定',
      '這些是兩根量柱與達成率的基準。跑滿 14 天後可以用趨勢畫面的實測 TDEE 回來調熱量。'
      + '身高與年齡只給 BMI、腰高比與理想範圍用，沒填也能存，只是那幾個欄位會顯示「—」。',
      ...rows,
      el('p', { class: 'panel-note is-mute' }, '換日時間 4 點的意思是：半夜 2 點吃的宵夜算前一天。'),
      el('div', { class: 'panel-btns' },
        el('button', {
          type: 'button', class: 'btn-solid', dataset: { testid: 'goal-save' },
          onclick: async (ev) => {
            const parsed = parseGoals(draft);
            if (!parsed.ok) { toast(parsed.errors[0], 'alert'); return; }
            ev.target.disabled = true;
            try {
              profile = await store.strict.setProfile(parsed.patch);
              toast('目標已更新', 'info');
              if (typeof ctx.onProfileSaved === 'function') ctx.onProfileSaved(profile);
            } catch (err) {
              toast(`存不起來：${err.message || err}`, 'alert');
            }
            ev.target.disabled = false;
          },
        }, '存起來')));
  }

  function render() {
    clear(root);
    root.appendChild(el('div', { class: 'panel-scrim', onclick: close }));
    root.appendChild(el('div', {
      class: 'panel-sheet',
      style: {
        borderRadius: '24px 24px 0 0', borderTop: 'none',
        boxShadow: '0 -8px 20px rgba(31,45,61,.18)',
      },
    },
      el('div', { class: 'panel-head' },
        el('div', null,
          el('strong', null, '資料與設定'),
          el('span', null, '備份、登入、目標')),
        el('button', {
          type: 'button', class: 'panel-x', 'aria-label': '關閉',
          dataset: { testid: 'panel-close' }, onclick: close,
          style: {
            border: 'none', borderRadius: 'var(--r-btn)',
            background: 'transparent', boxShadow: 'none',
          },
        }, '關閉')),
      el('div', { class: 'panel-body' },
        modeSection(),
        membersSection(),
        uploadSection(),
        backupSection(),
        goalsSection())));
  }

  render();
  document.body.appendChild(root);
  if (store.admin && store.members) loadMembers();
  const first = root.querySelector('.panel-x');
  if (first) first.focus({ preventScroll: true });
  return close;
}
