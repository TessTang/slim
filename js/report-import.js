// Slim · 身體頁的「用報告照片填」（設計 4.9）。檢查規則在 body-report.js，這裡只有畫面。

import { TK, SANS, MONO } from './tokens.js';
import { card, ghostBtn, solidBtn, sunkInput } from './skin.js';
import { el as E, clear, toast } from './ui.js';
import { emptyMetric } from './schema.js';
import { todayKey } from './nutrition.js';
import { machinesOf, machineName } from './machines.js';
import { copyToClipboard } from './panel.js';
import { REPORT_PROMPT, REPORT_FIELDS, parseBodyReport, checkReport, mergeReport } from './body-report.js';

// opts：source 一開始選的機器；onClose()；onSaved(metric)。回傳要放進頁面的節點。
export function reportImport(ctx, { source: first, onClose, onSaved }) {
  const { profile, store } = ctx;
  const today = todayKey(profile, new Date());
  const host = E('div', { dataset: { testid: 'report-import' }, style: card() });
  let source = first;
  let pasted = '';
  let error = '';
  let showPrompt = false;
  let draft = null;       // { date, values, ranges, notes }：即將寫入的內容
  let old = null;         // 同一天同一台原本那一筆
  let prev = null;        // 同一台上一筆
  let loading = false;
  let loadError = '';
  let asking = false;
  let busy = false;
  let seq = 0;

  const small = (extra) => ({ fontSize: '14px', lineHeight: '1.7', color: TK.ink70, margin: '8px 0 0', ...extra });
  const red = () => small({ fontSize: '13px', color: TK.alertInk, margin: '4px 0 0' });
  const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' };
  const tall = { minHeight: '44px' };

  // 換日期或換機器都要重讀：不知道原本有沒有紀錄就不能存，免得蓋掉。
  // paint：換日期時只更新提示。日期是一段一段打的，打到一半把那一格換掉會存成別的日期。
  async function readOld(paint = render) {
    const mine = ++seq;
    old = null; prev = null; asking = false; loadError = '';
    if (!draft || checkReport(draft, { today }).errors.date) { loading = false; paint(); return; }
    loading = true;
    paint();
    const [date, id] = [draft.date, source];
    try {
      const [got, list] = [await store.strict.getMetrics(date, [id]), await store.strict.listMetrics('2000-01-01', date)];
      if (mine !== seq) return;
      old = got[id];
      prev = list.filter((m) => m.source === id && m.date < date).pop() || null;
    } catch (err) {
      if (mine !== seq) return;
      loadError = String((err && err.message) || err);
    }
    loading = false;
    paint();
  }

  async function save() {
    if (busy || loading || loadError || Object.keys(checkReport(draft, { today, prev }).errors).length) return;
    if (old && !asking) { asking = true; refresh(); return; }
    busy = true;
    render();
    try {
      const next = mergeReport(old || emptyMetric(draft.date, source), draft);
      await store.strict.setMetric(next);
      onSaved(next);
    } catch (err) {
      busy = false;
      render();
      toast(`這次沒有存，數字還在，請再試一次。${(err && err.message) || err}`, 'alert');
    }
  }

  function pasteStep() {
    return [
      E('p', { style: small() }, '1. 複製提示詞，連同報告照片貼到你自己常用的 AI。App 不會把報告送給任何 AI。'),
      E('p', { style: small({ color: TK.ink, fontWeight: '700' }) }, '拍照或上傳前，先遮住姓名、會員編號和條碼。'),
      E('button', {
        type: 'button', dataset: { testid: 'report-copy' }, style: ghostBtn({ ...tall, marginTop: '10px' }),
        onclick: async () => {
          if (await copyToClipboard(REPORT_PROMPT)) toast('提示詞已複製', 'info');
          else { showPrompt = true; render(); toast('這個瀏覽器不能自動複製，請長按下面的文字自己複製', 'alert'); }
        },
      }, '複製報告提示詞'),
      showPrompt ? E('pre', { dataset: { testid: 'report-prompt' }, style: { ...sunkInput({ fontSize: '12px', lineHeight: '1.6' }), whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '240px', overflowY: 'auto', userSelect: 'text' } }, REPORT_PROMPT) : null,
      E('p', { style: small() }, '2. AI 會先列出讀到的數字。你核對正確後，它才會給一段 JSON。'),
      E('label', { for: 'report-paste', style: { ...small(), display: 'block' } }, '3. 把 AI 的回覆貼在這裡'),
      E('textarea', {
        id: 'report-paste', rows: '6', dataset: { testid: 'report-paste' }, oninput: (e) => { pasted = e.target.value; },
        style: sunkInput({ width: '100%', boxSizing: 'border-box', fontFamily: MONO, fontSize: '14px', marginTop: '6px', resize: 'vertical' }),
      }, pasted),
      error ? E('p', { role: 'alert', dataset: { testid: 'report-error' }, style: red() }, error) : null,
      E('button', {
        type: 'button', dataset: { testid: 'report-check' }, style: solidBtn({ ...tall, marginTop: '12px' }),
        onclick: () => {
          const r = parseBodyReport(pasted);
          if (!r.ok) { error = r.error; render(); return; }
          error = '';
          draft = r;
          readOld();
        },
      }, '檢查數字'),
    ];
  }

  // 打字時只換提示與按鈕，不重建輸入框：重建的話游標會跳掉，正要按的「存檔」也會被換掉。
  let refresh = () => {};

  function valueRow(f) {
    const oldEl = E('div', { style: { fontSize: '12px', lineHeight: '1.5' } });
    const errEl = E('div', { role: 'alert' });
    const range = draft.ranges[f.key];
    const node = E('div', { dataset: { report: f.key }, style: { padding: '8px 0', borderBottom: `1px solid ${TK.lineFaint}` } },
      E('div', { style: row },
        E('div', { style: { minWidth: '0' } },
          E('label', { for: `report-${f.key}`, style: { fontSize: '14px' } }, f.label),
          range ? E('div', { style: { fontSize: '12px', color: TK.ink62 } }, `報告範圍 ${range[0] ?? ''}–${range[1] ?? ''}`) : null,
          f.only ? E('div', { style: { fontSize: '12px', color: TK.ink62 } }, f.only) : null,
          oldEl),
        E('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px' } },
          E('input', {
            id: `report-${f.key}`, type: 'number', step: 'any', inputmode: 'decimal', placeholder: '沒有',
            value: draft.values[f.key] == null ? '' : String(draft.values[f.key]), disabled: busy,
            oninput: (e) => { const t = e.target.value.trim(); draft.values[f.key] = t === '' ? null : Number(t); asking = false; refresh(); },
            style: sunkInput({ ...tall, width: '104px', fontFamily: MONO, fontSize: '15px', textAlign: 'right', padding: '8px 10px' }),
          }),
          E('span', { style: { fontSize: '13px', color: TK.ink62, width: '34px' } }, f.unit))),
      errEl);
    const paint = (errors) => {
      const now = draft.values[f.key];
      const was = old && !f.only ? old[f.key] : null;
      const changed = was != null && now != null && was !== now;
      oldEl.textContent = changed ? `原本 ${was} → 新的 ${now}` : was != null && now == null ? `保留原本的 ${was}` : '';
      oldEl.style.color = changed ? TK.ink : TK.ink62;
      oldEl.style.fontWeight = changed ? '700' : '400';
      clear(errEl);
      if (errors[f.key]) errEl.appendChild(E('p', { style: red() }, errors[f.key]));
    };
    return { node, paint };
  }

  function confirmStep() {
    const rows = REPORT_FIELDS.map(valueRow);
    const warnEl = E('div', { role: 'status', dataset: { testid: 'report-warn' }, style: { background: TK.alertSoft, borderRadius: '14px', padding: '10px 12px', marginTop: '10px' } });
    const existsEl = E('p', { dataset: { testid: 'report-exists' }, style: small({ color: TK.ink }) });
    const saveBtn = E('button', { type: 'button', dataset: { testid: 'report-save' }, style: solidBtn(tall), onclick: save });
    const dateError = checkReport(draft, { today }).errors.date;
    const dateEl = E('p', { role: 'alert', dataset: { testid: 'report-date-error' }, style: red() });
    const loadEl = E('div', { role: 'alert' });

    refresh = () => {
      const { errors, warnings } = checkReport(draft, { today, prev });
      rows.forEach((r) => r.paint(errors));
      dateEl.style.display = errors.date ? '' : 'none';
      dateEl.textContent = errors.date || '';
      clear(loadEl);
      if (loadError) {
        loadEl.append(E('p', { style: red() }, `讀不到這一天原本的紀錄，所以先不能存。${loadError}`),
          E('button', { type: 'button', style: ghostBtn({ ...tall, marginTop: '8px' }), onclick: () => readOld(refresh) }, '再讀一次'));
      }
      const notes = draft.notes.concat(warnings);
      clear(warnEl);
      warnEl.style.display = notes.length ? '' : 'none';
      notes.forEach((t) => warnEl.appendChild(E('p', { style: { fontSize: '14px', lineHeight: '1.6', margin: '0', color: TK.ink } }, t)));
      existsEl.style.display = old ? '' : 'none';
      existsEl.textContent = `${draft.date} 的 ${machineName(profile, source)} 已經有紀錄。空白的欄位、圍度和備註會保留原本的。${asking ? '要用新的數字覆蓋嗎？' : ''}`;
      const stop = !!Object.keys(errors).length || loading || busy || !!loadError;
      saveBtn.disabled = stop;
      saveBtn.style.opacity = stop ? '0.5' : '1';
      saveBtn.textContent = loading ? '讀取中' : asking ? '確定覆蓋' : '存檔';
    };
    refresh();

    return [
      E('p', { style: small() }, '這些是即將寫入的數字，可以直接改。和報告對過再存。'),
      warnEl,
      E('div', { style: { ...row, padding: '8px 0', borderBottom: `1px solid ${TK.lineFaint}` } },
        E('label', { for: 'report-date', style: { fontSize: '14px' } }, '日期'),
        E('input', {
          id: 'report-date', type: 'date', max: today, value: dateError ? '' : draft.date, disabled: busy,
          onchange: (e) => { draft.date = e.target.value; readOld(() => refresh()); },
          style: sunkInput({ ...tall, fontFamily: SANS, fontSize: '14px', padding: '7px 10px' }),
        })),
      dateEl,
      ...rows.map((r) => r.node),
      loadEl,
      existsEl,
      E('div', { style: { display: 'flex', gap: '10px', marginTop: '14px' } },
        E('button', { type: 'button', disabled: busy, dataset: { testid: 'report-back' }, style: ghostBtn(tall), onclick: () => { seq += 1; loading = false; draft = null; asking = false; render(); } }, '重貼'),
        saveBtn),
    ];
  }

  function render() {
    const at = host.contains(document.activeElement) ? document.activeElement.id : '';
    clear(host);
    const pick = E('select', {
      id: 'report-src', disabled: busy, onchange: (e) => { source = e.target.value; readOld(); },
      style: sunkInput({ ...tall, fontFamily: SANS, fontSize: '14px', padding: '7px 10px', maxWidth: '200px' }),
    }, ...machinesOf(profile).map((m) => E('option', { value: m.id }, m.name)));
    pick.value = source;
    host.append(...[
      E('div', { style: row },
        E('div', { style: { fontSize: '17px', fontWeight: '700', letterSpacing: '1px' } }, '用報告照片填'),
        E('button', { type: 'button', class: 'link-btn', dataset: { testid: 'report-close' }, onclick: () => { seq += 1; onClose(); } }, '關閉')),
      E('div', { style: { ...row, padding: '8px 0', borderBottom: `1px solid ${TK.lineFaint}` } }, E('label', { for: 'report-src', style: { fontSize: '14px' } }, '機器'), pick),
      ...(draft ? confirmStep() : pasteStep()),
    ].filter(Boolean));
    const again = at && host.querySelector(`#${at}`);
    if (again) again.focus({ preventScroll: true });
  }

  render();
  return host;
}
