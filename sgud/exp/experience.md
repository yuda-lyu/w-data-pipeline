# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.

## 集合層(src/dedup/openCollection.mjs)

- **w-orm-lmdb 的 save/del 單筆失敗不 reject,以 `{ok:0, err}` 回報**;要在測試製造「真實」的 ok:0,不必替身:`save([{id, bad: Symbol('x')}])` 回 `ok:0, err:'Unknown type: symbol'`(原記錄不變);`fn`/`undefined` 值不會失敗(被編碼丟棄,且是整筆覆寫的一部分).巢狀函數值會被吞成缺鍵,別拿來當失敗輸入.
- **w-orm-lmdb 每個 cl 是獨立的 LMDB 環境資料夾** `${url}/${db}/${cl}`(見 WOrmLmdb.mjs `storage`),不是同一環境內的子庫.故「探針集合」= 多一個空資料夾,不是同庫多一個命名空間.
- **`insert(..., {returnList:true})` 的逐筆結果恆 `ok:1`**(錯誤皆整批 reject),所以 `insertNew` 目前不會把失敗誤算成重複;換後端才有此風險.
- **`merge:false` 無法由版本號判斷**(WOrm 為呼叫端傳入),w-orm-lmdb 實例也沒有能力旗標;只能看行為.自檢探針放隔離集合,以 WOrm 建構函數為鍵(WeakMap)快取.
- 測試替身寫法:包一層真實 `WOrm(opt)`,依 `opt.cl` 只覆寫目標集合的實例,其餘(含自檢實例)原樣;不要依賴探針集合名稱.「不支援 merge」的替身則要讓**所有**實例的 save 都忽略第二參數.
- 替身若覆寫了 `insert`,別用 `insertNew` 種資料(會一起壞);先種資料再「武裝」(armed 旗標).
- 變異驗證腳本模式:把修正版備份到 `tmp/`、逐個變異後跑單檔 mocha、`finally` 一律由備份還原,最後 `diff -q` 回驗(禁用 git checkout/stash 時的做法).

## 預設實作(執行鎖／截止／預算／日誌,Gitea #39)

- **主入口不可同時有 default 與具名 export**:實驗(rollup via w-package-tools)證實 UMD `require()` 會變 `{ default, 具名… }`,`require(...).definePipeline` 變 `undefined`.新增名稱一律加進預設匯出物件;要具名匯入走深層路徑.
- **同一行程第二次取鎖的訊息是「本行程已持有此鎖…」,不是「另一個執行中（pid」**:後者只在持鎖者為他行程時出現.整合測試要驗「略過本輪：另一個執行中（pid X」須以真子行程持鎖(`child_process.spawn` + stdin 關閉才釋放);同行程案驗「略過本輪：本行程已持有此鎖」.建議檔 §7-2 把兩者混寫.
- **變異點挑選**:`EMPTY_GRACE_MS = 0` 這類「改常數」的變異可能存活(NTFS 的 mtime 可略大於 `Date.now()`,`diff < 0` 仍為真);改為直接取消分支才穩定轉紅.`release` 不自 `HELD` 註銷是**等價變異**(鎖檔已刪、nonce 每次隨機,僅差記憶體),要抓 `HELD.delete` 的守衛須變異為「無條件清除」並由「晚到的舊持有者 release 不清現持有者登記」案抓住.
- **變異腳本(26 個)模式**:備份 → 取代恰 1 處 → 跑相關 mocha → `finally` 還原 → sha256 回驗;整批經 `quiet-run --lock` 只取一次鎖;`PL39_ONLY=M07,M09` 可只跑指定變異.
- **「修前紅」對新增模組**:`git archive HEAD src` 解到 `./tmp/<夾>/before/` 再把新測試複製進去,import 缺模組即紅(夾在 repo 內,`node_modules` 靠往上層解析,不需連結).
- **執行殼原測試之案數以原檔為準**:`unit-budget.test.mjs` 實有 6 個 `it`(單據稱 7 案).
- **UMD 建置驗證**:以腳本呼叫 `w-package-tools/src/rollupFiles.mjs`,`fdTar` 指向 `./tmp/<夾>/dist`(不動 `./dist`),再 `createRequire` 載入驗證建置與 `require` 形狀(腳本樣例存主控任務夾證據 `pl39-evidence/build.mjs`);預設實作引入 `fs`／`path` 會得到「browser bundle depends on Node.js built-in modules」警告(Node 內建模組被視為外部,功能無礙).
- **npm i 副作用**:`npm i wsemi@^…` 會補 `package.json` 檔尾換行、並把 `package-lock.json` 自身版號同步為 `package.json` 的 version;非 version 變更.

## 下游先行(wsemi 第 221 項第 3 輪:strTruncate 等改嚴格,2026-11-02 r3pl)

- **「改用 iseint 取代舊判定」不是逐字等價,先量測再下結論**:舊 `oneline` 靠 wsemi `isp0int`／`cint` 判 `n`,實測接受 `'0x10'`(截於 16)、`'0b11'`(3)、`new Number(5)`、`new String('5')`(5),`iseint(count)` 全拒;其餘 58 種 `n` 新舊相同。派工單曾假設包裝物件「改前改後逐字相同」,量測推翻——寬鬆行為要用 s×n 矩陣探針(輸出 JSON 前後 diff)找,不憑文件推論。
- **差分基準不可依賴待改的 wsemi 函數**:`test/tools/legacyOneline.mjs` 自帶寬鬆版 `strTruncate` 複本,否則 wsemi 第 3 輪後基準跟著變嚴格、差分失去「改前」的意義。**2026-11-19 修正(殷鑑)**:當時複本仍 import 現行 wsemi 之 `isestr`／`isp0int`／`cint`／`strleft`,只擋住了 `strTruncate`;wsemi 1.9.69(W-20:判斷函數只收原始值)使 `isp0int(new Number(5))` 轉 false,改前基準之輸出隨之改變,`[unit-oneline:9]` 轉紅(產品無誤)。**「改前」參考實作須連判斷函數一併凍結**:把改前之判定語意內嵌於測試工具(零 wsemi import),並以真舊版 wsemi(`npm pack wsemi@<舊版>` 解到 `./tmp/`)逐字比對內嵌版之輸出(見 R8 測試段之盤點與比對指令)。
- **把替身換進「src 原檔」而非複本**:`module.register` 掛 `resolve` 鉤子,僅在父模組 URL 帶 `?strictWsemi=<序號>` 時把 `wsemi/src/strTruncate.mjs` 導向替身,再以 `import(url + '?strictWsemi=1')` 載入原檔;替身模組 URL 與測試匯入者相同,故其 `calls` 紀錄陣列為同一份,可斷言「實際轉給 wsemi 之值」(型別 number、無效 `n` 根本不抵達)。mocha `--parallel`(子行程)下可用。
- **只靠「不拋錯」抓不到轉傳原值**:`n='200'` 原樣轉傳給嚴格替身也不拋(替身自己會判 count),須用紀錄陣列斷言 `typeof maxLen === 'number'` 才殺得掉「不轉數字」變異(M04)。
- **`-0` 是有效 count**:`iseint(-0)` 為真,`Number(-0)` 為 `-0`;`assert.equal`(strict)用 `Object.is`,比 `-0` 與 `0` 要用 `===`。
- **ESLint**:repo 有 `.eslintrc.js`(`brace-style` stroustrup、`quotes` single 且 `allowTemplateLiterals`),含單引號之標籤字串用樣板字串;單行物件方法 `{ f() { … } }` 會違規須展開;刻意用包裝物件的測試以檔頭 `/* eslint-disable no-new-wrappers */`。
- **暫存 UMD 建置驗證**:`tmp/r3pl/build.mjs` 呼叫 `rollupFiles`(`fdTar: './tmp/r3pl/dist'`,不動 `./dist`),`createRequire` 載入後 `W.oneline(…)` 行為與 ESM 相同;新增 `iseint` import 不引入新警告(`fs`／`path` 外部化警告為既有)。
- **npm 11 `install-scripts` 警告**:`npm i` 末尾列 5 個套件(lmdb 等)之安裝腳本被擋,不影響測試(lmdb 走預編譯)——150 案全綠為證。

## 主鍵策略查表、數值設定集中判讀、無效參數訊息(pl1054,2026-12-22)

- **以字串查表一律 `Map`／`Object.hasOwn`**:`keyStrategies[keyOf]` 對 `'toString'` 取到 `Object.prototype.toString`,所有項目主鍵同為 `[object Undefined]`,去重靜默誤判整批;連「種類表」自己(`numSetting` 之 `KINDS`)也用 `Map`,不留同形狀。非字串名稱不經 `String()` 轉型(`['raw']` 轉成 `'raw'` 會被當有效)。盤點式:`Grep "keyStrategies\[" src` 加上對常見變數名之查表式(見 R10)。
- **wsemi `iseint`／`isenum` 之實際行為(1.9.121 實測)**:收十進位數字字串並 `Number()` 轉型(`'20'`、`'1e9'` 皆收,`'1e9'` 在 count 範圍內即有效,故 `retries:'1e9'` 為合法而不是 0);不收 `'0x10'`、`Infinity`、`NaN`、`new Number(5)`、BigInt;`timer` 上限 2147483647、`count` 上限 4294967295、`safe` 為安全整數;`isenum` 之 `use:'positive'|'nonnegative'` 可收小數。審計預期「`'1e9'` 視為 0」不成立,不另設重試次數上限。
- **「兩種處置由站點性質決定,不由值決定」**:定義期欄位(`defineFetcher` 等)給了而無效 → 拋 `ContractError`;執行期選項(傳給 `runListFetch` 之 `opt`)無效 → 視同未給取預設(K3)。一個輔助件 `numSetting.mjs` 三個函數(`readNum`／`defNum`／`needNum`)即可涵蓋 25 處站點,不需增設公開函數。`'0'` 之意義由各站定義(逾時「不限」、重試「不重試」),不在輔助件改寫。
- **審計表「A/改」之項不可因保守而改列「刻意不套」**:本輪初版曾把 `reserveMsOf`、`capMs`／`capSeat`／`canStart`、`isobj`→`isPlainObj` 留待裁示,事後重讀審計表(PL7、PL20 皆判 A/改;`reserveMsOf` 之訊息不在 R5 字面綁定內;自有套件不做舊版相容、破壞性變更由下游連帶修正)才改為全做。判準:先查該項是否受 R5 字面值綁定,不是則照審計表做,並把下游受影響測試列入報告,不替下游代修。
- **訊息字面是否受下游釘住,以 Grep 四個下游套件之測試判定,不憑記憶**:`本行程已持有此鎖（`(R5 字面,不改)與 `name: /主鍵策略/`(`keyOf` 訊息須保留該詞)被 capture／summarize 測試釘住;`reserveMsOf` 之舊訊息(含回顯傳入值、`'900000'` 與 `Infinity` 視為不合法)被 summarize／relate 測試釘住,改它即下游轉紅(已列入報告)。
- **`isPidAlive` 與原自寫 `pidAlive` 並非同向**:原版只有 `EPERM` 判活、其餘錯誤(含 `EACCES`)判死,wsemi 版只有 `ESRCH` 判死。「無法判定」由判死改為判活,是語意改變,不是等價替換;須實測(以 `process.kill` 替身丟 `EACCES`)並於 R5 與破壞性變更紀錄載明。測試以替身而不真殺行程。
- **「修前紅」用複本樹而非 git 還原**:把改前之 `src/` 複製到 `./tmp/<案>/pre-tree/src/`,新測試複製到 `pre-tree/test/`(`../src/` 即解析到改前碼,`node_modules` 靠往上層解析不需連結),於專案根執行 `npx mocha --no-parallel tmp/<案>/pre-tree/test/<檔>`。測試改過就須重新複製再跑,否則證據是舊測試之結果。測試只經公開面取用,才能原樣對修前碼重跑。
- **資料驅動之站點表須有「站數守門案」**:`unit-numeric-settings` 以 `SITES.length` 釘住站數並與規則帳本 R9 對照;新增站點只加一列。每站 × 11 類輸入(未給、有效、數字字串、0、負數、小數、`Infinity`、`NaN`、`'0x10'`、逾上限、非數字)皆須有期望值,小數型(毫秒可為小數)以 `by` 覆寫。
- **規則帳本之盤點計數須於每次改碼後重跑**:本輪曾兩次記錯計數(R11 之「10」實為 16 處、其中程式碼 8 處;數值設定站點 20 處於改 `budget.mjs` 後變 25 處)。指令:`Grep "readNum\(|defNum\(|needNum\(" src` 排除 `numSetting.mjs`;殘餘判讀式之 Grep 見 R9。
- **ESLint 使用**:設定嚴格(`quotes` single、`brace-style` stroustrup、不收 `new Number()`/`new String()`);以 `npx eslint "src/**/*.mjs" "test/**/*.mjs"` 逐檔 glob,**目錄參數會失敗**;刻意用包裝物件之測試以 `Object('raw')`、`Object(5)` 取代 `new String`／`new Number`。`test/unit-fetch-runner.test.mjs`、`test/unit-pipeline.test.mjs` 本就有既存之 lint 錯誤(未動)。
- **全套變異(mutcheck)之流程**:開跑前 `--dry` 取變異數與預估(本輪 425 個、約 85 分);背景執行並明給 `timeout`;開跑後**不得動 `src/` 與測試**(變異是原地改檔);要中止用 `TaskStop` 再 `mutcheck --restore <out>`,並以 hash 對 `orig/` 回驗;改了程式再跑須用新的 `--out`。存活者逐一處置:補案後以 `--rerun <out> --ids …` 重驗須轉紅,或以可重跑之證據判等價。
- **`quiet-run --lock` 會自動回收持有者已結束之殘留鎖**(中止之變異批次留下者),不要手動刪鎖目錄。
- **「`opt === null` 不洩 `TypeError`」之測試輸入須走到讀 `opt` 之分支**:`normalizeContent` 對 `{ text }`(`ok` 缺)走早退分支、不讀 `opt`,該案對修前碼亦為綠,守衛之變異便殺不掉;改用 `{ ok: true, text }` 後修前紅。凡「對修前碼應紅」之案,逐案於修前複本樹確認真的紅,再開變異;開跑變異後才發現須改測試,就得停批次、`--restore`、換 `--out` 重跑(多耗一輪)。
- **變異之逾時與存活之處置**:全套變異中「逾時」多為變異使某些既有案懸置(拋錯後鎖或計時器未收),整體超過單項時限而非「無案可殺」;以 `--rerun <首輪夾> --out <新夾> --ids … --bail --test-timeout 30000` 重跑,第一個懸置案於測試逾時後即判殺,18 項逾時全數轉被殺(9 分餘)。存活之等價判定要有可重跑之差分:複製 `src` 兩份、對變異版只改該行一處,以同一輸入格(含 `undefined`、`null`、小數、字串、包裝物件、`Infinity`)比對輸出與拋出之訊息,並附對照組(非等價變異須測得差異)證明工具有鑑別力。常見之等價形狀:只比較 `> 0` 之預設值 0 與 -1、早回之後不可達之預設引數、`chkPath(v, name)` 之 `name` 只進被丟棄之訊息、刪掉等於預設之選項(`use: 'safe'`)或 falsy 之旗標(`int: false`)。典型之「真缺口」:選項物件之屬性(`writable`、`configurable`)、訊息內之名稱(`pipeline[${name}]`)、`join(', ')` 之分隔、回調之第 2、3 引數、`1` 這類邊界值之預設——此類須補案。
