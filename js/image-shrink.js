// 送進 AI 之前先把照片縮小。
//
// 為什麼要縮：Gemini 後端反正會把圖縮到長邊 3072（規格 §4.5 引的那頁），
// 所以超過這個尺寸的像素送過去一個都用不到——但**上傳那段頻寬是手機這端付的**。
// 手機原圖常見 3–8MB，base64 再膨脹 1.33 倍，行動網路上傳到一半斷掉的表現
// 就是 `Failed to fetch`（連回應都沒有，所以沒有任何狀態碼可以分類）。
// ⚠️ 後端那個 3072 只說明「再大也沒用」，它**不是**我們的上限——真正決定上限的是
// 「她在行動網路上要等多久」，所以下面的 MAX_EDGE 比 3072 小得多，理由寫在那裡。
//
// 縮不動就原樣退回，絕不讓「縮圖失敗」變成「照片送不出去」：
// iPhone 的 HEIC 在某些瀏覽器 createImageBitmap 解不開，那種情況照舊送原檔，
// 由 inlineBudgetError 去擋 20MB 上限。

// 長邊上限。**不是**跟後端一致——後端縮到 3072，但送上去的每一個像素都是手機付的頻寬，
// 而後端用不用得到跟她等不等得到是兩件事。
//
// 2026-12-18 改 3072 → 1600（Tang 裁決）。觸發的是連續三次失敗：同一批 2.5MB 的照片
// 一次連線斷在半路、兩次撐滿 Firebase 的 180 秒逾時。3072／0.9 下單張就 1.2MB 起跳，
// 行動網路傳兩張要半分鐘以上，那半分鐘本身就在吃逾時預算，也把「斷線窗口」拉得一樣長。
// 1600 大約是 600KB／兩張，上傳時間少四倍——這兩個數字是**面積比推算的，不是實測**
// （3072²/1600² ≈ 3.7）。真正的實測是下一次她在手機上按那顆鈕。
//
// ⚠️ 代價寫在這裡不藏：營養標示那條路要讀包裝上的小字，1600 是**還沒實測過**的賭注。
// 讀不準就回頭把這個數字調大（或改成那條路單獨給 2048），不要去動提示詞。
export const MAX_EDGE = 1600;
// 0.9 是肉眼看不出差別、但比 PNG／原始 JPEG 小一大截的位置。
export const JPEG_QUALITY = 0.9;

function hasCanvas() {
  return typeof document === 'object' && document
    && typeof createImageBitmap === 'function';
}

// 回傳一個可以直接丟進 FileReader 的 Blob/File。
// 任何一步做不到就回原檔——呼叫端不需要知道有沒有縮成功。
export async function shrinkForUpload(file, opts) {
  const o = opts || {};
  const maxEdge = o.maxEdge || MAX_EDGE;
  const quality = o.quality == null ? JPEG_QUALITY : o.quality;
  if (!file || !hasCanvas()) return file;

  let bmp = null;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const long = Math.max(bmp.width, bmp.height);
    // 已經夠小就不要重壓：再編碼一次只會掉畫質，不會變小多少。
    if (!long || long <= maxEdge) return file;

    const scale = maxEdge / long;
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, w, h);

    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
    // toBlob 可能回 null（記憶體不夠）；縮完反而更大也沒有理由送縮的那份。
    if (!blob || (file.size && blob.size >= file.size)) return file;
    return blob;
  } catch {
    return file;
  } finally {
    if (bmp && typeof bmp.close === 'function') bmp.close();
  }
}

// 「一個檔 → 可以送出去的 inlineData」整條路。縮圖接在這裡面，
// 所以測得到的是**接好的那條路**，而不是只測縮圖函式自己有沒有縮
// （縮了但沒接上，測試照樣全綠——這一支就是為了擋這件事）。
//
// 失敗用 code 回報，文案留給呼叫端：只有它知道這張叫什麼名字。
export const UNREADABLE = 'slim/photo-unreadable';
export const BAD_FORMAT = 'slim/photo-bad-format';

export async function readInlinePart(file, toInline) {
  const small = await shrinkForUpload(file);
  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(Object.assign(new Error('read failed'), { code: UNREADABLE }));
    fr.onload = () => resolve(fr.result);
    fr.readAsDataURL(small);
  });
  const part = toInline(dataUrl);
  if (!part) throw Object.assign(new Error('bad format'), { code: BAD_FORMAT });
  return part;
}
