# Slim · 飲食與減脂紀錄器

單人使用的每日飲食與體組成紀錄器。純前端，沒有建置流程，沒有 npm，直接 push 就上線。

兩條軌同時成立：**熱量要壓住（上限），蛋白質要填滿（下限）。** 介面上那兩根量柱講的就是這件事。

---

## 1. 先在本機打開來看

這個網站用原生 ES modules 寫的，瀏覽器不准從 `file://` 載入模組。
**直接雙擊 `index.html` 會是一片空白**，這不是壞掉，是瀏覽器的安全規則。

要在本機看，先起一個小伺服器。在專案資料夾裡執行：

```
python -m http.server 8000
```

然後打開 `http://localhost:8000/index.html`。

測試頁在 `http://localhost:8000/tests.html`，打開就跑，會顯示幾項通過、幾項失敗。
（`tests.html` 只留在本機、不上 GitHub：它的測試資料用的是真實的體重與體脂數字。）

**網址請打 `localhost`，不要打 `127.0.0.1`。** 兩個指到同一台機器，但 Firebase 認的是網域字串：
`localhost` 通常就在新專案的授權網域預設清單裡，`127.0.0.1` 不一定。
真的出現 `auth/unauthorized-domain`，就照第 3 節最後那段把它加進去。

沒有 `firebase-config.js` 時 Slim 照樣能用，資料存在這台裝置的瀏覽器裡（右上角會顯示「本機資料」）。
要跨手機與電腦同步，才需要下面的 Firebase 設定。

---

## 2. 建一個 Firebase 專案，拿到 web config

1. 到 [Firebase 主控台](https://console.firebase.google.com/)，按**新增專案**。專案名稱隨意，例如 `slim`。
2. Google Analytics 可以關掉，用不到。
3. 左側選 **Build**，再選 **Firestore Database**，按**建立資料庫**。
   位置選 `asia-east1`（台灣）。模式先選**正式版**，規則下一節會改。
4. 左側選 **Build**，再選 **Authentication**，按**開始使用**，點 **Sign-in method**，
   把 **Google** 這個提供者打開並儲存。**這一步沒做，登入一定失敗**（錯誤碼 `auth/operation-not-allowed`）。
5. 回到**專案設定**（左上齒輪），往下捲到**你的應用程式**，按 `</>` 新增一個網頁應用程式。
   不要勾 Firebase Hosting。
6. 畫面會給你一段 `firebaseConfig`。把六個值抄進專案裡的設定檔：

```
cp firebase-config.example.js firebase-config.js
```

然後編輯 `firebase-config.js`，把 `apiKey`、`authDomain`、`projectId`、`storageBucket`、
`messagingSenderId`、`appId` 換成主控台給你的值。

這份 web config 公開沒有關係，它本來就設計成會出現在網頁原始碼裡。真正的鎖是下一節的安全規則。

**Spark 免費方案要自己確認：** 建立 Firestore 時如果畫面要求綁信用卡，先停下來，不要綁。
免費額度是每日 5 萬次讀、2 萬次寫，一個人用一天大約 200 次，差得很遠。

---

## 3. 把 Firestore 規則鎖死在你一個人身上

**一步就好。** 以前這一節叫你分三步走（先放寬成只要求登入、登入拿 uid、再把 uid 硬寫進規則），
那是多繞的：資料路徑本來就是 `users/{uid}/...`，規則可以直接拿**路徑上的那個 uid** 跟登入者比對，
一次就設到最嚴，不需要先知道自己的 uid。

Firebase 主控台進 **Firestore Database → 規則（Rules）**，整段換成這份，按**發布**：

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

**這段在做什麼。** `match /users/{uid}/...` 把路徑第二段抓進變數 `uid`，
`request.auth.uid == uid` 要求「你登入的身分」等於「你要碰的那個資料夾名稱」。
所以每個人只碰得到自己那一支：

- 別人拿到你的 `firebaseConfig`（它本來就公開在網頁原始碼裡），用他自己的 Google 帳號登入，
  只碰得到 `users/{他的uid}`，你的那一支讀不到也寫不到。
- 沒登入的人 `request.auth` 是 null，第一個條件就擋掉，一筆都碰不到。
- 連你自己都不能寫到別人的路徑底下，因為條件是對稱的。

**還要不要把自己的 uid 寫進規則？不要。** 寫死 uid 只多擋一件事：
別人登入後在他自己的 `users/{他的uid}` 下面寫東西、消耗你的免費額度。
代價是規則裡多一個你得手動維護的字串，換裝置、換帳號都要回來改，
而且寫錯的話你自己什麼都讀不到——第一版 README 就是這樣把人卡住的。
一個人用的 App，這筆交換划不來。

**規則沒設會怎樣。** Firestore 新專案的預設規則是全部拒絕，所以你會在 Slim 的畫面頂端
看到一條紅色橫幅，上面直接印著上面這段規則與一顆**複製規則**按鈕，貼上發布、重新整理就接上了。
這段期間 App **照常完整可用**，資料暫時寫在這台裝置裡（右上角會顯示「本機資料」）。
規則設好之後，面板裡的**把這台裝置的本機資料上傳到雲端**可以把這段期間輸入的東西搬上去。

### 你的 uid 在哪裡

登入之後，右上角狀態籤打開的「資料與設定」面板會顯示**你的 uid** 與一顆**複製 uid**。
**安全規則用不到它**（上面那份規則直接拿路徑上的 uid 比對），
它是你在 Firestore 裡的資料夾名稱：要去主控台 `users/` 底下翻自己的原始資料時用得上。

登入前請先確認第 2 節第 4 步做了：**Authentication → Sign-in method 裡的 Google 必須是啟用狀態**，
沒開的話按下去只會失敗。登入失敗時面板會用中文告訴你下一步，照著做就行。

### 登入被擋的時候

| 畫面上的錯誤碼 | 怎麼處理 |
|---|---|
| `auth/popup-blocked` | 彈窗被瀏覽器擋了。App 會自動改用整頁跳轉，再按一次「登入 Google」就好 |
| `auth/unauthorized-domain` | 這個網域不在授權清單裡。進 **Authentication → Settings → 已授權網域（Authorized domains）** 把它加進去。本機用 `localhost`；`127.0.0.1` 不一定在預設清單裡，要用就得自己加 |
| `auth/operation-not-allowed` | Google 這個登入方式還沒啟用。進 **Authentication → Sign-in method** 把 Google 開起來 |
| `permission-denied`（畫面上寫「安全規則還沒設」） | 就是上面這一節。把那段規則貼進 **Firestore Database → 規則** 並發布，重新整理 |
| `failed-precondition` | Firestore 資料庫還沒建立。回第 2 節第 3 步把它建起來，位置選 `asia-east1` |

---

## 4. 發布到 GitHub Pages

repo 要是 **public**。免費帳號的 private repo 開不了 Pages。
repo 裡只有程式碼，健康資料全部在 Firestore，不會進 git。

1. 建一個 public repo，把這個資料夾的內容 push 上去。
2. 進 repo 的 **Settings → Pages**。
3. **Source** 選 `Deploy from a branch`，分支選 `main`，資料夾選 `/ (root)`，按 **Save**。
4. 等一到兩分鐘，網址是 `https://<你的帳號>.github.io/<repo 名稱>/`。
5. 回到 Firebase 主控台的 **Authentication → Settings → 已授權網域**，
   把 `<你的帳號>.github.io` 加進去。沒加的話 Google 登入會被擋。

`.nojekyll` 這個空檔要留著。少了它，GitHub Pages 會用 Jekyll 處理檔案，底線開頭的路徑會被吃掉。

手機上用 Safari 或 Chrome 打開那個網址，選**加入主畫面**，就會像一個 App：
沒有網址列、自己的圖示、深色底。這靠的是 `manifest.json` 與 `icons/` 兩個 SVG 圖示。

`manifest.json` 裡的 `start_url` 與 `scope` 都是相對路徑 `./`，**不要改成 `/`**。
GitHub Pages 會把站台放在 `/<repo 名稱>/` 底下，寫死斜線開頭等於指到別人的站，一上線就壞。

**沒有 service worker，這是故意的。** 離線靠 Firestore 自己的本機快取，
自己寫一層快取只會讓你改完 push 之後手機上還是看到舊版本。

---

## 5. 備份

免費方案沒有自動備份，匯出是唯一的備份手段。固定做，不要等到要用才想起來。

**入口在右上角那顆狀態籤**（寫著「本機資料」或「已同步」的地方），按下去會開「資料與設定」面板。
它是覆蓋層，不佔底下五格，關掉就回到原本的畫面。裡面有這幾件事：

| 區塊 | 做什麼 |
|---|---|
| 模式與登入 | 現在是本機還是 Firestore、登入中的帳號、登入與登出、**你的 uid 與複製鈕**；同步層沒接上時這裡會講原因、給規則全文與複製鈕 |
| 把本機資料搬上雲端 | 接上 Firestore 之後，把這台裝置本機模式輸入過的資料上傳（先報筆數，確認才寫） |
| 備份 | 匯出 JSON、匯出兩個 CSV、匯入 JSON |
| 目標設定 | 蛋白目標、熱量基礎上限、飲水目標、換日時間、目標體重與體脂 |

匯出會下載三種檔：

- `slim-backup-YYYY-MM-DD.json` — **可以還原的完整備份**，含 `profile`、`foods`、`days`、`metrics` 四個區塊
- `slim-diet-YYYY-MM-DD.csv` — 每日飲食明細，一筆食物一列
- `slim-body-YYYY-MM-DD.csv` — 每日體組成與圍度，一筆量測一列

兩個 CSV 都帶 BOM，Excel 直接開中文不會變亂碼。CSV 是給你看的，**不能拿來還原**，要還原用 JSON。

按「匯入 JSON」選檔之後，會先告訴你「將寫入 N 筆食物、N 天、N 筆量測」，你按確認才真的寫。
匯入是覆蓋寫入，同一個日期、同一個食物 id 會被蓋掉，不會產生重複；檔案裡沒有的資料不會被刪掉。

主控台那條路還在，面板打不開時可以用：

```
copy(JSON.stringify(await slim.store.exportAll(), null, 2))
await slim.store.importAll(備份物件)
```

---

## 6. 檔案怎麼分的

| 路徑 | 做什麼 |
|---|---|
| `index.html` | 外殼：路由、日期切換、底部五格 |
| `css/tokens.css` | 色票、字體、間距。改外觀從這裡改，色值的唯一真相 |
| `css/fonts.css` | 源泉圓體的 66 個 `@font-face`。機器產的，不要手改 |
| `css/app.css` | 版面與元件樣式 |
| `js/tokens.js` | `tokens.css` 的 JS 鏡像，給要寫 inline style 的畫面用 |
| `fonts/` | 切好的源泉圓體子集（66 個 woff2，共 13.6 MB）＋ SIL OFL 授權全文 |
| `js/schema.js` | 資料形狀與常數 |
| `js/nutrition.js` | 營養換算與日期計算，純函式 |
| `js/store.js` | 資料層，自動選 Firestore 或本機 |
| `js/firebase.js` | Firestore 實作，只有設定檔存在時才載入 |
| `js/fberrors.js` | Firestore 失敗模式的對照表：中文說明、下一步、要貼的規則全文 |
| `js/ui.js` | 共用元件：量柱、克數輸入、折線 |
| `js/panel.js` | 右上角狀態籤打開的「資料與設定」面板：登入、匯出匯入、目標設定 |
| `js/seed.js` | 第一次啟動寫入的五樣食物（照包裝上的營養標示）。不種任何量測 |
| `js/screens/` | 五個畫面 |
| `manifest.json`、`icons/` | PWA：加到主畫面用的名稱、顏色與兩個 SVG 圖示 |
| `tests.html` | 核心測試，打開就跑。**只在本機，不在 repo 裡** |

---

## 7. 外觀與字體（2026-12-08 改版）

配色換成四色，色值只定義在 `css/tokens.css` 一個地方，`js/tokens.js` 是它的鏡像：

| 色 | 用途 | 對 `#EAECF0` 的對比度 |
|---|---|---|
| `#EAECF0` | 頁面底 | — |
| `#233D4D` | 正文、蛋白質那一軌 | 9.6:1 |
| `#FE7F2D` | 熱量那一軌、重點的「面」 | **2.1:1 ⇒ 絕對不能當字** |
| `#000000` | 最重的字、超過上限時整條轉黑 | 16.7:1 |

橘色當字會讀不出來，所以要暖色的**字**一律用 `--accent-ink`（`#9A4A10`，5.3:1）。
`tests.html` 第 13 節會機械檢查這件事：原始碼裡只要出現 `color: var(--accent)`
或 `color: TK.accent` 就會紅。同一節還守另外兩件事：

- **每個 `var(--x)` 引用的 token 在 `:root` 真的定義得出來。** 改版前
  `body.js`／`trend.js` 寫的是 `--bone14`，而 `tokens.css` 定義的是 `--bone-14`，
  名字差一個連字號，99 處 `var()` 全部查不到、一路吃後面寫死的 fallback —— 也就是說
  改 `tokens.css` 根本改不動那兩個畫面，而且不會有任何錯誤訊息。
- **字級**：標註類（`--fs-micro`）不得小於 9px，其餘不得小於 12px。

### 字體

[源泉圓體 GenSenRounded2 TW](https://github.com/ButTaiwan/gensen-font)（SIL OFL 1.1）。
原檔一個字重是 16 MB 的 OTF，手機不可能每次載，所以用 `pyftsubset` 切成兩層：

| 檔 | 內容 | 什麼時候載 |
|---|---|---|
| `gensen-{regular,bold}-core.woff2` | 程式裡出現過的 1000 個字 ＋ ASCII ＋ 標點 | 開啟網頁就載，兩個字重合計 **403 KB** |
| `gensen-{regular,bold}-ext00..31.woff2` | 其餘 27,000 個 CJK，切成 32 段 | 畫面上真的出現那一段的字才載，每段約 **211 KB** |

所以你自己打程式裡沒出現過的食物名，照樣顯示得出來，只是那一次會多抓一兩段，之後就在快取裡。
實測：只看內建畫面時只抓 2 個檔；打「鱸鰻羹佐蕗蕎」之後多抓 4 段。

要重產（改了字重或想換切法）跑 `.claude/scripts/mkfont2.py`，它會重寫 `fonts/` 與 `css/fonts.css`。

---

## 7.5 打食物：一次加一整餐、每樣記住自己的預設份量（2026-12-08）

清單上**點一下就加進這一餐**（左邊方格會變實心），想加幾樣點幾樣，再點一次是取消。
下面那張「這一餐」每一列各自有自己的份量與單位，餐次與日期整批選一次，
按一下「把這 N 樣加進去」才會寫進資料庫——中間有任何一列換算不出來，整批都不寫。

每一樣食物自己記住兩個欄位：

| 欄位 | 意思 |
|------|------|
| `defaultAmount` | 選它的時候自動帶的數字 |
| `defaultUnit` | 那個數字的單位，`g`（克／毫升）或 `serving`（份） |

所以「奇芽籽每次都 10 g」做得到：它的標示是每份 20 g，把預設設成 **10 g** 之後，
選它就直接帶 10 g，而不是 1 份。設定有兩個入口：

- 「這一餐」每一列下面的 **把 N g 設成這樣東西的預設**（當下用多少就設多少）
- 清單每一列右邊的 **編輯**，可以改名稱、營養素與預設份量

只有填了「一份等於幾克」的食物才能用克算——換算不出來的組合會自動退回用份算，
不會偷偷算出一個錯的數字（`nutrition.js` 的 `defaultPortion`，`tests.html` 第 11.5 節釘住）。

## 8. 需要你自己補的事

**五樣種子食物已經是你的營養標示，不用再改。**
野生藍莓（冷凍）、黑櫻桃（冷凍）、自然零無加糖優酪乳、奶香饅頭、奇芽籽，
每一欄都抄自包裝背面，來源已經標成「營養標示」，而且都做過熱量交叉驗算。
兩個要注意的地方：

- **優酪乳存的是「每 100 ml」那一欄**，份量格子請當毫升填（預設 300）。
  程式的單位字顯示的是 `g`，這一樣請讀成 ml，差 3% 不影響判斷。
- **奇芽籽的膳食纖維 5.3 g/份沒有存進去**，因為程式目前沒有這個欄位，只記在 `js/seed.js` 的註解裡。

**圍度還沒量。** 腰圍、臂圍、臀圍、大腿圍、小腿圍現在全是空的，
身體畫面的腰臀比與腰高比都算不出來。

**換日時間是凌晨 4 點。** 半夜 2 點吃的宵夜算前一天。
要改的話改 `js/schema.js` 的 `DEFAULT_PROFILE.dayRolloverHour`。
