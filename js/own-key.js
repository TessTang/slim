// Slim · 用自己的 Gemini API 金鑰問 AI。
//
// 共用額度是站長專案的免費額度，大家一起用，容易排不到。在設定填了自己的金鑰，
// 就先用自己的額度直接問 Google；自己的用完（或金鑰不能用）就改用共用額度，並告訴他。
//
// 金鑰只存在這台裝置（localStorage，鍵名帶帳號），不進資料庫、不進備份：
// 站長碰不到別人的金鑰，換裝置要自己再貼一次。

import { prefixFor } from './scope.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT_MS = 180000;   // 跟 Firebase 那條路一樣等三分鐘
const keyName = (uid) => `${prefixFor(uid)}geminiKey`;
const noteName = (uid) => `${prefixFor(uid)}geminiKeyNote`;

// 貼上的東西整理一下。Google 的金鑰沒有空白；太短的一定是貼錯。
export function cleanKey(text) {
  const t = String(text || '').trim();
  if (!t) return { key: null };
  if (/\s/.test(t)) return { error: '金鑰中間不會有空白或換行，請重新複製一次。' };
  if (t.length < 20) return { error: '這串太短，不像 API 金鑰，請重新複製一次。' };
  return { key: t };
}

// 畫面上只露最後 4 碼。
export const maskKey = (key) => (key ? `••••${String(key).slice(-4)}` : '');

export function keyStore(uid, storage = globalThis.localStorage) {
  const read = (name) => { try { return storage.getItem(name); } catch (err) { return null; } };
  const write = (name, value) => { if (value == null) storage.removeItem(name); else storage.setItem(name, value); };
  return {
    get: () => read(keyName(uid)) || null,
    // 存不進去（無痕模式、空間滿了）會拋出來，畫面要講。
    set: (key) => { write(keyName(uid), key); write(noteName(uid), null); },
    // 上一次用自己的金鑰發生了什麼事，給設定頁顯示。
    note: () => { try { return JSON.parse(read(noteName(uid))); } catch (err) { return null; } },
    setNote: (note) => { try { write(noteName(uid), note ? JSON.stringify(note) : null); } catch (err) { /* 記不住不影響使用 */ } },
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

// 用自己的金鑰送一次。失敗時丟出來的錯誤長得跟 Firebase 那條路一樣（customErrorData.status、
// 訊息裡有 [狀態碼]），所以 classifyAiError 與 askWithRetry 不用另外認。
export async function askDirect({ key, model, prompt, parts = [], schema = null, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS }) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      // 金鑰放標頭，不放網址：網址會留在瀏覽紀錄與各種紀錄檔裡。
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }, ...parts] }],
        ...(schema ? { generationConfig: { responseMimeType: 'application/json', responseSchema: schema(RestSchema) } } : {}),
      }),
      signal: stop.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch (err) { /* 不是 JSON 就當沒有內容 */ }
  if (!res.ok) {
    const e = (data && data.error) || {};
    const err = new Error(`[${res.status}] ${e.message || '沒有錯誤訊息'}`);
    err.customErrorData = { status: res.status };
    err.reason = String(e.status || '');
    err.ownKey = true;
    throw err;
  }
  const first = data && data.candidates && data.candidates[0];
  const text = ((first && first.content && first.content.parts) || []).map((p) => p.text || '').join('');
  if (!text) {
    const why = (data && data.promptFeedback && data.promptFeedback.blockReason) || (first && first.finishReason) || '';
    const err = new Error(`AI 沒有回內容${why ? `（${why}）` : ''}`);
    err.ownKey = true;
    err.empty = true;
    throw err;
  }
  return text;
}

// 自己的金鑰這次不行，要不要改用共用額度？回 { kind, text }，不該改用就回 null。
// 連線斷掉不改用：同一條網路，共用那條一樣送不出去，只是讓人多等。
export function fallbackReason(err) {
  const status = Number(err && err.customErrorData && err.customErrorData.status);
  const raw = String((err && err.message) || '');
  const tail = '這次改用共用額度。';
  if (status === 429) return { kind: 'quota', text: `你的金鑰額度用完了，${tail}` };
  if (status === 401 || status === 403 || (status === 400 && /API key/i.test(raw))) {
    return { kind: 'bad-key', text: `你的金鑰不能用（可能貼錯、被刪掉，或還沒開通），${tail}請到設定檢查。` };
  }
  if (status === 404) return { kind: 'no-model', text: `你的金鑰用不了目前這幾顆模型，${tail}` };
  if (status >= 500 || (err && err.name === 'AbortError')) return { kind: 'busy', text: `用你的金鑰沒排到，${tail}` };
  if (Number.isFinite(status) || (err && err.empty)) return { kind: 'other', text: `用你的金鑰沒有成功，${tail}` };
  return null;
}

// 有金鑰就先用自己的；不行再用共用的，並把原因交給 onFallback。
export async function ownKeyFirst({ key, direct, shared, onFallback = () => {} }) {
  if (!key) return shared();
  try {
    return await direct();
  } catch (err) {
    const why = fallbackReason(err);
    if (!why) throw err;
    onFallback(why);
    return shared();
  }
}

// 設定頁的「測試金鑰」：問一句最短的話。回 { ok, text }。
export async function testKey(key, model, fetchImpl) {
  try {
    await askDirect({ key, model, prompt: '只回覆 OK 兩個字母。', fetchImpl, timeoutMs: 30000 });
    return { ok: true, text: '金鑰可以用。' };
  } catch (err) {
    const why = fallbackReason(err);
    if (!why) return { ok: false, text: '連不上 Google，請確認網路後再試一次。' };
    const text = {
      quota: '金鑰是對的，但今天的額度已經用完了。',
      'bad-key': '這把金鑰不能用，可能貼錯、被刪掉，或還沒開通。',
      'no-model': '金鑰是對的，但用不了目前這顆模型。',
      busy: 'Google 那邊現在太忙，沒辦法確認，請等一下再試。',
      other: `測試沒有成功：${String(err.message || err)}`,
    }[why.kind];
    return { ok: why.kind === 'quota' || why.kind === 'no-model', text };
  }
}
