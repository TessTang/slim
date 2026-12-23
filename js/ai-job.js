// 一次 AI 問答的狀態住在這裡，不住在畫面裡。
//
// 為什麼要有這個檔：切日期走 index.html 的 setDate() → mountScreen()，畫面模組整支重新
// mount，`st` 全部重新初始化。在那之前送出去的請求還在跑，但收到的結果會寫進一個已經沒
// 人看的 st ⇒ 她等了一到三分鐘的報告就這樣不見了，而 Gemini 那邊早就算完了。
//
// 搬到模組層之後，切日期、切分頁、在畫面之間來回都不影響。
// ⚠️ **重新整理或關掉 app 仍然會斷**——fetch 的壽命綁在這個網頁上，要活過重新整理得搬進
// Service Worker，那是另一個量級的工程。這件事在按鈕旁邊寫給她看，不讓她自己猜。
//
// 同時只有一個任務在跑（畫面那顆鈕本來就擋連按），所以 job 只有一格。
// 但「結果」有兩格：估算與營養標示回的 JSON（reply）跟期間報告（report）是兩塊互不相干
// 的產出——按了報告不該把還沒匯入的 JSON 弄掉。
//
// 持久化由呼叫端決定（startAiJob 的 persist）。目前只有報告會寫：它是唯讀的散文，留著
// 隔天還看得到；估算的 JSON 刻意不留，不然關掉再開會冒出一份來路不明的待匯入資料。

import { scopedKey, onScopeChange } from './scope.js';

const keyOf = (slot) => scopedKey(`aiResult:${slot}`);
const SLOTS = ['reply', 'report'];

// note 是「正在跑的這一次想對她說的一句話」（目前只有重試用）。放在這裡而不是畫面裡，
// 理由跟 asking 一樣：切日期會把畫面整支重建，寫在 st 裡的東西全部不見。
// 這個檔照舊不知道那句話是什麼意思——字串由 work() 那邊給。
const job = { kind: null, asking: false, error: null, at: 0, note: '' };
const results = { reply: null, report: null };
const listeners = new Set();
let loaded = false;
// 換帳號：上一個人的結果不留在記憶體裡。work 還在跑的話，generation 讓它回來時不寫進新帳號。
let generation = 0;
function forget() {
  generation += 1;
  loaded = false;
  Object.assign(job, { kind: null, asking: false, error: null, at: 0, note: '' });
  for (const slot of SLOTS) results[slot] = null;
}
onScopeChange(forget);

function emit() {
  listeners.forEach((fn) => {
    try { fn(); } catch (err) { console.warn('ai-job 通知失敗', err); }
  });
}

function loadOnce() {
  if (loaded) return;
  loaded = true;
  for (const slot of SLOTS) {
    try {
      const raw = localStorage.getItem(keyOf(slot));
      if (!raw) continue;
      const obj = JSON.parse(raw);
      if (obj && typeof obj.text === 'string') results[slot] = obj;
    } catch (err) {
      // 無痕模式或上一版寫壞的 JSON。讀不回來就是沒有上次的結果，不該讓畫面掛掉。
    }
  }
}

export function aiJob() {
  return {
    kind: job.kind, asking: job.asking, error: job.error, at: job.at, note: job.note,
  };
}

export function aiResult(slot) {
  loadOnce();
  return results[slot] || null;
}

export function setAiResult(slot, value, opts) {
  loadOnce();
  results[slot] = value || null;
  if (opts && opts.persist) {
    try {
      if (value) localStorage.setItem(keyOf(slot), JSON.stringify(value));
      else localStorage.removeItem(keyOf(slot));
    } catch (err) {
      // 寫不進去就只活在這次開著的期間，不是錯誤。
    }
  }
  emit();
}

// 登出時呼叫。報告裡有體重與體脂，不留在共用的裝置上。
export function clearAiResults() {
  for (const slot of SLOTS) {
    try { localStorage.removeItem(keyOf(slot)); } catch (err) { /* 無痕模式 */ }
  }
  forget();
}

export function clearAiJobError() {
  if (!job.error) return;
  job.error = null;
  emit();
}

// work 是個 thunk，所以「讀 store 組提示詞」也算在「正在問」裡面，鈕不會在讀檔時還能按。
// classify 由呼叫端給：這個檔不該知道 Gemini 的錯誤長什麼樣。
export async function startAiJob({ kind, slot, meta, work, classify, persist }) {
  if (job.asking) return false;
  const mine = generation;
  job.kind = kind || null;
  job.asking = true;
  job.error = null;
  job.at = Date.now();
  job.note = '';
  emit();
  // work 拿得到一個 setNote：中途想說什麼（「正在再試一次」）就呼叫它，畫面會跟著更新。
  // 沒呼叫就是沒話說，不是錯誤。
  const setNote = (text) => {
    if (!job.asking || mine !== generation) return;
    job.note = String(text == null ? '' : text);
    emit();
  };
  try {
    const text = await work(setNote);
    if (mine !== generation) return false;   // 等的時候換了帳號，這份不是現在這個人的
    job.asking = false;
    setAiResult(slot, { text, meta: meta || null, at: Date.now() }, { persist });
  } catch (err) {
    if (mine !== generation) return false;
    job.error = classify ? classify(err)
      : { text: (err && err.message) ? err.message : String(err) };
  } finally {
    if (mine === generation) {
      job.asking = false;
      job.note = '';
      emit();
    }
  }
  return true;
}

export function onAiJobChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
