// 屏 5 · AI 橋接。
// 照片去哪裡，一個分頁一個答案，不要含混（2026-12-11 改寫：估算也接上 API 了）：
//   估算 · 照片估熱量 → 「用 AI 估這張照片」那顆鈕會把照片送到 Google 的 Gemini。
//                       只進那一次請求，不落地、不寫資料庫（契約 §8）。
//   估算 · 期間分析報告 → 只送你的數字，一張照片都不送。回來的散文也不寫資料庫。
//   產出圖片           → 照片不離開這台裝置（圖是程式自己畫的）。
//   營養標示           → 「用 AI 讀照片」那顆鈕會把照片送到 Gemini，同上。
// 三條 API 路旁邊那條人工貼的路照舊，一個字沒動，照片完全不經過程式。
import { reportNeedsConsent, reportConsentPatch } from '../consent.js';
import { askReportConsent } from '../account.js';
import { MEALS } from '../schema.js';
import { bodyFrom } from '../machines.js';
import { el, clear, toast } from '../ui.js';
import { dayTotals, addDays, todayKey, measuredTdee, kcalCeiling, periodSummary } from '../nutrition.js';
import { profileOn, stampTargets } from '../snapshot.js';
import { renderDailyReport, ensureReportFont } from '../report-image.js';
import { renderPeriodReport, ensurePeriodFont } from '../period-image.js';
import {
  buildPhotoPrompt, buildReportPrompt, buildFoodLabelPrompt,
  parseAiReply, coerceEnvelope, validatePayload, payloadToDayItems,
  parseReportHighlights,
  isFoodLabelReply, payloadToFoods, estimateFoodsPlan,
  foodLabelResponseSchema, mealEstimateResponseSchema,
  dataUrlToInline, inlineBudgetError, inlineBytes, classifyAiError, askWithRetry,
  NO_APP_CODE, MAX_INLINE_BYTES, AI_OPTIONS, AI_MODELS,
} from '../ai-prompts.js';
import {
  aiJob, aiResult, setAiResult, startAiJob, clearAiJobError, onAiJobChange,
} from '../ai-job.js';
import { readInlinePart, UNREADABLE, BAD_FORMAT } from '../image-shrink.js';
import { keyStore, askOwn, ownKeyFirst, modelsFor, destinationOf } from '../own-key.js';

// 排隊時依序往下換的模型鏈：第一顆是主力，後面幾顆是「那顆塞車時換一條隊伍」。
// 三條 API 路共用同一條鏈。要加減次數就改這個陣列，別處一個字都不用動。
//
// 這四顆 2026-12-21 逐字核對過官方頁（firebase.google.com/docs/ai-logic/models?api=dev
// 與 aistudio.google.com/docs/pricing）：都支援圖片輸入、都在免費層。
// ⚠️ 免費層**沒有** gemini-4-neon 與 gemini-4-carbon（官方寫 Not available），
// 所以那兩顆不能放進來——放了就是每次重試都浪費一輪在必定失敗的請求上。
// 順序是「品質由高往低」：排不到隊的時候，一個粗一點的估算遠好過一句「沒排到」。
// ⚠️ 官方沒說過哪顆比較不會過載（查過，一句都沒有），所以「換一顆會比較好排」是
// 假設不是保證；真正的證據只能從她下次的 HAR 來。
// 一張營養標示正面加背面就夠了，第三張留給「一次拍到兩個商品」。
const MAX_LABEL_PHOTOS = 3;
// 排到隊尾時換下一顆再送，中間等這麼久。
// ⚠️ 最壞情況她會等很久：每一次 Firebase 自己的上限是 180 秒（見 classifyAiError 的
// 逾時那段），四次就是 12 分鐘再加三次等待。所以「正在換一顆再送」這句話一定要說出來，
// 不然那段空白看起來就是當機。
const RETRY_WAIT_MS = 5000;
// 不講模型代號——那串字對她沒有意義。講的是「第幾次、還會試幾次」，
// 因為她真正想知道的是「我還要站在這裡多久」。
const RETRY_NOTE = ({ attempt, total }) => `第 ${attempt - 1} 次沒排到，`
  + `正在換一顆模型再送…（第 ${attempt} 次，最多 ${total} 次）`;

const NOTE_SAMPLE = '圖片中的是便當，炸雞腿有去皮';
// 沒拍照的時候那個欄位就是「我吃了什麼」，範例句也要換一句——
// 刻意用她自己舉的那個例子，因為「含皮重」正是最容易算錯的寫法。
const NOTE_SAMPLE_TEXT = '香蕉一根，含皮重 220 g';

// 拍照當下多半就是在吃那一餐，預設跟著時段走。選錯一次就會把晚餐記進早餐。
const MEAL_BY_HOUR = [
  [10, 'breakfast'], [14, 'lunch'], [17, 'snack'], [21, 'dinner'],
];

function mealForNow(now = new Date()) {
  const h = now.getHours();
  for (const [until, key] of MEAL_BY_HOUR) if (h < until) return key;
  return 'snack';
}
const PERIODS = [7, 14, 30, 90];
const CONF_LABEL = { high: '高', medium: '中', low: '低' };

const CSS = `
.ai-wrap { background:var(--paper); color:var(--ink); padding-bottom:28px;
  font-family:var(--font-sans); }
.ai-wrap * { box-sizing:border-box; }
.ai-head { padding:10px 18px 12px; border-bottom:1px solid var(--line); }
.ai-h1 { font-size:19px; font-weight:700; letter-spacing:.5px; }
.ai-sub { font-size:13px; color:var(--ink-70); margin-top:2px; }
.ai-sec { font-size:13px; font-weight:700; color:var(--ink-70); letter-spacing:2px;
  padding:16px 22px 2px; margin-top:0; border-top:0; }
.ai-sec-1 { padding-top:2px; }
.ai-pad { background:var(--card); border-radius:var(--r-card); margin:12px 18px;
  padding:14px 16px; }
.ai-row { display:flex; gap:10px; margin-top:10px; }
.ai-row > * { flex:1; min-width:0; }
.ai-lab { display:block; font-size:12px; font-weight:700; color:var(--ink-70);
  letter-spacing:1px; margin-bottom:5px; }
.ai-lab-row { display:flex; justify-content:space-between; align-items:center; gap:10px; }
.ai-lab-row .ai-lab { margin-bottom:5px; }
.ai-next { font-size:13.5px; line-height:1.7; color:var(--ink); border-left:3px solid var(--accent);
  background:var(--card); padding:9px 12px; margin-top:12px; }
.ai-in, .ai-ta, .ai-sel { width:100%; background:var(--card-sunk); color:var(--ink);
  border:0; font-family:inherit; font-size:15px; padding:10px 12px;
  border-radius:var(--r-btn); box-shadow:inset 0 3px 6px rgba(31,45,61,.16);
  -webkit-appearance:none; appearance:none; }
.ai-ta { min-height:76px; line-height:1.7; resize:vertical; }
.ai-in:focus, .ai-ta:focus, .ai-sel:focus { outline:2px solid var(--accent-ink); outline-offset:-1px; }
.ai-seg { display:flex; gap:10px; margin-top:2px; }
.ai-seg button { flex:1; background:var(--card); color:var(--ink-70); border:0;
  border-radius:var(--r-btn); font-family:inherit; font-size:14px; font-weight:700; padding:11px 0;
  letter-spacing:1px; cursor:pointer; box-shadow:var(--lift);
  transition:transform .06s ease, box-shadow .06s ease; }
.ai-seg button:active:not(:disabled) { transform:translateY(3px); box-shadow:var(--lift-press); }
.ai-seg button[aria-pressed="true"] { background:var(--ink); color:var(--paper); }
.ai-btn, .ai-btn-s { display:block; width:100%; border:0; border-radius:var(--r-btn);
  background:var(--card); color:var(--ink); font-family:inherit; font-size:15px;
  font-weight:700; padding:13px 0; letter-spacing:1px; cursor:pointer;
  box-shadow:var(--lift); transition:transform .06s ease, box-shadow .06s ease; }
.ai-btn-s { background:var(--ink); color:var(--paper); }
.ai-btn:active:not(:disabled), .ai-btn-s:active:not(:disabled) {
  transform:translateY(3px); box-shadow:var(--lift-press); }
.ai-btn:disabled, .ai-btn-s:disabled { opacity:.45; cursor:default; box-shadow:none; }
.ai-mini { background:var(--card); border:0; border-radius:var(--r-btn); color:var(--ink-70);
  font-family:inherit; font-size:12px; font-weight:700; padding:6px 12px; cursor:pointer;
  letter-spacing:1px; box-shadow:var(--lift); transition:transform .06s ease, box-shadow .06s ease; }
.ai-mini:active:not(:disabled) { transform:translateY(3px); box-shadow:var(--lift-press); }
.ai-pre { font-family:var(--font-mono); font-size:12.5px;
  line-height:1.75; color:var(--ink-70); white-space:pre-wrap; word-break:break-word;
  background:var(--card-sunk); border:0; border-radius:var(--r-btn);
  box-shadow:inset 0 3px 6px rgba(31,45,61,.16);
  padding:12px; max-height:170px; overflow:auto; margin-top:10px; }
.ai-note { font-size:13px; color:var(--ink-70); line-height:1.75; margin-top:8px; }
/* 期間報告是給人讀的正文，不是指令傾印：所以字要夠大（契約 §8 的 14px 下限）、
   行高要鬆、而且用內文字體不用等寬。沒有 markdown 轉譯器——這個專案沒有建置流程，
   不加依賴，所以 ## 與 ** 原樣顯示，換行靠 pre-wrap 保住。 */
.ai-report { font-family:var(--font-sans); font-size:14.5px; line-height:1.85; color:var(--ink);
  white-space:pre-wrap; word-break:break-word;
  background:var(--card-sunk); border:0; border-radius:var(--r-btn);
  box-shadow:inset 0 3px 6px rgba(31,45,61,.16);
  padding:14px; max-height:440px; overflow:auto; margin-top:10px; }
/* 一段裡的兩條路。小標而不是分頁——退路要一直看得見，不能收在開關後面。 */
.ai-way { font-size:12px; letter-spacing:2px; font-weight:700; color:var(--ink-70);
  padding-bottom:8px; }
.ai-way-2 { margin-top:22px; padding-top:14px; border-top:1px solid var(--line); }
.ai-bad { border-left:3px solid var(--alert); padding:10px 12px; margin-top:10px;
  background:var(--card); }
.ai-bad-h { font-size:14px; font-weight:700; color:var(--alert-ink); }
.ai-bad ul { margin:7px 0 0; padding-left:20px; }
.ai-bad li { font-size:13.5px; line-height:1.8; color:var(--ink); }
.ai-ok { border-left:3px solid var(--accent); padding:10px 12px; margin-top:10px;
  background:var(--card); font-size:13.5px; line-height:1.75; color:var(--ink); }
.ai-tbl { width:100%; border-collapse:collapse; margin-top:10px; }
.ai-tbl th { font-size:12px; font-weight:500; color:var(--ink-70); text-align:left;
  padding:6px 0; border-bottom:1px solid var(--line-strong); letter-spacing:1px; }
.ai-tbl td { font-size:14px; padding:9px 0; border-bottom:1px solid var(--line-faint);
  vertical-align:top; }
.ai-tbl .r { text-align:right; white-space:nowrap; padding-left:10px; }
.ai-tbl th.r { padding-left:10px; }
.ai-mono { font-family:var(--font-mono);
  font-variant-numeric:tabular-nums; }
.ai-sum { display:flex; border:1px solid var(--line-strong); margin-top:14px; }
.ai-sum > div { flex:1; padding:11px 13px; }
.ai-sum > div + div { border-left:1px solid var(--line-strong); }
.ai-sum-k { font-size:12px; color:var(--ink-70); letter-spacing:1px; }
.ai-sum-v { font-family:var(--font-mono);
  font-variant-numeric:tabular-nums; font-size:17px; font-weight:700; margin-top:4px; }
.ai-arrow { color:var(--ink-70); font-size:14px; font-weight:400; }
.ai-delta { color:var(--accent-ink); }
.ai-empty { font-size:14px; color:var(--ink-70); line-height:1.75; }
.ai-acts { display:flex; gap:10px; margin-top:14px; }
.ai-acts > * { flex:1; }
.ai-cap { font-size:12px; color:var(--ink-70); letter-spacing:1px; margin-top:12px; }
.ai-tabs { display:flex; gap:10px; padding:12px 18px 0; }
.ai-tabs button { flex:1; background:var(--card); color:var(--ink-70);
  border:1px solid var(--line-strong); font-family:inherit; font-size:15px; font-weight:700;
  padding:12px 0; letter-spacing:1px; cursor:pointer; border-radius:var(--r-btn); }
.ai-tabs button[aria-pressed="true"] { background:var(--ink); color:var(--paper); border-color:var(--ink); }
.ai-pick { display:block; width:100%; text-align:center; background:var(--card); color:var(--ink);
  border:1px dashed var(--line-strong); border-radius:var(--r-btn); font-size:15px; font-weight:700;
  padding:16px 0; letter-spacing:1px; cursor:pointer; margin-top:10px; }
.ai-thumbs { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-top:10px; }
.ai-thumb { position:relative; aspect-ratio:1/1; border-radius:12px; overflow:hidden;
  background:var(--card-sunk); }
.ai-thumb img { width:100%; height:100%; object-fit:contain; display:block; }
.ai-thumb button { position:absolute; top:4px; right:4px; width:26px; height:26px; border:0;
  border-radius:999px; background:var(--ink); color:var(--paper); font-family:inherit;
  font-size:14px; font-weight:700; line-height:26px; padding:0; cursor:pointer; }
.ai-sheet { width:100%; display:block; margin-top:12px; border-radius:var(--r-card);
  box-shadow:0 8px 14px rgba(31,45,61,.14); }
.ai-dl { display:block; width:100%; text-align:center; text-decoration:none;
  background:var(--accent-deep); color:#fff; border-radius:var(--r-btn); font-size:15px;
  font-weight:700; padding:14px 0; letter-spacing:1px; margin-top:12px; }
.ai-scroll { overflow-x:auto; margin-top:10px; }
.ai-scroll .ai-tbl { margin-top:0; min-width:560px; }
.ai-basis { display:flex; gap:6px; flex-wrap:wrap; }
/* 預覽裡逐筆的「存進食物庫」。勾選框要夠大顆——這是在手機上用拇指按的。 */
.ai-chk { display:inline-flex; align-items:center; gap:6px; cursor:pointer; }
.ai-chk input { width:18px; height:18px; accent-color:var(--ink); cursor:pointer; }
.ai-basis button { background:var(--card); color:var(--ink-70); border:1px solid var(--line-strong);
  border-radius:var(--r-btn); font-family:inherit; font-size:12px; font-weight:700;
  padding:6px 9px; letter-spacing:1px; cursor:pointer; white-space:nowrap; }
.ai-basis button[aria-pressed="true"] { background:var(--ink); color:var(--paper); border-color:var(--ink); }
.ai-basis button:disabled { opacity:.42; cursor:default; }
.ai-tag { font-size:12px; font-weight:700; letter-spacing:1px; white-space:nowrap; }
.ai-tag-new { color:var(--accent-ink); }
.ai-mt3 { margin-top:3px; }
.ai-mb3 { margin-bottom:3px; }
.ai-mt10 { margin-top:10px; }
.ai-mt12 { margin-top:12px; }
.ai-mt14 { margin-top:14px; }
`;

function ensureCss() {
  if (document.getElementById('ai-bridge-css')) return;
  document.head.appendChild(el('style', { id: 'ai-bridge-css' }, CSS));
}

const n0 = v => Math.round(Number(v) || 0);
const n1 = v => Math.round((Number(v) || 0) * 10) / 10;

export default {
  id: 'ai',
  label: 'AI 橋接',

  async mount(container, ctx) {
    ensureCss();

    const st = {
      // estimate = 估算（原本的三段）／label = 營養標示匯入／image = 產出圖片
      tab: 'estimate',
      photos: [],        // { file, url } — 產出圖片用。只在記憶體裡，不上傳、不寫資料庫
      sheetUrl: '',
      drawing: false,
      // 營養標示那一條：這幾張會送進 Gemini 的請求裡，之後就丟掉。
      // 刻意跟 st.photos 分開——不然在這邊選的照片會跑到「產出圖片」分頁去。
      labelPhotos: [],
      asking: false,
      // 正在跑的這一次想對她說的話（目前只有「在自動再試」）。來源是 ai-job.js 的 note，
      // 空字串就照原本的按鈕文字走。
      aiNote: '',
      aiError: null,
      mode: 'photo',
      meal: ctx.params && ctx.params.meal ? ctx.params.meal : mealForNow(),
      date: ctx.date,
      note: '',
      periodDays: 14,
      withPeriod: true,
      prompt: '',
      // 期間分析報告回來的散文。不寫 store；會留在這台裝置的 localStorage（見 ai-job.js）。
      report: '',
      reportMeta: null,
      // 報告整理成的那張圖。blob URL 要自己收（離開畫面、換報告、按清掉都要 revoke）。
      reportUrl: '',
      reportDrawing: false,
      // 這張圖是用哪一次的報告畫的。報告換了新的，舊圖就不再算數——
      // 不收掉的話，畫面上會是「新報告 ＋ 上一次的圖」，而兩者看的期間可能不同。
      reportAt: 0,
      reply: '',
      // 這份 JSON 是問的時候哪一天／哪一餐的，匯入要照它走而不是照畫面現在停的日期。
      replyMeta: null,
      replyAt: 0,
      errors: null,
      parseError: null,
      pending: null,
      pendingFoods: null,
      writing: false,
    };

    const root = el('div', { class: 'ai-wrap' });
    container.appendChild(root);

    async function loadDay(date) {
      const day = await ctx.store.getDay(date);
      return { day, totals: dayTotals(day) };
    }

    // 生理期是敏感資料：開了標記才有，而且每次都可以選擇不帶。
    const withPeriod = () => !!ctx.profile.trackPeriod && st.withPeriod;

    // 只用來判斷適不適合減脂的說法，體重本身不寫進提示詞。
    const bodyNow = async () => bodyFrom(await ctx.store.listMetrics('2000-01-01', todayKey(ctx.profile, new Date())), ctx.profile);

    async function generate() {
      if (st.tab === 'label') {
        // 標示上有什麼就讀什麼，這支提示詞不需要我這邊的任何上下文。
        st.prompt = buildFoodLabelPrompt();
      } else if (st.mode === 'photo') {
        st.prompt = buildPhotoPrompt({
          profile: ctx.profile, body: await bodyNow(),
          note: st.note, meal: st.meal, date: st.date,
          hasPhotos: st.photos.length > 0,
        });
      } else {
        const from = addDays(st.date, -(st.periodDays - 1));
        const [days, metrics] = await Promise.all([
          ctx.store.listDays(from, st.date),
          ctx.store.listMetrics(from, st.date),
        ]);
        st.prompt = buildReportPrompt({
          profile: ctx.profile, days, metrics,
          measuredTdee: measuredTdee(days, metrics, Math.min(st.periodDays, 14), ctx.profile),
          includePeriod: withPeriod(),
        });
      }
      // 先繪製，#ai-prompt 存在之後降級路徑才選得到全文。
      render();
      await copy(st.prompt);
    }

    // opts.done 是成功的 toast 文字、opts.sel 是剪貼簿不給用時要選取哪一塊。
    // 預設是「指令」那一塊；期間報告複製的是回覆，所以兩個都要換。
    async function copy(text, opts) {
      const o = opts || {};
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          toast(o.done || '指令已複製到剪貼簿。貼到任何 AI 對話裡，照片直接拖進去。', 'info');
          return;
        }
      } catch (err) {
        // 沒有剪貼簿權限就降級成手動複製，不要把錯誤丟給使用者。
      }
      selectText(o.sel || '#ai-prompt');
    }

    function selectText(sel) {
      const pre = root.querySelector(sel);
      if (!pre) return;
      try {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        if (document.execCommand && document.execCommand('copy')) {
          toast('已複製到剪貼簿（降級路徑）。', 'info');
          return;
        }
      } catch (err) {
        // 連選取都不行就只剩下文字提示。
      }
      toast('這個瀏覽器不給程式用剪貼簿。指令全文已選取，請自己按 Ctrl+C 或長按複製。', 'alert');
    }

    /* ---------- 直接問 Gemini（三條路共用；人工貼的那條路一個字都沒動） ---------- */

    function addLabelPhotos(files) {
      const room = MAX_LABEL_PHOTOS - st.labelPhotos.length;
      if (room <= 0) {
        toast(`最多 ${MAX_LABEL_PHOTOS} 張，先刪掉一張再加。`, 'alert');
        return;
      }
      const picked = Array.from(files).filter(f => f && f.type.startsWith('image/'));
      if (!picked.length) return;
      for (const f of picked.slice(0, room)) {
        st.labelPhotos.push({ file: f, url: URL.createObjectURL(f) });
      }
      st.aiError = null;
      clearAiJobError();
      render();
    }

    function removeLabelPhoto(i) {
      const got = st.labelPhotos[i];
      if (!got) return;
      URL.revokeObjectURL(got.url);
      st.labelPhotos.splice(i, 1);
      render();
    }

    function dropLabelPhotos() {
      for (const p of st.labelPhotos) URL.revokeObjectURL(p.url);
      st.labelPhotos = [];
    }

    // 照片只在這裡變成 base64，進這一次請求，然後連同 data URL 一起被丟掉。
    // 縮圖與讀檔都在 readInlinePart 裡（那邊才測得到接線）；這裡只負責
    // 把它回報的 code 換成「哪一張、怎麼了」——只有這裡知道檔名。
    // 按下去會送到哪一家：有填自己的金鑰就是那一家，沒有就是共用的 Google Gemini。每次畫都重讀，設定改了馬上跟著變。
    const where = () => destinationOf(keyStore(ctx.store.user && ctx.store.user.uid).get());

    async function fileToInline(file) {
      try {
        return await readInlinePart(file, dataUrlToInline);
      } catch (err) {
        const code = err && err.code;
        if (code === BAD_FORMAT) throw new Error(`「${file.name}」不是看得懂的圖片格式`);
        if (code === UNREADABLE) throw new Error(`「${file.name}」這張讀不開`);
        throw err;
      }
    }

    // 送一次請求。三條路的差別只有三件事：送哪些照片、送哪支提示詞、要不要 responseSchema。
    // schema 為 null 就是要散文（期間報告），**不可以**連帶把 responseMimeType 設成 JSON。
    async function askGemini({ photos, prompt, schema, setNote }) {
      const parts = await Promise.all((photos || []).map(p => fileToInline(p.file)));
      const tooBig = inlineBudgetError(parts, MAX_INLINE_BYTES);
      if (tooBig) throw new Error(tooBig);

      // 共用額度那條路要用到 Firebase。自己的金鑰那條不用，所以等真的要走共用時才載入。
      let hand = null;
      const loadShared = async () => {
        if (hand) return;
        const fb = await import('../firebase.js');
        hand = await fb.loadAi();
        if (!hand) {
          const err = new Error('沒有可用的 Firebase app');
          err.code = NO_APP_CODE;
          throw err;
        }
      };
      // 每一次送出都重建一顆 model：換模型就是換這個字串，而建構不碰網路，很便宜。
      const buildModel = modelName => hand.ai.getGenerativeModel(
        // AI_OPTIONS 帶的 useLimitedUseAppCheckTokens 不是可有可無：少了它一律 401（見那邊的註解）。
        hand.ai.getAI(hand.app, { backend: new hand.ai.GoogleAIBackend(), ...AI_OPTIONS }),
        {
          model: modelName,
          // 13.2.0 實測：設了 responseSchema 而 mime 不是 application/json，建構 model
          // 當場就擲 AIError(unsupported)。兩個要一起給，也要一起不給。
          generationConfig: schema
            ? { responseMimeType: 'application/json', responseSchema: schema(hand.ai.Schema) }
            : {},
        },
      );
      // 斷線與逾時都沒有狀態碼可以分類，「送了多大、等了多久」是那時唯一有用的線索。
      // 掛在錯誤上讓 classifyAiError 寫進她看得到的那句話裡。
      // elapsedMs 量的是**這一次**請求，不是她總共等了多久——不然重試過之後會冒出
      // 「等了三分鐘…（等了 365 秒）」這種自打嘴巴的句子。她送了幾次由 attempts 講。
      //
      // modelName 由 askWithRetry 給（第幾次用哪一顆是那邊的事）。它也掛到錯誤上：
      // 下次抓 HAR 時「是哪一顆塞的」就不必靠猜。
      // send 是「用哪一條路送」：共用額度走 Firebase，自己的金鑰直接問 Google。兩條路記的線索一樣。
      const timed = send => async (modelName) => {
        const startedAt = Date.now();
        try {
          return await send(modelName);
        } catch (err) {
          if (err && typeof err === 'object') {
            err.sentBytes = inlineBytes(parts);
            err.elapsedMs = Date.now() - startedAt;
            err.model = modelName;
          }
          throw err;
        }
      };

      // 排隊類才換下一顆，判準與整條鏈都在 ai-prompts.js（測得到的地方）。
      // parts 刻意在外面算好：換模型不該把照片重新縮一次、重新 base64 一次。
      const chain = (send, models = AI_MODELS) => askWithRetry(timed(send), {
        models,
        setNote: setNote || (() => {}),
        note: RETRY_NOTE,
        waitMs: RETRY_WAIT_MS,
      });
      const shared = async () => {
        await loadShared();
        return chain(async modelName => (await buildModel(modelName).generateContent([prompt, ...parts])).response.text());
      };
      // 在設定填了自己的金鑰：先用自己的額度，問他選的那一家。用完或不能用就改用共用的，並講出來（own-key.js）。
      const keys = keyStore(ctx.store.user && ctx.store.user.uid);
      const config = keys.get();
      const answer = await ownKeyFirst({
        config,
        direct: () => chain(modelName => askOwn({ config, model: modelName, prompt, parts, schema }), modelsFor(config)),
        shared,
        onFallback: (why) => {
          keys.setNote({ at: new Date().toISOString(), kind: why.kind, text: why.text });
          toast(why.text, 'alert');
          if (setNote) setNote(why.text);
        },
      });
      return answer;
    }

    // 三條路共用的外殼：擋連按、清掉上一次的錯、失敗一律走 classifyAiError。
    // prompt 是個 thunk，所以讀 store 的那段也算在「正在問」裡面，鈕不會在讀檔時還能按。
    //
    // 任務本身交給 ai-job.js 跑：切日期會把這支畫面整個重建（見那邊的檔頭），寫在 st 裡
    // 的進行中狀態與結果都會跟著不見，而請求早就送出去了。結果由下面那個訂閱抄回 st。
    function runAsk({ kind, slot, meta, photos, prompt, schema, persist }) {
      if (st.asking) return;
      st.errors = null;
      st.parseError = null;
      clearAiJobError();
      return startAiJob({
        kind, slot, meta, persist,
        work: async setNote => askGemini({ photos, prompt: await prompt(), schema, setNote }),
        classify: err => classifyAiError(err, {
          online: typeof navigator === 'object' && navigator ? navigator.onLine : true,
        }),
      });
    }

    // 把 ai-job.js 的現況抄回 st，所以 render 完全不用知道任務住在別的地方。
    // 回傳「有沒有新的 JSON 結果」——有的話呼叫端要跑一次 parse()。
    //
    // 回來的東西照原樣放進那個 textarea：她看得到 AI 到底回了什麼、改得動，
    // 而且接下來走的是跟人工貼版**完全同一條**驗證（parse → validatePayload）。
    // responseSchema 管得了形狀，管不了「脂肪 900 公克」。
    function syncFromJob() {
      const j = aiJob();
      st.asking = j.asking;
      st.aiNote = j.note || '';
      st.aiError = j.error;

      const rep = aiResult('report');
      st.report = rep ? rep.text : '';
      st.reportMeta = rep ? rep.meta : null;
      const repAt = rep ? (rep.at || 0) : 0;
      if (repAt !== st.reportAt) {
        st.reportAt = repAt;
        dropReportSheet();
      }

      const rp = aiResult('reply');
      if (rp && rp.at !== st.replyAt) {
        // 只在「真的有新結果」時覆蓋 textarea。不加這個判斷，每次 render 都會把她
        // 手改的字蓋回 AI 原本那一版。
        st.reply = rp.text;
        st.replyMeta = rp.meta;
        st.replyAt = rp.at;
        return true;
      }
      if (!rp && st.replyAt) {
        st.replyAt = 0;
        st.replyMeta = null;
      }
      return false;
    }

    function askAi() {
      if (!st.labelPhotos.length) {
        toast('先選一張營養標示的照片。', 'alert');
        return;
      }
      return runAsk({
        kind: 'label',
        slot: 'reply',
        // 標示匯入進的是食物庫，跟日期無關，所以 meta 不帶日期。
        meta: { kind: 'label' },
        photos: st.labelPhotos,
        // 提示詞用同一支 buildFoodLabelPrompt()：子列陷阱那幾條兩條路都需要，
        // 不複製一份出來各自漂移。
        prompt: async () => buildFoodLabelPrompt(),
        schema: foodLabelResponseSchema,
      });
    }

    // 「我打了什麼」。按鈕要不要變灰、提示詞走哪一岔、隱私那段怎麼寫，三處都問它。
    const estimateNote = () => String(st.note || '').trim();

    // 她在那個 textarea 打字時，那顆鈕要當場從灰變亮。不走 render 是因為 render 會
    // 重建整個 textarea，游標就跳掉了——所以只動那顆鈕自己的 disabled。
    function syncAskBtn() {
      const btn = root.querySelector('#ai-est-ask');
      if (!btn || st.asking) return;
      btn.disabled = !st.photos.length && !estimateNote();
    }

    // 餐點照片估算。照片用 st.photos——跟「產出圖片」分頁同一批，
    // 本來就是同一餐的照片，選一次兩邊都用得到。
    // 2026-12-16：沒拍照、用打的也走這一條。照片與文字至少要有一樣——兩個都空的話
    // 送出去只會拿回一筆瞎猜的數字，而那筆數字看起來跟真的估算一模一樣。
    function askEstimate() {
      if (!st.photos.length && !estimateNote()) {
        toast('選一張餐點的照片，或在上面的補充說明打你吃了什麼。', 'alert');
        return;
      }
      return runAsk({
        kind: 'estimate',
        slot: 'reply',
        // 問的時候是哪一天、哪一餐要跟著結果走：她可能在等的時候切日期，而匯入必須
        // 寫回「她問的那一天」，不是她後來切過去的那一天。
        meta: { kind: 'estimate', date: st.date, meal: st.meal },
        photos: st.photos,
        prompt: async () => buildPhotoPrompt({
          profile: ctx.profile, body: await bodyNow(),
          note: st.note, meal: st.meal, date: st.date,
          hasPhotos: st.photos.length > 0,
        }),
        schema: mealEstimateResponseSchema,
      });
    }

    // 期間分析報告。純文字、沒有照片、不寫資料庫——它回的是給人讀的散文，不是 JSON。
    async function askReport() {
      if (reportNeedsConsent(ctx.profile, withPeriod())) {
        const period = withPeriod();
        if (!(await askReportConsent(period, where()))) return undefined;
        const patch = reportConsentPatch(ctx.profile, period);
        ctx.profile = { ...ctx.profile, ...patch };
        // 沒存成功只是下次會再問一次，這次已經同意了。
        try { await ctx.store.strict.setProfile(patch); if (ctx.onProfileSaved) ctx.onProfileSaved(ctx.profile); } catch (err) { /* 下次再問 */ }
      }
      return runAsk({
        kind: 'report',
        slot: 'report',
        // 報告沒有匯入動作，但它看的是哪一段期間必須跟著結果走——不然切了日期回來，
        // 畫面上那份報告就不知道是在講哪幾天。
        meta: { date: st.date, periodDays: st.periodDays },
        // 唯讀的散文，留在這台裝置上隔天還看得到。估算的 JSON 刻意不留。
        persist: true,
        photos: [],
        prompt: async () => {
          const from = addDays(st.date, -(st.periodDays - 1));
          const [days, metrics] = await Promise.all([
            ctx.store.listDays(from, st.date),
            ctx.store.listMetrics(from, st.date),
          ]);
          return buildReportPrompt({
            profile: ctx.profile, days, metrics,
            measuredTdee: measuredTdee(days, metrics, Math.min(st.periodDays, 14), ctx.profile),
            includePeriod: withPeriod(),
          });
        },
        schema: null,
      });
    }

    function parse() {
      st.errors = null;
      st.parseError = null;
      // 上一次「直接問 AI」失敗的那塊要收掉：她已經改走貼的了，留著只會誤導。
      st.aiError = null;
      clearAiJobError();
      st.pending = null;
      st.pendingFoods = null;
      st.fixes = null;

      const parsed = parseAiReply(st.reply);
      if (!parsed.ok) {
        st.parseError = { error: parsed.error, detail: parsed.detail };
        render();
        return;
      }

      // 2026-12-10 分流：營養標示走食物庫那條路。coerceEnvelope 是為 meal_estimate
      // 寫的（它會把 type 改寫成 meal_estimate、硬塞日期與餐次），不可以套在這上面。
      if (isFoodLabelReply(parsed.payload)) {
        previewFoods(parsed.payload);
        return;
      }

      // 形狀先扶正（只回一串食物、或把食物攤在最外層都還救得回來），
      // 營養數字照樣進嚴格驗證。扶正了什麼要讓她看到，不可以默默改。
      // 日期來源：AI 估算的那一份照 meta（她問的時候那一天），人工貼進來的照畫面。
      const m = st.replyMeta;
      const base = (m && m.kind === 'estimate' && m.date)
        ? { date: m.date, meal: m.meal }
        : { date: st.date, meal: st.meal };
      const fixed = coerceEnvelope(parsed.payload, base);
      st.fixes = fixed.fixes;
      // 兩個日期不一樣就一定要講出來。不講的話她會以為寫進畫面上停的那一天。
      if (base.date !== st.date) {
        st.fixes = [
          `這份是你在 ${base.date} 問的估算，所以會寫進 ${base.date}（畫面現在停在 ${st.date}）`,
        ].concat(st.fixes);
      }

      const checked = validatePayload(fixed.payload);
      if (!checked.ok) {
        st.errors = checked.errors;
        render();
        return;
      }
      preview(checked.normalized);
    }

    async function preview(payload) {
      const items = payloadToDayItems(payload);
      const { day, totals } = await loadDay(payload.date);
      const nextDay = withItems(day, payload.meal, items);
      st.pending = {
        payload, items, day,
        before: totals,
        after: dayTotals(nextDay),
        // 哪幾筆要存進食物庫、各自用哪個基準。沒有 key＝沒勾。
        picks: {},
        // 這一餐寫過了沒。寫過之後那顆鈕要變灰，不然她按第二次就寫了兩遍。
        wroteMeal: false,
      };
      render();
    }

    // 營養標示：驗證過了才給預覽。既有食物在這裡讀一次，只為了在預覽上標「新增／更新」；
    // 真正寫入前會再讀一次新的（中間她可能在別的屏改過食物庫）。
    async function previewFoods(payload) {
      const checked = validatePayload(payload);
      if (!checked.ok) {
        st.errors = checked.errors;
        st.tab = 'label';
        render();
        return;
      }
      let existing = [];
      try {
        existing = await ctx.store.strict.listFoods();
      } catch (err) {
        toast('讀不到食物庫，預覽只能先當成全部新增：' +
          (err && err.message ? err.message : String(err)), 'alert');
      }
      st.pendingFoods = {
        payload: checked.normalized,
        existing,
        // 預設選標示上有的那一欄；兩欄都有就先給每 100 公克（換算到任何克數都準）。
        choices: Object.fromEntries(checked.normalized.items.map((it, i) => [i, it.allowedBases[0]])),
      };
      st.tab = 'label';
      render();
    }

    function foodPlan() {
      if (!st.pendingFoods) return null;
      const { payload, choices, existing } = st.pendingFoods;
      return payloadToFoods(payload, choices, existing);
    }

    async function commitFoods() {
      const pf = st.pendingFoods;
      if (!pf || st.writing) return;
      st.writing = true;
      render();
      try {
        // 重新讀一次：合併的依據必須是寫入當下的食物庫，不是預覽當時的快照。
        const fresh = await ctx.store.strict.listFoods();
        const plan = payloadToFoods(pf.payload, pf.choices, fresh);
        if (!plan.ok) {
          st.errors = plan.errors;
          return;
        }
        let updated = 0;
        for (const food of plan.foods) {
          if (food.id) updated += 1;
          await ctx.store.strict.upsertFood(food);
        }
        const added = plan.foods.length - updated;
        toast(`已寫進食物庫：新增 ${added} 筆、更新 ${updated} 筆。`, 'info');
        st.pendingFoods = null;
        st.reply = '';
        setAiResult('reply', null);
        st.errors = null;
        st.parseError = null;
        // 這幾張照片的任務結束了，當場釋放，不留在記憶體裡等下一次。
        dropLabelPhotos();
      } catch (err) {
        toast('寫入失敗：' + (err && err.message ? err.message : String(err)), 'alert');
      } finally {
        st.writing = false;
        render();
      }
    }

    // 估算的那幾筆 → 食物庫。跟「寫入這一餐」完全獨立：各自一顆鈕、各自的完成狀態。
    //
    // 撞名不覆蓋也不重複（裁決 C）：標示那條路覆蓋是對的（包裝上印的是權威數字），
    // 但這裡的數字是 AI 猜的，蓋掉她以前核對過的那一筆是只賺不賠的那種錯——
    // 不會報錯，而之後每一次吃到它都算錯。
    async function saveEstimateFoods() {
      const p = st.pending;
      if (!p || st.writing) return;
      st.writing = true;
      render();
      try {
        // 重新讀一次：撞名的依據必須是寫入當下的食物庫，不是預覽當時的快照。
        const fresh = await ctx.store.strict.listFoods();
        const plan = estimateFoodsPlan(p.payload, p.picks, fresh);
        if (plan.blocked.length) {
          toast(`${plan.blocked.join('、')} 已經在食物庫裡了，這次沒有動它。` +
            'AI 估的數字不會蓋掉你核對過的那一筆——要改就去食物庫自己改。', 'alert');
        }
        if (!plan.ok) {
          if (plan.errors.length) toast(plan.errors.join('　'), 'alert');
          return;
        }
        for (const food of plan.foods) await ctx.store.strict.upsertFood(food);
        toast(`已存進食物庫 ${plan.foods.length} 筆。`, 'info');
        // 存好的那幾筆取消勾選：留著的話那顆鈕還是亮的，再按一次會被自己撞名擋下，
        // 而那句「已經在食物庫裡了」會讓她以為剛剛沒存成功。
        const done = new Set(plan.foods.map(f => f.name));
        p.payload.items.forEach((it, i) => {
          if (done.has(String((it && it.name) || '').trim())) delete p.picks[i];
        });
      } catch (err) {
        toast('寫入食物庫失敗：' + (err && err.message ? err.message : String(err)), 'alert');
      } finally {
        st.writing = false;
        render();
      }
    }

    async function commit() {
      if (!st.pending || st.writing) return;
      st.writing = true;
      render();
      try {
        const { payload, items } = st.pending;
        const fresh = await ctx.store.strict.getDay(payload.date);
        await ctx.store.strict.setDay(payload.date, stampTargets(withItems(fresh, payload.meal, items), ctx.profile));
        toast(`已寫入 ${items.length} 筆到 ${payload.date} 的${mealLabel(payload.meal)}。`, 'info');
        // 預覽要留著：旁邊那顆「存進食物庫」是獨立的一件事，清掉 pending 等於把它收走。
        // 改成記一個旗標——那顆鈕變灰，所以也不會按第二次寫兩遍。
        st.pending.wroteMeal = true;
        st.reply = '';
        setAiResult('reply', null);
        st.errors = null;
        st.parseError = null;
      } catch (err) {
        toast('寫入失敗：' + (err && err.message ? err.message : String(err)), 'alert');
      } finally {
        st.writing = false;
        render();
      }
    }

    /* ---------- 繪製 ---------- */

    function render() {
      clear(root);
      root.appendChild(el('div', { class: 'ai-head' },
        el('div', { class: 'ai-h1' }, 'AI 橋接'),
        // 一句話交代這個分頁的照片會不會離開裝置。不是每個分頁都一樣，所以不能寫一句通用的。
        el('div', { class: 'ai-sub' }, subText()),
      ));
      root.appendChild(el('div', { class: 'ai-tabs' },
        tabBtn('estimate', '估算'),
        tabBtn('label', '營養標示'),
        tabBtn('image', '產出圖片'),
      ));
      if (st.tab === 'image') {
        root.appendChild(sectionImage());
        return;
      }
      if (st.tab === 'label') {
        root.appendChild(sectionLabelPrompt());
        root.appendChild(sectionPaste());
        root.appendChild(sectionFoods());
        return;
      }
      root.appendChild(sectionGenerate());
      root.appendChild(sectionPaste());
      root.appendChild(sectionDiff());
    }

    // 2026-12-11：估算也接上 API 了，所以「照片留在你手機裡」只剩「產出圖片」還成立。
    // 四種情況四句話——寫一句通用的就一定有一種是說謊（契約 §8）。
    function subText() {
      if (st.tab === 'label') {
        return '營養標示可以按一顆鈕直接讓 AI 讀照片（照片會送出去、不存進資料庫），也可以自己貼。';
      }
      if (st.tab === 'image') {
        return '圖是程式自己畫的。照片留在你手機裡，不會上傳、不會存進資料庫。';
      }
      if (st.mode === 'report') {
        return '期間分析報告按一顆鈕就問得到（只送數字，一張照片都不送），也可以自己貼。';
      }
      return '照片估熱量可以按一顆鈕直接讓 AI 讀照片，也可以不拍照、直接打你吃了什麼（都會送出去、不存進資料庫），也可以自己貼。';
    }

    function tabBtn(tab, label) {
      return el('button', {
        type: 'button',
        id: 'ai-tab-' + tab,
        'aria-pressed': st.tab === tab ? 'true' : 'false',
        onclick: () => { if (st.tab !== tab) { st.tab = tab; render(); } },
      }, label);
    }

    /* ---------- 產出圖片：程式自己畫，照片不離開這台裝置 ---------- */

    const MAX_PHOTOS = 6;

    function dropReportSheet() {
      if (st.reportUrl) URL.revokeObjectURL(st.reportUrl);
      st.reportUrl = '';
    }

    function dropSheet() {
      if (st.sheetUrl) URL.revokeObjectURL(st.sheetUrl);
      st.sheetUrl = '';
    }

    function addPhotos(files) {
      const room = MAX_PHOTOS - st.photos.length;
      if (room <= 0) {
        toast(`最多 ${MAX_PHOTOS} 張，先刪掉一張再加。`, 'alert');
        return;
      }
      const picked = Array.from(files).filter(f => f && f.type.startsWith('image/'));
      if (!picked.length) return;
      for (const file of picked.slice(0, room)) {
        st.photos.push({ file, url: URL.createObjectURL(file) });
      }
      if (picked.length > room) toast(`只收了前 ${room} 張，上限 ${MAX_PHOTOS} 張。`, 'info');
      dropSheet();
      render();
    }

    function removePhoto(i) {
      const hit = st.photos[i];
      if (!hit) return;
      URL.revokeObjectURL(hit.url);
      st.photos.splice(i, 1);
      dropSheet();
      render();
    }

    function loadImage(url) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('這張照片讀不開'));
        img.src = url;
      });
    }

    async function weightTextOf(date) {
      try {
        const metrics = await ctx.store.listMetrics(date, date);
        const hit = (metrics || []).filter(m => Number.isFinite(m.weightKg)).pop();
        return hit ? `${n1(hit.weightKg)} kg` : '';
      } catch (err) {
        return '';
      }
    }

    async function drawSheet() {
      if (st.drawing) return;
      st.drawing = true;
      render();
      try {
        const { day, totals } = await loadDay(st.date);
        const [imgs, weightText] = await Promise.all([
          Promise.all(st.photos.map(p => loadImage(p.url))),
          weightTextOf(st.date),
        ]);
        const data = {
          date: st.date, profile: profileOn(ctx.profile, day), day, totals,
          ceiling: kcalCeiling(profileOn(ctx.profile, day), day), photos: imgs, weightText,
        };
        await ensureReportFont(data);
        const canvas = renderDailyReport(data);
        const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
        if (!blob) throw new Error('圖片產生失敗');
        dropSheet();
        st.sheetUrl = URL.createObjectURL(blob);
        toast('圖片好了，按下面的下載存檔。', 'info');
      } catch (err) {
        toast(`圖片畫不出來：${err && err.message ? err.message : err}`, 'alert');
      } finally {
        st.drawing = false;
        render();
      }
    }

    async function drawReportSheet() {
      if (st.reportDrawing || !st.report) return;
      const rm = st.reportMeta;
      if (!rm || !rm.date || !rm.periodDays) {
        toast('這份報告沒有記下它看的是哪幾天，重新問一次就能整理成圖。', 'alert');
        return;
      }
      st.reportDrawing = true;
      render();
      try {
        const to = rm.date;
        const from = addDays(to, -(rm.periodDays - 1));
        const [days, metrics] = await Promise.all([
          ctx.store.listDays(from, to),
          ctx.store.listMetrics(from, to),
        ]);
        const data = {
          from, to, profile: ctx.profile, days, metrics,
          summary: periodSummary(ctx.profile, days, metrics),
          tdee: measuredTdee(days, metrics, Math.min(rm.periodDays, 14), ctx.profile),
          highlights: parseReportHighlights(st.report),
          todayDate: ctx.date,
          generatedAt: new Date(),
        };
        await ensurePeriodFont(data);
        const canvas = renderPeriodReport(data);
        const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
        if (!blob) throw new Error('圖片產生失敗');
        dropReportSheet();
        st.reportUrl = URL.createObjectURL(blob);
        toast(data.highlights
          ? '圖好了，按下面的下載存檔。'
          : '圖好了，但這份報告沒有附摘要，分析那一塊是空的。', 'info');
      } catch (err) {
        toast(`圖片畫不出來：${err && err.message ? err.message : err}`, 'alert');
      } finally {
        st.reportDrawing = false;
        render();
      }
    }

    function sectionImage() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec ai-sec-1' }, '一 · 日期與照片'));
      const pad = el('div', { class: 'ai-pad' });

      pad.appendChild(el('div', { class: 'ai-row' },
        el('label', {}, el('span', { class: 'ai-lab' }, '哪一天'),
          on(el('input', { class: 'ai-in', id: 'ai-img-date', type: 'date', value: st.date }),
            'change', e => {
              if (!e.target.value) return;
              st.date = e.target.value;
              dropSheet();
              render();
            })),
      ));

      const file = on(el('input', {
        id: 'ai-img-file', type: 'file', accept: 'image/*', multiple: true,
        style: { display: 'none' },
      }), 'change', e => {
        addPhotos(e.target.files || []);
        e.target.value = '';
      });
      pad.appendChild(file);
      pad.appendChild(el('button', {
        class: 'ai-pick', id: 'ai-img-pick', type: 'button',
        onclick: () => file.click(),
      }, st.photos.length ? `再加照片（${st.photos.length}/${MAX_PHOTOS}）` : `選今天的照片（最多 ${MAX_PHOTOS} 張）`));

      if (st.photos.length) {
        pad.appendChild(el('div', { class: 'ai-thumbs', id: 'ai-img-thumbs' },
          ...st.photos.map((p, i) => el('div', { class: 'ai-thumb' },
            el('img', { src: p.url, alt: `照片 ${i + 1}` }),
            el('button', {
              type: 'button', 'aria-label': `刪掉照片 ${i + 1}`,
              onclick: () => removePhoto(i),
            }, '×')))));
      }

      pad.appendChild(el('div', { class: 'ai-note' },
        '照片只在這台裝置的記憶體裡：不上傳、不寫進資料庫，產出的圖也只存在你按下載的地方。'));

      pad.appendChild(el('div', { class: 'ai-mt14' },
        el('button', {
          class: 'ai-btn-s', id: 'ai-img-go', type: 'button',
          disabled: st.drawing, onclick: drawSheet,
        }, st.drawing ? '正在畫…' : '產生今日紀錄圖')));

      if (st.sheetUrl) {
        pad.appendChild(el('img', { class: 'ai-sheet', id: 'ai-img-out', src: st.sheetUrl, alt: '今日紀錄圖' }));
        pad.appendChild(el('a', {
          class: 'ai-dl', id: 'ai-img-dl', href: st.sheetUrl,
          download: `slim-${st.date}.png`,
        }, '下載這張圖'));
        pad.appendChild(el('div', { class: 'ai-cap' },
          '手機要存到相簿：長按上面那張圖 → 儲存圖片。'));
      }

      wrap.appendChild(pad);
      return wrap;
    }

    function sectionGenerate() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec ai-sec-1' },
        st.mode === 'photo' ? '一 · 把這一餐交給 AI' : '一 · 要一份期間分析報告'));
      const pad = el('div', { class: 'ai-pad' });

      pad.appendChild(el('div', { class: 'ai-seg' },
        modeBtn('photo', '照片估熱量'),
        modeBtn('report', '期間分析報告'),
      ));

      if (st.mode === 'photo') {
        const mealSel = on(el('select', { class: 'ai-sel', id: 'ai-meal' },
          ...MEALS.map(m => el('option', { value: m.key }, m.label))),
          'change', e => { st.meal = e.target.value; });
        mealSel.value = st.meal;

        pad.appendChild(el('div', { class: 'ai-row' },
          el('label', {}, el('span', { class: 'ai-lab' }, '記在哪一餐'), mealSel),
          el('label', {}, el('span', { class: 'ai-lab' }, '日期'),
            dateInput()),
        ));

        // 同一個欄位兩種身分：有照片時是補充說明，沒照片時它就是這一餐本身。
        const sample = st.photos.length ? NOTE_SAMPLE : NOTE_SAMPLE_TEXT;
        const ta = on(el('textarea', {
          class: 'ai-ta', id: 'ai-note', rows: '3', placeholder: sample,
        }), 'input', e => {
          st.note = e.target.value;
          // 不整個 render：那會把游標從她正在打的字裡踢出去。只同步那顆鈕。
          syncAskBtn();
        });
        ta.value = st.note;
        pad.appendChild(el('div', { class: 'ai-mt12' },
          el('div', { class: 'ai-lab-row' },
            el('span', { class: 'ai-lab' }, st.photos.length
              ? '我的補充說明（會原樣寫進指令）'
              : '我吃了什麼（沒拍照就打在這裡，會原樣寫進指令）'),
            el('button', {
              class: 'ai-mini', id: 'ai-note-sample', type: 'button',
              title: sample,
              onclick: () => { st.note = sample; render(); },
            }, '填入範例句')),
          ta,
        ));
      } else {
        const sel = on(el('select', { class: 'ai-sel', id: 'ai-period' },
          ...PERIODS.map(d => el('option', { value: String(d) }, `最近 ${d} 天`))),
          'change', e => { st.periodDays = Number(e.target.value); });
        sel.value = String(st.periodDays);
        pad.appendChild(el('div', { class: 'ai-row' },
          el('label', {}, el('span', { class: 'ai-lab' }, '分析區間'), sel),
          el('label', {}, el('span', { class: 'ai-lab' }, '截止日期'),
            dateInput()),
        ));
        if (ctx.profile.trackPeriod) {
          const box = on(el('input', { type: 'checkbox', id: 'ai-with-period' }), 'change', (e) => { st.withPeriod = e.target.checked; });
          box.checked = st.withPeriod;
          pad.appendChild(el('label', { class: 'check-row', style: { minHeight: '44px' } }, box, el('span', {}, '把標記為生理期的日子也交給 AI，讓它判斷體重波動。不想給就取消勾選。')));
        }
        pad.appendChild(el('div', { class: 'ai-note' },
          '報告模式的回覆是給你讀的文字，不會寫進資料庫。只有「照片估熱量」的 JSON 回覆會進下面的差異預覽。'));
      }

      // 兩條路放在同一段裡：上面「按一顆鈕」，下面「自己貼」。
      // 下面那條是 API 打不通時的退路，所以**永遠展開、不收起來、不藏在任何開關後面**。
      pad.appendChild(el('div', { class: 'ai-way ai-way-2' }, '直接問（快）'));
      if (st.mode === 'photo') appendEstimateAsk(pad);
      else appendReportAsk(pad);

      pad.appendChild(el('div', { class: 'ai-way ai-way-2' }, '或者自己貼（API 不通時走這條）'));

      pad.appendChild(el('div', { class: 'ai-mt14' },
        el('button', { class: 'ai-btn-s', id: 'ai-gen', type: 'button', onclick: generate },
          '產生指令並複製')));

      appendPrompt(pad, st.mode === 'photo'
        ? '已複製。貼到任何 AI 對話、把照片拖進去，再把它回的 JSON 貼回下面「二 · 貼上 AI 回覆」。'
        : '已複製。貼到任何 AI 對話即可，這份報告用讀的，不會寫進資料庫。');

      wrap.appendChild(pad);
      return wrap;
    }

    // 餐點照片那條：選照片 → 一顆鈕 → 回來的 JSON 進同一條驗證與差異預覽。
    function appendEstimateAsk(pad) {
      const file = on(el('input', {
        id: 'ai-est-file', type: 'file', accept: 'image/*', multiple: true,
        style: { display: 'none' },
      }), 'change', e => {
        addPhotos(e.target.files || []);
        e.target.value = '';
      });
      pad.appendChild(file);
      pad.appendChild(el('button', {
        class: 'ai-pick', id: 'ai-est-pick', type: 'button',
        onclick: () => file.click(),
      }, st.photos.length
        ? `再加一張（${st.photos.length}/${MAX_PHOTOS}）`
        : '選這一餐的照片'));

      if (st.photos.length) {
        pad.appendChild(el('div', { class: 'ai-thumbs', id: 'ai-est-thumbs' },
          ...st.photos.map((p, i) => el('div', { class: 'ai-thumb' },
            el('img', { src: p.url, alt: `餐點照片 ${i + 1}` }),
            el('button', {
              type: 'button', 'aria-label': `刪掉照片 ${i + 1}`,
              onclick: () => removePhoto(i),
            }, '×')))));
      }

      // 按鈕的字跟著輸入走：有照片就是估照片，只打了字就是估那段字。
      const askLabel = st.photos.length ? '用 AI 估這張照片' : '用 AI 估我打的這一餐';
      pad.appendChild(el('div', { class: 'ai-mt10' },
        disableIf(el('button', {
          class: 'ai-btn-s', id: 'ai-est-ask', type: 'button', onclick: askEstimate,
        }, st.asking ? (st.aiNote || '正在問 AI…') : askLabel),
          st.asking || (!st.photos.length && !estimateNote()))));

      // 她唯一會看到「照片離開這台裝置」的地方，所以講清楚，不含混。
      // 沒有照片的時候送出去的是我打的那段字，不是照片——兩句話分開寫，
      // 寫一句通用的就一定有一種情況是說謊（契約 §8）。
      pad.appendChild(el('div', { class: 'ai-note', id: 'ai-est-privacy' },
        st.photos.length
          ? `請不要拍到人臉或文件。按下去這幾張照片會${where().to}讀取：只進這一次請求，` +
            '不存進資料庫、不留在這台裝置以外的地方。但它確實會離開這台裝置，' +
            `${where().whose}不想送就用下面那條路。`
          : `按下去會把你上面打的那段字${where().to}：只進這一次請求，` +
            '不存進資料庫。一張照片都不會送（你現在也沒選）。' +
            `${where().whose}不想送就用下面那條路。`));
      pad.appendChild(el('div', { class: 'ai-note' },
        '這幾張跟「產出圖片」分頁是同一批照片，選一次兩邊都用得到。'));

      appendAiError(pad, 'ai-est-aierror');
    }

    // 期間報告那條：沒有照片、沒有 responseSchema，回來的是給人讀的散文。
    function appendReportAsk(pad) {
      pad.appendChild(el('div', { class: 'ai-mt10' },
        // 實測這份報告要一到三分鐘（2026-12-11，才兩天資料就跑了 174 秒）。
        // 只寫「正在問 AI…」她會以為當掉了，所以這一顆要自己把時間講出來。
        disableIf(el('button', {
          class: 'ai-btn-s', id: 'ai-report-go', type: 'button', onclick: askReport,
        }, st.asking ? (st.aiNote || '正在寫報告…可能要一到三分鐘') : '直接問 AI 要這份報告'),
        st.asking)));

      pad.appendChild(el('div', { class: 'ai-note', id: 'ai-est-privacy' },
        `按下去會把上面那份指令裡的數字${where().to}，一張照片都不會送。第一次會先列出內容，問過你才送。` +
        '回來的報告不寫進你的飲食紀錄，只留在這台裝置上；切日期、切分頁都不會弄掉它，' +
        '但重新載入或關掉 app，還在跑的那一次就救不回來了。'));

      appendAiError(pad, 'ai-est-aierror');

      if (!st.report) return;
      // 報告活得比這支畫面久，所以一定要標出它看的是哪幾天——否則切過日期之後，
      // 畫面上停在 12/10 而手上這份其實是 12/11 問的，她無從分辨。
      const rm = st.reportMeta;
      const span = (rm && rm.date && rm.periodDays)
        ? `${addDays(rm.date, -(rm.periodDays - 1))} ～ ${rm.date}`
        : null;
      pad.appendChild(el('div', { class: 'ai-cap' },
        `AI 的報告 · ${st.report.length} 字` + (span ? ` · 看的是 ${span}` : '') +
        ' · 留在這台裝置上，沒有上傳'));
      // 原樣顯示：這個專案沒有建置流程、不加依賴，所以不轉譯 markdown，
      // 換行與縮排靠 white-space:pre-wrap 保住。
      pad.appendChild(el('div', { class: 'ai-report', id: 'ai-report' }, st.report));
      pad.appendChild(el('div', { class: 'ai-acts' },
        el('button', {
          class: 'ai-btn', id: 'ai-report-copy', type: 'button',
          onclick: () => copy(st.report, {
            done: '報告全文已複製到剪貼簿。', sel: '#ai-report',
          }),
        }, '複製報告全文'),
        el('button', {
          class: 'ai-btn', id: 'ai-report-clear', type: 'button',
          onclick: () => {
            dropReportSheet();
            setAiResult('report', null, { persist: true });
          },
        }, '清掉'),
      ));

      // 整理成圖：圖上的每一個數字都是這支程式自己算的（periodSummary），
      // 只有最後那塊「重點分析」來自報告裡的摘要段。所以沒有摘要時圖還是畫得出來。
      pad.appendChild(el('div', { class: 'ai-mt14' },
        el('button', {
          class: 'ai-btn-s', id: 'ai-report-img', type: 'button',
          disabled: st.reportDrawing, onclick: drawReportSheet,
        }, st.reportDrawing ? '正在畫…' : '整理成圖片')));

      if (st.reportUrl) {
        pad.appendChild(el('img', {
          class: 'ai-sheet', id: 'ai-report-out', src: st.reportUrl, alt: '期間分析報告圖',
        }));
        pad.appendChild(el('a', {
          class: 'ai-dl', id: 'ai-report-dl', href: st.reportUrl,
          download: `slim-period-${addDays(rm.date, -(rm.periodDays - 1))}_${rm.date}.png`,
        }, '下載這張圖'));
        pad.appendChild(el('div', { class: 'ai-cap' },
          '手機要存到相簿：長按上面那張圖 → 儲存圖片。' +
          '圖上的數字是這台裝置自己算的，只有「重點分析」那一塊來自 AI。'));
      }
    }

    // 打不通的時候要看得到錯在哪，而且被指回「改用貼的」那條路。
    function appendAiError(pad, id) {
      if (!st.aiError) return;
      pad.appendChild(el('div', { class: 'ai-bad', id },
        el('div', { class: 'ai-bad-h' }, '直接問 AI 這條路沒通'),
        el('ul', {}, el('li', {}, st.aiError.text))));
    }

    // 指令全文＋兩顆複製鈕。三個分頁共用同一塊，#ai-prompt 也只會有一份
    // （一次只畫一個分頁），所以 selectText 的降級路徑照樣選得到全文。
    function appendPrompt(pad, nextText) {
      if (!st.prompt) return;
      pad.appendChild(el('div', { class: 'ai-next', id: 'ai-next' }, nextText));
      pad.appendChild(el('div', { class: 'ai-cap' },
        `指令全文 · ${st.prompt.length} 字 · 這就是你會送出去的內容`));
      pad.appendChild(el('pre', { class: 'ai-pre', id: 'ai-prompt' }, st.prompt));
      pad.appendChild(el('div', { class: 'ai-acts' },
        el('button', { class: 'ai-btn', id: 'ai-copy', type: 'button', onclick: () => copy(st.prompt) }, '再複製一次'),
        el('button', { class: 'ai-btn', id: 'ai-select', type: 'button', onclick: () => selectText('#ai-prompt') }, '選取全文'),
      ));
    }

    /* ---------- 營養標示匯入 ---------- */

    // 兩條路放在同一段裡：上面是「按一顆鈕」，下面是「自己貼」。
    // 下面那條是 API 打不通時的退路，所以**永遠展開、不收起來、不藏在任何開關後面**。
    function sectionLabelPrompt() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec ai-sec-1' }, '一 · 把營養標示交給 AI'));
      const pad = el('div', { class: 'ai-pad' });

      pad.appendChild(el('div', { class: 'ai-way' }, '直接問（快）'));

      const file = on(el('input', {
        id: 'ai-label-file', type: 'file', accept: 'image/*', multiple: true,
        style: { display: 'none' },
      }), 'change', e => {
        addLabelPhotos(e.target.files || []);
        e.target.value = '';
      });
      pad.appendChild(file);
      pad.appendChild(el('button', {
        class: 'ai-pick', id: 'ai-label-pick', type: 'button',
        onclick: () => file.click(),
      }, st.labelPhotos.length
        ? `再加一張（${st.labelPhotos.length}/${MAX_LABEL_PHOTOS}）`
        : '選營養標示的照片'));

      if (st.labelPhotos.length) {
        pad.appendChild(el('div', { class: 'ai-thumbs', id: 'ai-label-thumbs' },
          ...st.labelPhotos.map((p, i) => el('div', { class: 'ai-thumb' },
            el('img', { src: p.url, alt: `營養標示照片 ${i + 1}` }),
            el('button', {
              type: 'button', 'aria-label': `刪掉照片 ${i + 1}`,
              onclick: () => removeLabelPhoto(i),
            }, '×')))));
      }

      pad.appendChild(el('div', { class: 'ai-mt10' },
        disableIf(el('button', {
          class: 'ai-btn-s', id: 'ai-label-ask', type: 'button', onclick: askAi,
        }, st.asking ? (st.aiNote || '正在問 AI…') : '用 AI 讀這張照片'),
        st.asking || !st.labelPhotos.length)));

      // 這一段是她唯一會看到「照片離開這台裝置」的地方，所以講清楚，不含混。
      pad.appendChild(el('div', { class: 'ai-note', id: 'ai-label-privacy' },
        `按下去這幾張照片會${where().to}讀取：只進這一次請求，` +
        '不存進資料庫、不留在這台裝置以外的地方。但它確實會離開這台裝置，' +
        `${where().whose}不想送就用下面那條路。`));

      appendAiError(pad, 'ai-label-aierror');

      pad.appendChild(el('div', { class: 'ai-way ai-way-2' }, '或者自己貼（API 不通時走這條）'));

      pad.appendChild(el('div', { class: 'ai-note' },
        '把商品背面的營養成分表拍照或打字，連同這段提示詞一起丟給任何 AI，' +
        '再把它回的 JSON 貼到下面。提示詞已經交代了「飽和脂肪不要加進脂肪」「糖不要加進碳水」' +
        '這幾條最常被算高的陷阱。'));

      pad.appendChild(el('div', { class: 'ai-mt14' },
        el('button', {
          class: 'ai-btn-s', id: 'ai-label-gen', type: 'button', onclick: generate,
        }, '複製營養標示提示詞')));

      appendPrompt(pad, '已複製。貼到任何 AI 對話、把營養標示的照片拖進去，' +
        '再把它回的 JSON 貼回下面「二 · 貼上 AI 回覆」。');

      wrap.appendChild(pad);
      return wrap;
    }

    function sectionFoods() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec' }, '三 · 寫入前預覽'));
      const pad = el('div', { class: 'ai-pad' });

      if (!st.pendingFoods) {
        pad.appendChild(el('div', { class: 'ai-empty', id: 'ai-food-empty' },
          '還沒有待寫入的食物。AI 回覆要先過驗證這一關，格式有問題一筆都不會進食物庫。'));
        wrap.appendChild(pad);
        return wrap;
      }

      const { payload, choices } = st.pendingFoods;
      const plan = foodPlan();
      // 「新增還是更新」只有一個判準：payloadToFoods 有沒有帶出既有 id。
      // 預覽不自己再比對一次同名——兩套比法遲早會不一致。
      const planned = plan.ok ? plan.foods : [];

      pad.appendChild(el('div', { class: 'ai-cap' },
        `${payload.items.length} 筆 · 每一筆自己選要用哪一欄的數字`));

      const rows = payload.items.map((it, i) => {
        const basis = choices[i];
        const col = basis === 'perServing' ? it.per_serving : it.per_100g;
        const hit = planned[i] && planned[i].id ? planned[i] : null;
        return el('tr', {},
          // 「新增或更新」放在第一欄名稱上方，不放最後一欄。390px 下表格要橫捲，
          // 而最後一欄不捲看不到——那正是她按下寫入之前最需要知道的一件事。
          el('td', {}, el('div', { class: 'ai-mb3' }, el('span', {
            class: 'ai-tag' + (hit ? '' : ' ai-tag-new'),
            dataset: { action: !plan.ok ? 'blocked' : (hit ? 'update' : 'new') },
          }, !plan.ok ? '—' : (hit ? '更新' : '新增'))),
          it.name,
            it.servings_per_pack != null
              ? el('div', { class: 'ai-note ai-mt3' },
                `本包裝含 ${n1(it.servings_per_pack)} 份` +
                (it.serving_grams != null ? ` · 一份 ${n1(it.serving_grams)} g` : ''))
              : (it.serving_grams != null
                ? el('div', { class: 'ai-note ai-mt3' }, `一份 ${n1(it.serving_grams)} g`)
                : el('div', { class: 'ai-note ai-mt3' }, '標示沒印一份幾克'))),
          el('td', {}, it.brand || '—'),
          el('td', {}, el('div', { class: 'ai-basis', dataset: { row: String(i) } },
            basisBtn(i, 'per100g', '每 100 g', it.allowedBases),
            basisBtn(i, 'perServing', '每' + (it.serving_label || '份'), it.allowedBases),
          )),
          el('td', { class: 'r ai-mono' }, col ? String(n0(col.kcal)) : '—'),
          el('td', { class: 'r ai-mono' }, col ? n1(col.protein).toFixed(1) : '—'),
          el('td', { class: 'r ai-mono' }, col ? n1(col.fat).toFixed(1) : '—'),
          el('td', { class: 'r ai-mono' }, col ? n1(col.carb).toFixed(1) : '—'),
          el('td', { class: 'r ai-mono' }, col && col.sodium != null ? String(n0(col.sodium)) : '未印'),
          el('td', { class: 'r ai-mono' }, col && col.fiber != null ? n1(col.fiber).toFixed(1) : '未印'),
          el('td', { class: 'r ai-mono' }, col && col.sugar != null ? n1(col.sugar).toFixed(1) : '未印'),
        );
      });

      pad.appendChild(el('div', { class: 'ai-scroll' },
        el('table', { class: 'ai-tbl', id: 'ai-food-table' },
          el('thead', {}, el('tr', {},
            el('th', {}, '名稱'),
            el('th', {}, '品牌'),
            el('th', {}, '用哪一欄'),
            el('th', { class: 'r' }, 'kcal'),
            el('th', { class: 'r' }, '蛋白 g'),
            el('th', { class: 'r' }, '脂肪 g'),
            el('th', { class: 'r' }, '碳水 g'),
            el('th', { class: 'r' }, '鈉 mg'),
            el('th', { class: 'r' }, '纖維 g'),
            el('th', { class: 'r' }, '糖 g'),
          )),
          el('tbody', {}, ...rows),
        )));

      pad.appendChild(el('div', { class: 'ai-note' },
        '「更新」是指食物庫裡已經有同名同品牌的一筆，會蓋掉它的營養值，' +
        '但吃過幾次與最後一次吃到的日期會留著。'));

      if (payload.notes) {
        pad.appendChild(el('div', { class: 'ai-note' }, 'AI 的備註：' + payload.notes));
      }

      if (!plan.ok) {
        pad.appendChild(el('div', { class: 'ai-bad', id: 'ai-food-blocked' },
          el('div', { class: 'ai-bad-h' }, `還不能寫入，${plan.errors.length} 條問題`),
          el('ul', {}, ...plan.errors.map(m => el('li', {}, m)))));
      }

      pad.appendChild(el('div', { class: 'ai-acts' },
        disableIf(el('button', {
          class: 'ai-btn-s', id: 'ai-food-commit', type: 'button', onclick: commitFoods,
        }, st.writing ? '寫入中…' : `寫入食物庫 ${payload.items.length} 筆`),
        st.writing || !plan.ok),
        disableIf(el('button', {
          class: 'ai-btn', id: 'ai-food-cancel', type: 'button',
          onclick: () => { st.pendingFoods = null; render(); },
        }, '取消'), st.writing),
      ));

      wrap.appendChild(pad);
      return wrap;
    }

    // 這一筆要不要存進食物庫，以及要存成哪一種基準。
    //
    // 預設每 100 公克：這條路的 grams 是「真正吃進去的重量」，所以每 100 公克
    // 換算到任何克數都準；而「每份」存的是「我這次吃的這麼多算一份」，
    // 下次吃同樣一份才省事。兩個都有道理，所以讓她自己選，預設給通用的那個。
    function saveFoodRow(i, it) {
      const picks = st.pending.picks;
      const on_ = picks[i] === 'per100g' || picks[i] === 'perServing';
      const box = el('input', { type: 'checkbox', id: `ai-est-save-${i}` });
      box.checked = on_;
      box.addEventListener('change', () => {
        if (box.checked) picks[i] = 'per100g'; else delete picks[i];
        render();
      });
      const row = el('div', { class: 'ai-note ai-mt3' },
        el('label', { class: 'ai-chk' }, box, el('span', {}, '存進食物庫')));
      if (!on_) return row;
      row.appendChild(el('div', { class: 'ai-basis ai-mt3' },
        estBasisBtn(i, 'per100g', '每 100 公克'),
        estBasisBtn(i, 'perServing', `每份（這次的 ${n0(it.grams)} g 算一份）`),
      ));
      return row;
    }

    function estBasisBtn(i, basis, label) {
      return el('button', {
        type: 'button',
        id: `ai-est-basis-${i}-${basis}`,
        'aria-pressed': st.pending.picks[i] === basis ? 'true' : 'false',
        onclick: () => { st.pending.picks[i] = basis; render(); },
      }, label);
    }

    function basisBtn(i, basis, label, allowed) {
      const can = allowed.includes(basis);
      return disableIf(el('button', {
        type: 'button',
        id: `ai-basis-${i}-${basis}`,
        'aria-pressed': st.pendingFoods.choices[i] === basis ? 'true' : 'false',
        // 標示上沒有那一欄就按不下去。不會拿另一欄換算回來（規格 §2.4）。
        title: can ? label : '標示上沒有這一欄',
        onclick: () => {
          st.pendingFoods.choices[i] = basis;
          render();
        },
      }, label), !can);
    }

    function dateInput() {
      return on(el('input', { class: 'ai-in', id: 'ai-date', type: 'date', value: st.date }),
        'change', e => { if (e.target.value) st.date = e.target.value; });
    }

    function modeBtn(mode, label) {
      return el('button', {
        type: 'button',
        'aria-pressed': st.mode === mode ? 'true' : 'false',
        id: 'ai-mode-' + mode,
        onclick: () => { if (st.mode !== mode) { st.mode = mode; st.prompt = ''; render(); } },
      }, label);
    }

    function sectionPaste() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec' }, '二 · 貼上 AI 回覆'));
      const pad = el('div', { class: 'ai-pad' });

      const ta = on(el('textarea', {
        class: 'ai-ta', id: 'ai-reply', rows: '6',
        placeholder: '把 AI 回的整段 JSON 貼進來。被三個反引號包住、前後有說明文字都沒關係。',
      }), 'input', e => { st.reply = e.target.value; });
      ta.value = st.reply;
      pad.appendChild(ta);

      pad.appendChild(el('div', { class: 'ai-mt10' },
        el('button', { class: 'ai-btn', id: 'ai-parse', type: 'button', onclick: parse }, '解析')));

      if (st.parseError) {
        pad.appendChild(el('div', { class: 'ai-bad', id: 'ai-errors' },
          el('div', { class: 'ai-bad-h' }, '讀不出 JSON：' + st.parseError.error),
          el('ul', {}, el('li', {}, st.parseError.detail)),
        ));
      } else if (st.errors) {
        pad.appendChild(el('div', { class: 'ai-bad', id: 'ai-errors' },
          el('div', { class: 'ai-bad-h' }, `驗證沒過，${st.errors.length} 條錯誤，一筆都不會寫入`),
          el('ul', {}, ...st.errors.map(m => el('li', {}, m))),
          el('div', { class: 'ai-note' }, '把這幾條貼回去叫 AI 重出一次，比自己手改快。'),
        ));
      } else if (st.pendingFoods) {
        pad.appendChild(el('div', { class: 'ai-ok', id: 'ai-parse-ok' },
          `驗證通過：${st.pendingFoods.payload.items.length} 筆食物，往下看預覽。還沒寫入。`));
      } else if (st.pending && st.fixes && st.fixes.length) {
        pad.appendChild(el('div', { class: 'ai-ok', id: 'ai-parse-ok', dataset: { testid: 'ai-fixes' } },
          `驗證通過：${st.pending.items.length} 筆項目，` +
          `要記到 ${st.pending.payload.date} 的${mealLabel(st.pending.payload.meal)}。還沒寫入。`,
          el('ul', { style: { margin: '8px 0 0 18px' } },
            ...st.fixes.map(f => el('li', {}, f)))));
      } else if (st.pending) {
        pad.appendChild(el('div', { class: 'ai-ok', id: 'ai-parse-ok' },
          `驗證通過：${st.pending.items.length} 筆項目，` +
          `要記到 ${st.pending.payload.date} 的${mealLabel(st.pending.payload.meal)}。還沒寫入。`));
      }

      wrap.appendChild(pad);
      return wrap;
    }

    function sectionDiff() {
      const wrap = el('div', {});
      wrap.appendChild(el('div', { class: 'ai-sec' }, '三 · 寫入前差異預覽'));
      const pad = el('div', { class: 'ai-pad' });

      if (!st.pending) {
        pad.appendChild(el('div', { class: 'ai-empty', id: 'ai-diff-empty' },
          '還沒有待寫入的差異。AI 回覆要先過驗證這一關，格式有問題一筆都不會進資料庫。'));
        wrap.appendChild(pad);
        return wrap;
      }

      const { payload, items, before, after } = st.pending;

      pad.appendChild(el('div', { class: 'ai-cap' },
        `${payload.date} · ${mealLabel(payload.meal)} · 新增 ${items.length} 筆`));

      const body = el('tbody', {}, ...payload.items.map((it, i) => el('tr', {},
        el('td', {},
          it.name,
          el('div', { class: 'ai-note ai-mt3' },
            `${n0(it.grams)} g · 熱量區間 ${n0(it.kcal_low)}–${n0(it.kcal_high)} kcal · ` +
            `把握 ${CONF_LABEL[it.confidence] || '未標'}`),
          el('div', { class: 'ai-note ai-mt3' },
            `脂肪 ${n1(it.fat).toFixed(1)} g · 碳水 ${n1(it.carb).toFixed(1)} g · ` +
            `鈉 ${it.sodium == null ? '未估' : n0(it.sodium) + ' mg'} · ` +
            `纖維 ${it.fiber == null ? '未估' : n1(it.fiber) + ' g'} · 糖 ${it.sugar == null ? '未估' : n1(it.sugar) + ' g'}`),
          saveFoodRow(i, it)),
        el('td', { class: 'r ai-mono' }, String(n0(it.kcal))),
        el('td', { class: 'r ai-mono' }, n1(it.protein).toFixed(1)),
      )));

      pad.appendChild(el('table', { class: 'ai-tbl', id: 'ai-diff-table' },
        el('thead', {}, el('tr', {},
          el('th', {}, '要新增的項目'),
          el('th', { class: 'r' }, 'kcal'),
          el('th', { class: 'r' }, '蛋白 g'),
        )),
        body,
      ));

      pad.appendChild(el('div', { class: 'ai-sum' },
        sumCell('熱量加總', 'ai-sum-kcal', n0(before.kcal), n0(after.kcal), 'kcal'),
        sumCell('蛋白加總', 'ai-sum-protein', n1(before.protein).toFixed(1), n1(after.protein).toFixed(1), 'g'),
      ));

      if (payload.notes) {
        pad.appendChild(el('div', { class: 'ai-note' }, 'AI 的備註：' + payload.notes));
      }

      // 勾了幾筆要存進食物庫。沒勾就不給按——按了也只會跳「一筆都沒勾」。
      const picked = Object.keys(st.pending.picks).length;
      pad.appendChild(el('div', { class: 'ai-acts' },
        disableIf(el('button', {
          class: 'ai-btn-s', id: 'ai-commit', type: 'button', onclick: commit,
        }, st.pending.wroteMeal ? `已寫入這一餐（${items.length} 筆）`
          : st.writing ? '寫入中…' : `確認寫入 ${items.length} 筆`),
        st.writing || st.pending.wroteMeal),
        disableIf(el('button', {
          class: 'ai-btn-s', id: 'ai-est-save-foods', type: 'button', onclick: saveEstimateFoods,
        }, picked ? `存進食物庫（${picked} 筆）` : '存進食物庫'),
        st.writing || !picked),
        disableIf(el('button', {
          class: 'ai-btn', id: 'ai-cancel', type: 'button',
          onclick: () => { st.pending = null; render(); },
        }, st.pending.wroteMeal ? '收起' : '取消'), st.writing),
      ));

      wrap.appendChild(pad);
      return wrap;
    }

    function sumCell(label, id, beforeV, afterV, unit) {
      return el('div', {},
        el('div', { class: 'ai-sum-k' }, label),
        el('div', { class: 'ai-sum-v', id },
          el('span', { 'data-before': String(beforeV) }, String(beforeV)),
          el('span', { class: 'ai-arrow' }, ' → '),
          el('span', { class: 'ai-delta', 'data-after': String(afterV) }, String(afterV)),
          el('span', { class: 'ai-arrow' }, ' ' + unit),
        ));
    }

    // 這次 mount 之前就有的結果要接回來（她切了日期又切回來，或關掉 app 再開）。
    if (syncFromJob()) parse();
    // 之後的變化（正在問、問完了、失敗了）也要跟著動——任務不住在這支畫面裡。
    const stopJobWatch = onAiJobChange(() => {
      if (syncFromJob()) parse();   // 有新的 JSON 回來就走原本那條驗證＋預覽
      else render();
    });

    render();
    // 離開畫面就把照片與圖的 blob URL 全部釋放——不留任何照片在記憶體裡。
    return () => {
      stopJobWatch();
      for (const p of st.photos) URL.revokeObjectURL(p.url);
      st.photos = [];
      dropLabelPhotos();
      dropSheet();
      dropReportSheet();
      clear(root);
    };
  },
};

function withItems(day, meal, items) {
  const meals = {};
  for (const m of MEALS) meals[m.key] = (day.meals && day.meals[m.key]) || [];
  meals[meal] = meals[meal].concat(items);
  return Object.assign({}, day, { meals });
}

function on(node, ev, fn) {
  node.addEventListener(ev, fn);
  return node;
}

function disableIf(node, flag) {
  if (flag) node.disabled = true;
  return node;
}

function mealLabel(key) {
  const hit = MEALS.find(m => m.key === key);
  return hit ? hit.label : key;
}
