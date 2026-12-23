# Slim · 飲食與減脂紀錄器

給自己和幾位熟人使用的每日飲食與體組成紀錄器。每個人用自己的 Google 帳號登入，只看得到自己的資料。純前端，沒有建置流程，沒有 npm，直接 push 就上線。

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

## 3. 名單與 Firestore 規則：誰能進來、誰看得到什麼

任何 Google 帳號都能登入，但只有名單裡的人能使用，而且每個人只碰得到自己的資料。

**順序不能反，反了會把你自己鎖在外面。** 先建名單，再發布規則：

1. 登入 Slim，在「資料與設定」面板複製**你的 uid**。
2. Firebase 主控台進 **Firestore Database → 資料**，建兩個集合：
   - `allowlist`：文件 ID 填**你的 Gmail，全部小寫**，欄位隨便放一個（例如 `addedAt`，字串）。
   - `admins`：文件 ID 填**你的 uid**，欄位同樣隨便放一個。這個集合 App 改不了，只能在主控台建。
3. 把目前的規則全文另存一份，發布後有問題才貼得回去。
4. 發布下面這份規則。

Firebase 主控台進 **Firestore Database → 規則（Rules）**，整段換成這份，按**發布**：

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function signedIn() {
      return request.auth != null && request.auth.token.email_verified == true;
    }
    function myEmail() { return request.auth.token.email.lower(); }
    function isAdmin() {
      return signedIn() && exists(/databases/$(database)/documents/admins/$(request.auth.uid));
    }
    function invited() {
      return signedIn() && exists(/databases/$(database)/documents/allowlist/$(myEmail()));
    }
    match /admins/{uid} {
      allow get: if signedIn() && request.auth.uid == uid;
    }
    match /allowlist/{email} {
      allow get: if signedIn() && (email == myEmail() || isAdmin());
      allow list, create, update: if isAdmin();
      allow delete: if isAdmin() && email != myEmail();
    }
    match /users/{uid}/{document=**} {
      allow read, delete: if signedIn() && request.auth.uid == uid;
      allow create, update: if invited() && request.auth.uid == uid;
    }
    match /users/{uid}/meta/deletion {
      allow create, update: if signedIn() && request.auth.uid == uid
        && request.resource.data.keys().hasOnly(['startedAt'])
        && request.resource.data.startedAt is timestamp;
    }
  }
}
```

**這段在做什麼。**

- `users/{uid}/...` 只有本人碰得到。新增與修改還要在名單內；讀取與刪除不用，
  所以被移除的人仍然拿得回、刪得掉自己的資料。
- `allowlist` 只有管理者能看全部、能加人與移除，其他人只能查自己在不在上面。管理者不能移除自己。
- `admins` 誰都不能從 App 改。
- 沒登入或 Email 沒驗證的人什麼都碰不到。

之後要加人，在 App 的「資料與設定 → 成員名單」輸入對方的 Gmail 就好，不必再進主控台。

**規則或名單有問題會怎樣。** 不在名單的人會停在「您需要先取得同意才能使用」。
查不到名單時（離線、規則沒發布），在這台裝置通過過的人照常使用，右上角顯示「離線」，連線後同步；
從未通過的人會看到「暫時連不上」。管理者會另外看到一條橫幅，上面有**複製規則**按鈕。

### 請人加入、請人離開

**加入：** 對方給你 Gmail，你在「資料與設定 → 成員名單」加進去，請他重新整理。
第一次進來會先看使用同意說明，勾選同意後填基本資料，才開始使用。

**離開（照這個順序）：**

1. 在「成員名單」按**移除**。他馬上不能再記錄，但登入後還能匯出或刪除自己的資料。
2. 通知他去匯出，或按「刪除全部資料與帳號」。
3. 他說好了之後，如果要連 AI 一起停，到主控台的 **Authentication → Users** 停用他的帳號。
   停用之後他就不能自己匯出或刪除了，所以這一步放最後。

**他自己刪帳號：** 「資料與設定」最下面有「刪除全部資料與帳號」。刪完後名單上還留著他的 Email，
要由你移除。刪到一半斷線的話，他下次登入會看到「繼續刪除」。

### 你的 uid 在哪裡

登入之後，右上角狀態籤打開的「資料與設定」面板會顯示**你的 uid** 與一顆**複製 uid**。
它是你在 Firestore 裡的資料夾名稱，建立 `admins` 那份文件時要填它。

登入前請先確認第 2 節第 4 步做了：**Authentication → Sign-in method 裡的 Google 必須是啟用狀態**，
沒開的話按下去只會失敗。登入失敗時面板會用中文告訴你下一步，照著做就行。

### 登入被擋的時候

| 畫面上的錯誤碼 | 怎麼處理 |
|---|---|
| `auth/popup-blocked` | 彈窗被瀏覽器擋了。App 會自動改用整頁跳轉，再按一次「登入 Google」就好 |
| `auth/unauthorized-domain` | 這個網域不在授權清單裡。進 **Authentication → Settings → 已授權網域（Authorized domains）** 把它加進去。本機用 `localhost`；`127.0.0.1` 不一定在預設清單裡，要用就得自己加 |
| `auth/operation-not-allowed` | Google 這個登入方式還沒啟用。進 **Authentication → Sign-in method** 把 Google 開起來 |
| `permission-denied` | 就是上面這一節。確認名單裡有這個帳號，而且規則已經發布，再重新整理 |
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

裝到手機主畫面，就會像一個 App：沒有網址列、有自己的圖示。

- **iPhone：** 用 Safari 打開網址，按分享鈕，選**加入主畫面**。第一次從圖示打開可能要再登入一次。
- **Android：** 用 Chrome 打開網址，按右上角選單，選**安裝應用程式**或**加到主畫面**。
- 從 LINE 或 IG 裡面打開的網頁不能安裝，要先改用 Safari 或 Chrome 開。

這靠的是 `manifest.json` 與 `icons/`。iPhone 的圖示只認 PNG（`apple-touch-icon.png`），改 SVG 時 PNG 要一起重產。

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
| 這台裝置有登入前的舊紀錄 | 登入後輸入的資料直接進雲端，不用搬。只有這台裝置留著登入前的紀錄時才會出現，搬過就消失 |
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
| `js/access.js` | 登入的帳號能不能用：名單內、名單外、離線、連不上 |
| `js/account.js`、`js/consent.js` | 使用同意、登出前的提醒、刪除全部資料與帳號 |
| `js/onboard.js`、`js/targets.js` | 第一次使用的問卷、建議目標怎麼算 |
| `js/seed.js` | 第一次啟動寫入的五樣食物（照包裝上的營養標示）。不種任何量測 |
| `js/screens/` | 五個畫面 |
| `manifest.json`、`icons/` | PWA：加到主畫面用的名稱、顏色與圖示（SVG 與 PNG） |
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

### 從舊版升級

多人版之前就在用的帳號，上線新版**之前**先做這兩件：

1. 用舊版匯出一份 JSON 備份，記下目標數字。升級後對一次。
2. 在 Firebase 主控台確認 `users/<你的 uid>/profile/me` 有 `kcalTargetBase`。沒有的話，新版會顯示「沒有設目標」，匯入剛才的備份就會回來。

身體頁的理想範圍原本寫在程式裡，現在跟著帳號走。上線後匯入一次自己的範圍檔（只有 `profile.ranges` 的 JSON），
沒匯入之前，體脂肪量、肌肉量、骨骼肌、內臟脂肪、細胞外液的範圍會顯示「—」。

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
