// Slim · 用自己的 AI 金鑰問 AI。
//
// 共用額度是站長專案的免費額度，大家一起用，容易排不到。在設定選一家、貼上自己的金鑰，
// 就先用自己的額度直接問那一家；自己的不行（額度用完、金鑰不能用）就改用共用額度，並告訴他。
//
// 金鑰只存在這台裝置（localStorage，鍵名帶帳號），不進資料庫、不進備份：
// 站長碰不到別人的金鑰，換裝置要自己再貼一次。
//
// 五家都是瀏覽器直接連（2026-12-24 查過各家的 CORS）。三種送法：
//   gemini     Google 自己的格式，可以要求照 schema 回 JSON
//   openai     /chat/completions（OpenRouter、OpenAI、Groq 共用）
//   anthropic  /v1/messages
// 後兩種不帶 JSON 格式參數——各家寫法不一樣，帶錯就是 400。提示詞本來就要求回 JSON，
// 回來的東西走跟手動貼上同一條驗證，所以不需要。

import { prefixFor } from './scope.js';
import { AI_MODELS } from './ai-prompts.js';

const TIMEOUT_MS = 180000;   // 跟 Firebase 那條路一樣等三分鐘
export const AUTO = 'auto';

// models：下拉選單先給的幾顆（[代號, 說明]）。pick＝沒有預設值，一定要使用者自己選。
// 模型代號 2026-12-24 逐字核對過各家官方頁；廠商換代時使用者可以按「列出全部」自己換。
export const PROVIDERS = {
  gemini: {
    label: 'Google Gemini', kind: 'gemini', free: '有免費額度',
    base: 'https://generativelanguage.googleapis.com/v1beta',
    keyUrl: 'https://aistudio.google.com/apikey', keyHow: '用 Google 帳號登入，按「Create API key」。',
    models: [[AUTO, '自動（四顆依序試）'], ...AI_MODELS.map((m) => [m, m])], initial: AUTO,
  },
  openrouter: {
    label: 'OpenRouter', kind: 'openai', free: '有免費模型，每天約 50 次',
    base: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys', keyHow: '註冊後按「Create Key」。一把金鑰可以用 GPT、Claude、Gemini 等很多家的模型。',
    models: [['openrouter/free', '免費模型（隨機挑一顆）'], ['openrouter/auto', '自動挑（要儲值，照實際用的模型計費）']], initial: 'openrouter/free',
  },
  openai: {
    label: 'OpenAI（GPT）', kind: 'openai', free: '要先儲值，沒有免費額度',
    base: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys', keyHow: '這是開發者帳號，跟 ChatGPT Plus 的月費是分開的，要另外儲值。',
    models: [['gpt-6.3-astra', '最準'], ['gpt-6.2-sol', '均衡'], ['gpt-6.1-terra', '快'], ['gpt-6-luna', '最便宜']], initial: 'gpt-6.3-astra',
  },
  anthropic: {
    label: 'Anthropic（Claude）', kind: 'anthropic', free: '要先儲值，沒有免費額度',
    base: 'https://api.anthropic.com/v1',
    keyUrl: 'https://platform.claude.com/', keyHow: '登入 Claude Console，在 API Keys 建立金鑰。跟 claude.ai 的訂閱是分開的。',
    // 每次費用是用官方單價粗估的（一張照片加回覆）。
    models: [['claude-opus-5-6', '最準，估一餐約 1–2 元'], ['claude-sonnet-5-6', '均衡，約 0.5–1 元'], ['claude-haiku-5-5', '最便宜，不到 0.1 元，看照片較不準']],
    initial: null, pick: true, noList: true,
  },
  groq: {
    label: 'Groq', kind: 'openai', free: '有免費方案',
    base: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys', keyHow: '註冊後按「Create API Key」。',
    models: [['qwen/qwen3.8-27b', '目前唯一正式開放的看圖模型']], initial: 'qwen/qwen3.8-27b',
  },
};
export const providerOf = (id) => PROVIDERS[id] || null;

// 畫面上要講「按下去會送到哪裡」。有填自己的金鑰就講那一家，不可以還寫 Google。
//   to    接在「會」後面：送到誰那裡
//   whose 那邊怎麼處理內容
// 自己的金鑰不能用時會改用共用額度，那一次是送到 Google——這句一定要講，不然就是說謊。
const SHARED_TERMS = '免費方案的內容 Google 可能用於改善產品並經人工審閱。';
export function destinationOf(config) {
  const p = config && providerOf(config.provider);
  if (!p) return { own: false, name: 'Google', to: '送到 Google 的 Gemini', whose: `而${SHARED_TERMS}` };
  const relay = config.provider === 'openrouter' ? '（OpenRouter 會再轉給實際回答的那家模型）' : '';
  return {
    own: true,
    name: p.label,
    to: `用你自己的金鑰，直接送到 ${p.label}${relay}`,
    whose: `${p.label} 怎麼處理內容，依你在那邊的帳號條款。你的金鑰不能用的時候，那一次會改送到共用的 Google Gemini（${SHARED_TERMS.replace('。', '')}）。`,
  };
}

// 貼上的東西整理一下。金鑰沒有空白；太短的一定是貼錯。
export function cleanKey(text) {
  const t = String(text || '').trim();
  if (!t) return { key: null };
  if (/\s/.test(t)) return { error: '金鑰中間不會有空白或換行，請重新複製一次。' };
  if (t.length < 20) return { error: '這串太短，不像 API 金鑰，請重新複製一次。' };
  return { key: t };
}

// 常見的貼錯：把別家的金鑰貼到這一家。只認開頭很明確的那幾種，認不出來就不講話。
const PREFIX = [['sk-ant-', 'anthropic'], ['sk-or-', 'openrouter'], ['gsk_', 'groq'], ['AIza', 'gemini']];
export function wrongProvider(provider, key) {
  const hit = PREFIX.find(([p]) => String(key).startsWith(p));
  const guess = hit ? hit[1] : null;
  return guess && guess !== provider ? `這把看起來是 ${PROVIDERS[guess].label} 的金鑰，不是 ${PROVIDERS[provider].label} 的。請確認上面選對了哪一家。` : '';
}

// 要存的設定檢查一遍。have 是現在存著的（只換模型時可以不重貼金鑰）。回 { error } 或 { config }。
export function cleanConfig(draft, have) {
  const p = providerOf(draft.provider);
  if (!p) return { error: '請先選是哪一家的金鑰。' };
  const typed = cleanKey(draft.key);
  if (typed.error) return typed;
  const key = typed.key || (have && have.provider === draft.provider ? have.key : null);
  if (!key) return { error: '請貼上金鑰。' };
  const wrong = wrongProvider(draft.provider, key);
  if (wrong) return { error: wrong };
  const model = String(draft.model || '').trim() || p.initial;
  if (!model) return { error: '請選一顆模型。' };
  return { config: { provider: draft.provider, key, model } };
}

// 畫面上只露最後 4 碼。
export const maskKey = (key) => (key ? `••••${String(key).slice(-4)}` : '');
export const modelWord = (config) => (config.model === AUTO ? '自動' : config.model);
// 這個設定要依序試哪幾顆。只有 Gemini 的「自動」是一條鏈，其他就是選的那一顆。
export const modelsFor = (config) => (config.provider === 'gemini' && config.model === AUTO ? AI_MODELS : [config.model]);

export function keyStore(uid, storage = globalThis.localStorage) {
  const name = `${prefixFor(uid)}aiKey`;
  const noteName = `${prefixFor(uid)}aiKeyNote`;
  const read = (k) => { try { return JSON.parse(storage.getItem(k)); } catch (err) { return null; } };
  const write = (k, value) => { if (value == null) storage.removeItem(k); else storage.setItem(k, JSON.stringify(value)); };
  return {
    // { provider, key, model }，沒有就回 null。存壞掉的也當沒有。
    get: () => { const c = read(name); return c && providerOf(c.provider) && c.key && c.model ? c : null; },
    // 存不進去（無痕模式、空間滿了）會拋出來，畫面要講。
    set: (config) => { write(name, config); write(noteName, null); },
    // 上一次用自己的金鑰發生了什麼事，給設定頁顯示。
    note: () => read(noteName),
    setNote: (note) => { try { write(noteName, note || null); } catch (err) { /* 記不住不影響使用 */ } },
  };
}

// 給 ai-prompts.js 的 *ResponseSchema(Schema) 用的建構器：產出 Gemini REST 要的 JSON。
// 跟 Firebase SDK 的 Schema 一樣，物件的欄位預設全部必填。
const leaf = (type) => (o = {}) => ({ type, ...o });
export const RestSchema = {
  string: leaf('STRING'),
  number: leaf('NUMBER'),
  integer: leaf('INTEGER'),
  boolean: leaf('BOOLEAN'),
  array: ({ items, ...rest }) => ({ type: 'ARRAY', items, ...rest }),
  object: ({ properties, optionalProperties = [], ...rest }) => ({
    type: 'OBJECT', properties, required: Object.keys(properties).filter((k) => !optionalProperties.includes(k)), ...rest,
  }),
};

// ---- 三種送法：各自把請求組好、把回覆的文字拿出來 ----
// parts 是 ai-prompts.js 的 dataUrlToInline 給的 { inlineData: { mimeType, data } }。
const WIRE = {
  gemini: {
    url: (p, model) => `${p.base}/models/${encodeURIComponent(model)}:generateContent`,
    // 金鑰放標頭，不放網址：網址會留在瀏覽紀錄與各種紀錄檔裡。
    headers: (key) => ({ 'x-goog-api-key': key }),
    body: ({ prompt, parts, schema }) => ({
      contents: [{ role: 'user', parts: [{ text: prompt }, ...parts] }],
      ...(schema ? { generationConfig: { responseMimeType: 'application/json', responseSchema: schema(RestSchema) } } : {}),
    }),
    text: (d) => (((d.candidates || [])[0] || {}).content || {}).parts,
    why: (d) => (d.promptFeedback && d.promptFeedback.blockReason) || ((d.candidates || [])[0] || {}).finishReason,
    list: { url: (p) => `${p.base}/models?pageSize=200`, ids: (d) => (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => String(m.name).replace(/^models\//, '')) },
  },
  openai: {
    url: (p) => `${p.base}/chat/completions`,
    headers: (key) => ({ Authorization: `Bearer ${key}` }),
    body: ({ model, prompt, parts }) => ({
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, ...parts.map((x) => ({ type: 'image_url', image_url: { url: `data:${x.inlineData.mimeType};base64,${x.inlineData.data}` } }))] }],
    }),
    // content 有的回字串，有的回一段一段的陣列。
    text: (d) => { const c = (((d.choices || [])[0] || {}).message || {}).content; return typeof c === 'string' ? [{ text: c }] : c; },
    why: (d) => ((d.choices || [])[0] || {}).finish_reason,
    // OpenRouter 的清單有寫能不能看圖，只留看得懂圖的。
    list: { url: (p) => `${p.base}/models`, ids: (d) => (d.data || []).filter((m) => !(m.architecture && m.architecture.input_modalities) || m.architecture.input_modalities.includes('image')).map((m) => m.id) },
  },
  anthropic: {
    url: (p) => `${p.base}/messages`,
    // 第三個標頭是 Anthropic 規定的：從瀏覽器直接連要帶，不帶會被 CORS 擋掉。
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' }),
    // 圖片放文字前面（官方建議）。max_tokens 是必填。
    body: ({ model, prompt, parts, maxTokens }) => ({
      model, max_tokens: maxTokens || 16000,
      messages: [{ role: 'user', content: [...parts.map((x) => ({ type: 'image', source: { type: 'base64', media_type: x.inlineData.mimeType, data: x.inlineData.data } })), { type: 'text', text: prompt }] }],
    }),
    // 只拿文字那幾塊（思考過程那幾塊不是答案）。被拒絕或被截斷的不算有答案。
    text: (d) => (d.stop_reason === 'refusal' || d.stop_reason === 'max_tokens' ? [] : (d.content || []).filter((b) => b.type === 'text')),
    why: (d) => d.stop_reason,
  },
};

async function call(url, init, fetchImpl, timeoutMs) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal: stop.signal });
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch (err) { /* 不是 JSON 就當沒有內容 */ }
  if (!res.ok) {
    // 失敗時丟出來的錯誤長得跟 Firebase 那條路一樣（customErrorData.status、訊息裡有 [狀態碼]），
    // 所以 classifyAiError 與 askWithRetry 不用另外認。
    const e = (data && data.error) || {};
    const err = new Error(`[${res.status}] ${(typeof e === 'string' ? e : e.message) || '沒有錯誤訊息'}`);
    err.customErrorData = { status: res.status };
    err.ownKey = true;
    throw err;
  }
  return data || {};
}

// 用自己的金鑰送一次，回文字。
export async function askOwn({ config, model, prompt, parts = [], schema = null, maxTokens, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS }) {
  const p = providerOf(config.provider);
  const wire = WIRE[p.kind];
  const data = await call(wire.url(p, model), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...wire.headers(config.key) },
    body: JSON.stringify(wire.body({ model, prompt, parts, schema, maxTokens })),
  }, fetchImpl, timeoutMs);
  const text = (wire.text(data) || []).map((x) => x.text || '').join('');
  if (!text) {
    const why = wire.why(data) || '';
    const err = new Error(`AI 沒有回內容${why ? `（${why}）` : ''}`);
    err.ownKey = true;
    err.empty = true;
    throw err;
  }
  return text;
}

// 這把金鑰能用哪些模型。Claude 固定給三顆，不查。
export async function listModels(config, fetchImpl = globalThis.fetch) {
  const p = providerOf(config.provider);
  const wire = WIRE[p.kind];
  if (!wire.list) return [];
  const data = await call(wire.list.url(p), { headers: wire.headers(config.key) }, fetchImpl, 30000);
  return [...new Set(wire.list.ids(data))].sort();
}

// 自己的金鑰這次不行，要不要改用共用額度？回 { kind, text }，不該改用就回 null。
// 連線斷掉不改用：同一條網路，共用那條一樣送不出去，只是讓人多等。
export function fallbackReason(err) {
  const status = Number(err && err.customErrorData && err.customErrorData.status);
  const raw = String((err && err.message) || '');
  const tail = '這次改用共用額度。';
  // 額度用完各家講法不同：429、402（OpenRouter 沒有餘額）、400 加一句餘額不足（Anthropic）。
  if (status === 429 || status === 402 || (status === 400 && /credit|billing|quota|balance/i.test(raw))) return { kind: 'quota', text: `你的金鑰額度用完了，${tail}` };
  if (status === 401 || status === 403 || (status === 400 && /API key/i.test(raw))) {
    return { kind: 'bad-key', text: `你的金鑰不能用（可能貼錯、被刪掉，或還沒開通），${tail}請到設定檢查。` };
  }
  if (status === 404) return { kind: 'no-model', text: `你的金鑰用不了選的那顆模型，${tail}請到設定換一顆。` };
  if (status >= 500 || (err && err.name === 'AbortError')) return { kind: 'busy', text: `用你的金鑰沒排到，${tail}` };
  if (Number.isFinite(status) || (err && err.empty)) return { kind: 'other', text: `用你的金鑰沒有成功，${tail}` };
  return null;
}

// 有金鑰就先用自己的；不行再用共用的，並把原因交給 onFallback。
export async function ownKeyFirst({ config, direct, shared, onFallback = () => {} }) {
  if (!config) return shared();
  try {
    return await direct();
  } catch (err) {
    const why = fallbackReason(err);
    if (!why) throw err;
    onFallback(why);
    return shared();
  }
}

// 設定頁的「測試金鑰」：用選的那顆模型問一句最短的話。回 { ok, text }。
export async function testKey(config, fetchImpl) {
  try {
    // Claude 的思考也算在 max_tokens 裡，給太少會沒有字可以回。
    await askOwn({ config, model: modelsFor(config)[0], prompt: '只回覆 OK 兩個字母。', maxTokens: 2048, fetchImpl, timeoutMs: 30000 });
    return { ok: true, text: '金鑰可以用。' };
  } catch (err) {
    const why = fallbackReason(err);
    if (!why) return { ok: false, text: '連不上那一家，請確認網路後再試一次。' };
    const text = {
      quota: '金鑰是對的，但額度已經用完了（或還沒儲值）。',
      'bad-key': '這把金鑰不能用，可能貼錯、被刪掉，或還沒開通。',
      'no-model': '金鑰是對的，但用不了選的那顆模型，請換一顆。',
      busy: '那一家現在太忙，沒辦法確認，請等一下再試。',
      other: `測試沒有成功：${String(err.message || err)}`,
    }[why.kind];
    return { ok: false, text };
  }
}
