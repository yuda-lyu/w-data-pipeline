# 規則帳本:執行殼、執行鎖與日誌

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

## R5 預設實作(執行鎖／截止／預算／日誌)之行為與契約以執行殼原始碼為準,不改語意(Gitea #39)

**規則**:`src/lock/`、`src/budget/`、`src/log/` 四組件(自執行殼 `core/lock.mjs`、`core/deadline.mjs`、`core/budget.mjs`、`core/ops/logger.mjs` 移入)為 `spec.lock`／`spec.deadlineMs`／ctx 時間預算消費／`spec.log` 之**可選預設實作**(外部仍可注入自有實作,`definePipeline` 介面不變)。下列為**契約**,改動須連動消費端(4 個下游套件之巡檢與日誌解析、`略過本輪` 字樣比對),不得單方改字:

| 契約 | 內容 | 位置 |
|---|---|---|
| 常數 | 預設陳舊期限 3600000(2026-12-22 起其值定於 `src/util/numSetting.mjs` 之 `staleMs` 種類,數值不變,見 R9)、持鎖者宣告上限 7 天、空鎖檔寬限 2000ms、取鎖至多兩回合;短暫占用之同步重試(2026-12-24 增):取鎖與判定之每一步(建立、讀取、清除殘留)`RETRY_TAKE` 至多 3 次、每次間隔 25ms,釋放 `RETRY_RELEASE` 至多 5 次、每次間隔 40ms;對外文件只寫次數與間隔,不寫實際耗時之上限(受計時精度與整機負載影響;2026-12-29) | `src/lock/executionLock.mjs` |
| 訊息字面 | 「另一個執行中（pid X，已執行 Ns，陳舊期限 N 分（持鎖者宣告））」(含「，鎖時刻在未來（時鐘回撥）」尾綴)、「另一個執行中（鎖檔建立中）」、「本行程已持有此鎖（&lt;file&gt;）：同一行程內不可重複取得」、「另一個執行中（鎖檔於清除後即被他實例取得）」、「另一個執行中（無法讀取鎖檔，系統錯誤碼 X）」「另一個執行中（無法建立鎖檔，系統錯誤碼 X）」「另一個執行中（無法刪除殘留之鎖檔，系統錯誤碼 X）」與釋放之「鎖檔未能刪除（系統錯誤碼 X，&lt;file&gt;）」(後四者 2026-12-24 增) | 同上 `busyMessage`／`acquireLock`／`releaserOf` |
| 狀態名與回傳形狀 | `none／corrupt／dead／stale／held／self`;`{ state, pid, at, ageMs, staleMs, staleMsFrom, alive, clockSkew, self }`,讀不到鎖檔時另帶 `readError`(R6);取鎖 `{ ok, message, release }`,因系統錯誤而判為占用者另帶 `code`;`release()` 回 `{ ok, message }` 而不拋錯(R6) | 同上 |
| 釋放時點 | `runPipeline` 返回之前釋放並等完成;有逾時而未落定之階段者保留至其落定(R13) | `src/core/definePipeline.mjs` |
| 截止常數 | `DEADLINE_MARGIN_MS` 360000、`DEADLINE_FLOOR_MS` 600000;一律取整;回傳恆為 1 以上之安全整數,`limitMin` 逾 150119987579 即拋(2026-12-28;R9) | `src/budget/deadline.mjs` |
| 預算介面 | `budgetOf` 回 `{ expired, remainingMs, shouldStop, capMs, capSeat }`;`capSeat` 之 `budgetMs` 為可列舉 getter(2026-12-22 起 `capMs` 之請求、`capSeat` 之 `budgetMs`、`reserveOf.canStart` 之門檻經 `readNum`,數字字串亦收,見 R9;「非正數與無效值視為無要求」、無截止時 `capMs` 原樣回傳 `ms` 之語意不變);無截止之判斷,`capMs`、`capSeat` 皆看 `remainingMs()` 是否有限,`capSeat` 無截止時回傳原物件(2026-12-28;原只看 `ctx` 有無 `remainingMs` 函數,而 `createContext` 之脈絡恆有該函數、無截止時回 `Infinity`) | `src/budget/budget.mjs` |
| 日誌格式 | 行 `[ISO] LEVEL msg`,LEVEL 字面 `INFO `／`WARN `／`ERROR`(五字元對齊,解析端據此);檔名 `{root}/{day}/{runId}[-{name}].log`;每次執行一檔;open 與建立分離(open 前只輸出 stdout);寫檔失敗吞掉;`log／logWarn／logError` 與 `info／warn／error` 兩套名;`echo` 只有 `false` 關閉(2026-12-28;R19) | `src/log/runLogger.mjs` |

**why**:執行殼混有排程外殼與管線秩序件兩種用途,秩序件依本質歸入本套件;主控裁定行為與契約隨件移動、不改語意(原則:執行秩序只有一份實作)。

**與執行殼原始碼之刻意差異(僅此;2026-12-22 對①③⑤之變更確有語意差異,已於各項與〈破壞性變更紀錄〉載明,其餘皆不改語意)**:①`callerStaleOf` 取 `opt.staleMs` 不再依賴 `lodash-es/get.js`(呼叫端已確認 opt 為物件,等價;不隱性依賴 wsemi 之轉依賴);2026-12-22 起其判讀改經 `defNum(opt.staleMs, 'staleMs', …)`(R9:正整數毫秒,數字字串亦收,未給取預設 3600000,給了而無效即拋;原為 `ispint ? cint : 3600000`,見〈破壞性變更紀錄〉);②`createLogger.cliFail` 之失敗摘要改用 wsemi `execCliFailDetail`(主控裁定;與原 `cliFailDetail` 同契約,細節差異見下);③行程存活判定改用 wsemi `isPidAlive`(2026-12-22,取代本檔自寫之 `pidAlive`;**此項與⑤為本段「皆不改語意」之例外**:原自寫版只有 `EPERM` 判活、其餘錯誤〔含 `EACCES`〕判死,`isPidAlive` 改為只有 `ESRCH` 判死、其餘錯誤皆判活,即「無法判定」由判死〔可能接管仍在執行之持鎖者〕改判活〔保守,不搶鎖〕;無效 pid 仍判死;`ESRCH`、`EPERM` 兩常見情形結果不變,見〈破壞性變更紀錄〉),`inspectLock`／`acquireLock` 對 `file` 以 wsemi `chkPath` 判定(NUL、空字串、非字串即拋;2026-12-28 起帶 `nonBlank: true`,純空白與含純空白之段者亦拋,見 R11),拋出之訊息字面不變(`inspectLock 需要 file（鎖檔路徑字串）`、`acquireLock 需要 file（鎖檔路徑字串）`);④檔頭與 JSDoc 僅改檔名、時鐘說明(`util/clock` → 鴨子型別/wsemi `genClockTZ`)並補 `definePipeline` 用法範例;⑤`opt` 形態檢查由 `isobj` 改 wsemi `isPlainObj`(2026-12-22,規格 V4;`inspectLock`／`acquireLock`／`createRunLogger`／`createLogger` 四處,審計 PL20):陣列、類別實例、`Map` 等原會被讀取其屬性,現於 `createRunLogger`／`createLogger` 視為未給(`{}`),於 `inspectLock`／`acquireLock` 即拋 `invalid opt: must be a readable object`;一般物件與無原型物件(`Object.create(null)`)照讀;R5 訊息字面不變(類別實例形態之 `root`／`dir` 因此視為缺而拋既定訊息),讀鎖檔內容之 `isobj(tok)`(`executionLock.mjs:258`)為判讀檔案資料而非 `opt`,不改。**`execCliFailDetail` 與原 `cliFailDetail` 之細節差異(屬 wsemi 契約;實測 14 類輸入 10 同 4 異,腳本存主控任務夾證據 `pl39-evidence/diff-clifail.mjs`)**:僅在畸形輸入相異——`attempts` 為小數(`1.5`)或負數(`-1`)時原會顯示「，共試 1.5 次」、wsemi 不顯示;`stderr` 非字串(數字、Buffer)時原以 `String(x)` 轉字串顯示、wsemi 視為無.整數(含數字字串 `'3'`)、`0`、`null`／`undefined`／`{}`、多行與超長 stderr 皆相同;`execCli` 實際產出(整數 attempts、字串 stderr)不受影響.

**盤點指令**:`Grep "lodash|from '\.\./util|w-dispatch-ai" src/lock src/budget src/log`(僅 `budget.mjs` 檔頭註解提及 w-dispatch-ai,不得有 import;`from '../util` 之命中只能是 `../util/numSetting.mjs` 恰 3 處〔`budget.mjs`、`deadline.mjs`、`executionLock.mjs`〕、`../util/muteReject.mjs` 恰 2 處〔`budget.mjs`、`runLogger.mjs`;只 import `wsemi/src/pm2resolve.mjs`,用途見 R16〕;`numSetting.mjs` 只 import `wsemi/src/iseint.mjs`、`wsemi/src/isenum.mjs` 與 `../core/errors.mjs`〔錯誤類別檔,只 import wsemi `getErrorMessage`、`isobj`〕,故三組件對外之相依邊界不增);`Grep "^import" src/lock src/budget src/log`(29 處;只允許 `fs`、`path`、`wsemi/src/*`〔`executionLock.mjs` 之同步等待取 wsemi `delay` 之 `useSync`,不自寫〕,另加上述 5 處 `../util`;2026-12-22 前為「不得有 `../util`」)。

**測試**:`test/unit-lock.test.mjs`(執行殼 `unit-lock` 14 案＋`unit-util:24-75` 4 案,逐字移植,含 8 子行程取鎖與崩潰殘留接管)、`test/unit-budget.test.mjs`(原檔實有 6 個 `it`,派工單／建議檔稱 7 案,以原檔為準)、`test/unit-deadline.test.mjs`(5 案)、`test/unit-run-logger.test.mjs`(`unit-runner:80,100`＋`unit-check-ops:34,39` 共 4 案,另補 4 案:寫檔失敗吞掉、echo 與五字元對齊、兩套方法名同一函數、clock 鴨子型別)、`test/unit-default-impl.test.mjs`(整合 9 案);`it` 標題前綴 `[原檔簡名:行號]` 標原檔行號,`[新增]` 為原測試未覆蓋者。指令 `npx mocha --no-parallel test/unit-lock.test.mjs test/unit-budget.test.mjs test/unit-deadline.test.mjs test/unit-run-logger.test.mjs test/unit-default-impl.test.mjs --timeout 180000`(經 `quiet-run --lock`)。變異證明 26 個全數轉紅(腳本模式見經驗檔)。

## R6 執行鎖登記表 `HELD` 為模組級單一份;主入口與深層路徑須為同一引用

**規則**:`src/lock/executionLock.mjs` 內 `HELD`(`Map`)只有一份,`acquireLock`／`inspectLock` 同檔共用;`src/WDataPipeline.mjs` 之 `acquireLock`／`inspectLock` 屬性與深層路徑之具名匯出為**同一函數引用**(不得包裝、複製)。同一行程內取用同一把鎖者須用同一份本模組,兩份實作各有自己的登記表,混用會互判殘留而接管(兩條管線同時寫同一個資料庫)。

**讀不到鎖檔不得接管(2026-12-24)**:`inspectLock` 讀取鎖檔(`statSync`、`readFileSync`)之錯誤,只有 `ENOENT` 當成無鎖;其餘(`EBUSY`、`EPERM`、`EACCES`、`EMFILE`、`EISDIR` 等)先同步重試(R5 之 `RETRY_TAKE`),仍讀不到者一律回 `held` 並帶 `readError`,`acquireLock` 回 `ok:false` 與 `code`,不刪檔。why:讀不到不等於壞檔,當成 `corrupt` 會刪掉仍在執行者之鎖;防毒、備份、索引開檔之占用多在數十毫秒內結束,不重試則整輪白白略過。讀得到而內容壞掉者仍為 `corrupt`、可接管。

**本行程登記優先(2026-12-24)**:`acquireLock` 先查 `HELD`,本行程未釋放者一律回「本行程已持有此鎖」,不看鎖檔是否還在。why:本行程逾期而被他行程接管並釋放後鎖檔已不存在,但本行程之工作可能仍在執行。故此時以人工刪除鎖檔無效,須重啟該行程(README 已寫明)。

**同一把鎖之他種寫法(2027-01-01)**:以兩道判定認出.①鍵(`keyOf`):鎖檔所在資料夾之實際位置(wsemi `fsRealPath`)接上檔名,Windows 再經 wsemi `foldFileName`;供鎖檔已不存在時使用.②鎖檔仍在者,內容之 pid 為本行程而 nonce 在 `HELD` 之值內即為 `self`,不看鍵,故硬連結等鍵不同者亦認得;`acquireLock` 遇 `self` 回「本行程已持有此鎖」而不刪檔.why:原以整串轉小寫為鍵且以鍵查 nonce,`Σ` 依位置轉成不同之小寫,經目錄連結者字面不同,皆被判為前世殘留而接管,同一行程內兩個呼叫者同時執行.已知界限:`foldFileName` 視為同一檔而磁碟為兩檔之少數字元(如 `ß` 與 `ẞ`),兩把鎖會互斥(偏向拒絕).盤點:`Grep "HELD\." src/lock`(4 行:`values`、`delete`、`has`、`set` 各 1);`Grep "unlinkSync" src/lock` 中清除殘留者只在 `corrupt`、`dead`、`stale`.測試:`unit-lock` 之〔lock:同一把之他種寫法〕5 案.

**`none` 不刪檔(2026-12-24)**:只有 `corrupt`、`dead`、`stale` 才刪檔後重建;判定為 `none` 者直接再以 `'wx'` 建立。why:建立遇 `EEXIST` 後判為 `none`,表示持鎖者剛正常釋放,此刻若有鎖檔必為第三者新建。

**刪不掉殘留之鎖檔(2026-12-24)**:清除 `corrupt`、`dead`、`stale` 之鎖檔得 `EBUSY`、`EPERM`、`EACCES` 者以 `RETRY_TAKE` 重試,仍刪不掉即判為占用(`ok:false` 帶 `code`),不拋錯;`ENOENT` 為已被他人移除,照常再建立一次;其他錯誤拋出。why:讀得到而刪不掉與讀不到、建不出來同為暫時占用,拋錯會使管道記為取鎖失敗。
**每次重試都重新判定鎖檔,判定與刪除在同一個 `retrySync` 之內**:等待期間他行程可能已清除殘留並取得鎖,沿用等待前之判定會刪掉它的鎖檔而兩者並行。**同一步驟只有一份重試(2026-12-29)**:清除步驟內之讀取用不重試之 `readLock`,判定用 `judgeLock`,不呼叫自帶重試之 `inspectLock`;兩層重試相疊時,讀取與刪除輪流失敗者最多等 12 次(實測 479 毫秒),超過文件所載之上限。最後一次失敗於讀取者(`reading` 為真)回「無法讀取鎖檔」,於刪除者回「無法刪除殘留之鎖檔」,接管之條件不變。盤點:傳給 `retrySync` 之函數內不得再有 `retrySync` 或 `inspectLock`(`Grep "inspectLock\(" src/lock`,程式碼只有定義 1 處)。只在第一回合清除:清除後又遇既有鎖檔者為他人新建,不再刪。

**已知限制:同時接管同一把殘留之鎖可能重疊(2026-12-24 實測)**:判定與刪除仍為兩步,兩個行程同時接管同一把殘留或陳舊之鎖時,後刪者可能刪到先取得者剛建立之鎖,兩者皆得 `ok:true`。發生率:殘留之鎖存在而多個行程於數毫秒內同時起跑者,4 個行程為 45／581 次,2 個行程約 6／40 次;前一持鎖者正常釋放而無殘留者為 0。本套件不改:跨行程之互斥將由共用模組統一處理。使用端須避免前次異常中止後由多個行程同時起跑。

**建不出鎖檔(2026-12-24)**:`EPERM`、`EBUSY`、`EACCES` 先重試;仍失敗而鎖檔存在或無法判定者視為占用(`ok:false` 帶 `code`),確定不存在者(資料夾不可寫)拋原錯誤。其他錯誤碼直接拋出。

**釋放之結果(2026-12-24)**:`release()` 回 `{ ok, message }` 而不拋錯(釋放常寫在 `finally`,拋錯會蓋掉原錯誤)。已刪除、鎖檔已不存在、已非自己之鎖、壞檔者 `ok:true`;占用者重試後仍刪不掉或遇其他系統錯誤者 `ok:false`。不論成敗都清除登記(占用解除後,本行程下一輪可把殘留之鎖判為 `dead` 而接管;仍被占用者取鎖得 `ok:false` 帶 `code`);重複呼叫者第 2 次起不動檔案。管道對 `ok:false` 與拋錯同樣記 warn,且不記「執行鎖已釋放」;未回傳者(自訂之鎖)視為成功。**錯誤碼寫在鎖檔路徑之前**:管道把訊息截為 200 字,路徑很長時錯誤碼在後者會被截掉。

**系統錯誤須看得見(2026-12-24)**:取鎖失敗帶 `code` 者,管道以 `error`(非 `warn`)記「略過本輪」,並填 `report.lockCode`(其他情形為空字串);每輪皆然者不會自行恢復。

**建立後寫不進內容者,清除本次所建之鎖檔再拋原錯誤(2026-12-28)**:`'wx'` 建立成功後之寫入與關檔集中於 `writeToken`。寫入失敗(磁碟已滿、I/O 錯誤)時檔案為空,留著會使下一次取鎖於空檔寬限內得到「鎖檔建立中」,看不出是自己留下的。
- **只刪自己所建者**:空檔沒有 nonce 可核對,故於關檔之前比對 fd 與路徑上之檔之 `dev`、`ino`(以 bigint 讀取;檔案開著時識別不會被新檔重用),相同才刪;路徑上已是他人之鎖檔、或檔案系統不給識別(`ino` 為 0)者不動,由空檔寬限接手。每次重試都重新核對,核對與刪除在同一個 `retrySync` 之內。
- **清除失敗不蓋過原錯誤**:清除、關檔之錯誤吞掉,拋出者恆為寫入之原錯誤。
- **關檔失敗**:內容可能已寫入,改依 nonce 核對(同 `releaserOf`)後刪除,再拋關檔之錯誤。
- 兩種情形皆不登記於 `HELD`,同一行程可立即再取。
- 不處理寫入位元組數不足:內容約 100 位元組,一次寫入不會只寫一半;真發生者檔案為壞檔,逾寬限即可接管。

盤點:`Grep "openSync|writeSync|closeSync|unlinkSync" src/lock`(程式碼 7 處:建立 1、寫入 1、關檔 2、刪除 3〔`releaserOf`、`dropCreated`、清除殘留〕;刪除之前皆須有同一重試單位內之核對)。

盤點:`Grep "ENOENT" src/lock`(程式碼 4 處、JSDoc 1 處,全在 `executionLock.mjs`):`isAbsent`(156;確定不存在與無法判定之分界)、`readLock`(229;不存在者回 `null`,判為 `none`,其餘拋出由呼叫端重試)、`releaserOf`(315;不存在視為已釋放)、接管前之刪檔(479;已被他人移除即續行)。`Grep "retrySync\(" src/lock`(6 處:定義 1、呼叫 5,依序為讀取、釋放、清除本次所建、建立、清除殘留)。新增命中須說明不存在與讀不到各如何處置。

**主入口形狀**:`WDataPipeline.mjs` 維持**只有預設匯出物件**(新增之 11 個名稱為該物件之屬性),**不加** ESM 具名 `export { … }`——實驗證實(腳本存主控任務夾證據 `pl39-evidence/build2.mjs`)主入口同時有 default 與具名匯出時,rollup UMD 之 `require('w-data-pipeline')` 變成 `{ default, acquireLock, … }`,`require(...).definePipeline` 為 `undefined`,破壞既有消費方式。要具名匯入者走深層路徑(`w-data-pipeline/src/lock/executionLock.mjs` 等)。

**盤點指令**:`Grep "new Map\(" src/lock`(恰 1 處);`Grep "^export" src/WDataPipeline.mjs`(恰 `export default`)。

**測試**:`test/unit-default-impl.test.mjs`「單一實作」區塊(11 名稱同一引用;經主入口取得之鎖,深層路徑之 `inspectLock`／`acquireLock` 亦判 `self`／拒絕)；變異 M02、M26 轉紅。登記優先與 `none` 不刪檔:`test/unit-lock.test.mjs` 之 `[lock:…]`。系統錯誤:`test/unit-lock-unreadable.test.mjs`(讀取以真實存活子行程持鎖,對兩個讀取函數各注入 4 種錯誤碼;`[create:…]` 建檔、`[clear:…]` 清除殘留〔三種錯誤碼、等待期間易主、已被他人移除、只清除一次、釋放失敗後再取鎖、讀取與刪除輪流失敗、一直讀不到〕、`[release:…]` 釋放、`[pipe:…]` 管道之日誌與 `lockCode`、`[write:…]` 與 `[close:…]` 建立後寫入或關檔失敗〔清除、接管後失敗、檔案已換、識別不明、清除失敗、描述子已失效〕;持續失敗、短暫失敗後恢復兩種情形皆有,另含真占用檔案之案,該類案僅於 Windows 執行)。

## R7 預設實作之相依邊界

**規則**:①不依賴 w-dispatch-ai(`capSeat` 只對席位物件做鴨子型別淺拷貝與 getter 定義);②`createLogger` 之 `clock` 為鴨子型別,只呼叫 `stamp8()` 與 `iso8`,不 import 任何時鐘實作(測試用 wsemi `genClockTZ` 產生);③`cliFail` 之失敗摘要委派 wsemi `execCliFailDetail`(`wsemi >= 1.9.39`),本套件不內嵌副本;④不 import `lodash-es`(用 wsemi 既有函數與原生語法);另 `lock`／`budget` 之數值設定判讀經包內件 `src/util/numSetting.mjs`(R9;其相依只有 wsemi `iseint`／`isenum` 與只 import wsemi 之 `core/errors.mjs`,不改變 R5 所列之對外相依邊界);⑤`oneline`(`src/util/oneline.mjs`)之壓平與截斷委派 wsemi `strOneline`,本套件只負責把非字串轉成字串與 `n` 之預設值,見 R8。

**測試**:`unit-run-logger` 之 `[新增] clock 為鴨子型別` 案;盤點指令見 R5。

## R13 逾時而未落定之階段:登記、通知,執行鎖保留至其落定(2026-12-24)

**規則**:
1. **判定**以「`run` 之 Promise 是否已落定」為準,不看錯誤代碼是否為 `TIMEOUT`(使用端函數自己也可能拋出同代碼之錯誤)。
2. **登記**:未落定者以 `track` 登記,並經 `ctx.__track` 往上登記至每一層父管道,名稱以 `/` 串接(`in/slow`)。移除登記用 `pm.then(off, off)`,不用 `finally`(階段晚到之 reject 會成為未處理之 rejection)。
3. **通知**:每段一個 `AbortController`,逾時當下先登記再中止其 `signal`。一般段另轉接 `ctx.signal`;`always` 段不轉接(外部中止後才輪到收尾段,轉接之 `signal` 一開始就是中止狀態)。子管道之 `ctx.signal` 為「父層給的 `signal`」與「父脈絡之 `signal`」任一中止即中止。`ctx.signal` 不是 `AbortSignal`(自製之 `{ aborted }`)者不轉接亦不合併,沿用該物件,故收不到父層之逾時通知(README 與 JSDoc 註明請給真正之 `AbortSignal`)。
   **轉接一律用 `relayAbort`,不用 `AbortSignal.any`**:外部之 `signal` 常與行程同壽命,掛在其上之監聽器不移除則每輪累積。`relayAbort` 傳遞同一 `reason`、來源已中止者立即中止,並回傳移除函數;移除時點為——階段層:`run` 落定、同步拋錯,或逾時而已中止之後(永不落定者亦不留監聽器);管道層:本層工作(含已逾時而未落定者)全部落定之後,未落定者須靠它得知外部中止。
4. **結算與釋放**:結算 `report.unsettled` 之前,登記不為空者先以 `setImmediate` 讓出一次事件迴圈(照 `signal` 收工者之 reject 要經數層 Promise 才到得了登記;不讓出則已收工者仍列為未落定,多扣一輪鎖。這不是等待寬限,登記為空者不讓出)。沒有未落定者於返回之前釋放並等完成;有者先記 `error`、再於背景啟動 `releaseWhenSettled`、最後才呼叫 `onEnd`(`onEnd` 永不完成或日誌實作拋錯時,鎖仍會釋放,且恰啟動一次),`runPipeline` 照常返回。背景等「登記已空」才釋放(`waitSettled`;每等到一批須重看登記:父層返回後,子管道內之階段可能才逾時而登記)。日誌 `error`、`info` 各一則,字面見 `definePipeline.mjs:448、310`,釋放失敗者只記 warn(R6);背景工作自身之錯誤不得成為未處理之 rejection。
5. **不設寬限、不自動釋放**:返回前等一段寬限會使整輪超過使用端所定之時限,而寬限要多長沒有依據;工作仍在執行時釋放,等於允許兩輪同時改寫同一份資料。永不落定者使同一行程之後續各輪略過,直到行程重啟,此為刻意之選擇,文件要求使用端回應 `signal` 或自帶時限。

**不保證**:同一輪內之後段(`onError:'continue'` 之後,或 `always` 段)可能與逾時之階段重疊;由使用端以 `signal` 或分開之資料避免。

**站點**:`core/definePipeline.mjs` 之 `relayAbort`(28)、`mergeSignal`(47;於 `execute` 之 `finally` 移除,165-169)、`waitSettled`(67)、`track`(197)、`releaseLock`／`releaseWhenSettled`(290、308)、階段之 `catch` 與 `finally`(402、434)、管道之 `finally`(441-461);`runPipeline` 對單一階段亦傳 `{ signal }`。

**階段失敗之分類 `rec.reason`**(`failReasonOf`,60;只供辨識,判定未落定不看它):逾時為 `timeout`,錯誤之 `name` 為 `AbortError` 者為 `aborted`,其他自帶非空字串 `code` 者取其小寫,其餘 `error`。數字之 `code`(`DOMException`、HTTP 狀態等)不採用。

**盤點指令**:`Grep "pmTimeout\(" src`(2 處:`definePipeline.mjs` 有登記;`attemptFetch.mjs` 為單次抓取之逾時,以 `signal` 通知抓取器,不持有鎖,不登記);`Grep "AbortSignal\.any" src`(程式碼 0 處,只有 `relayAbort` 之 JSDoc 1 處);`Grep "relayAbort\(" src`(4 處、3 行:定義 1、呼叫 3,其前皆有 `isAbortSignal` 判定,回傳之移除函數皆有呼叫)。

**測試**:`test/unit-timeout-lock.test.mjs`(以手動完成之 Promise 控制逾時階段,以 `release` 被呼叫或日誌為訊號;`[coop:…]` 照 `signal` 收工之各種寫法、`[listener:…]` 監聽器之計數)、`test/unit-stage-policy.test.mjs`(`[reason:…]`)。

## R14 階段政策欄位單一檢查 `getPolicy`(2026-12-24)

**規則**:`onError`、`always`、`when`、`summary` 只由 `core/defineStage.mjs` 之 `getPolicy(spec, where)` 檢查(包內使用,不由主入口匯出),`defineStage` 以 `stage[<名>]`、`definePipeline` 以 `pipeline[<名>]` 呼叫。未給(`undefined`、`null`)取預設,給了而無效即拋,不退回預設:`onError` 打錯字而靜默成 `'abort'`、`always: 'false'` 而當成 `true`,都要到出事時才看得出來。`summary` 執行時拋錯只記 warn(摘要只供日誌,不得使已完成之階段變成失敗);可為非同步,不受 `timeoutMs` 限制(永不完成者整輪停在該段,由使用端自負時限,JSDoc 與 README 已註明)。

**盤點指令**:`Grep "getPolicy\(" src`(3 處:定義 1、呼叫 2);`Grep "spec\.(onError|always|when|summary)" src`(12 處:程式碼 4 處全在 `getPolicy` 內,JSDoc 之 `@param` 8 處為 `defineStage`、`definePipeline` 各 4;程式碼多於 4 處即為繞過 `getPolicy` 之直接讀取)。

**測試**:`test/unit-stage-policy.test.mjs`(`[policy:…]`、`[summary:…]`)。

## R22 記錄器之失敗不影響進行中之工作(2026-12-29;2026-12-31 回傳值一律不交回)

**規則**:
1. 使用端之記錄器一律經 `util/logger.mjs` 之 `normalizeLogger` 取用;各方法拋錯、或回傳之 Promise 被拒者,皆不外流.引數與 `this` 原樣.站點各自不再包 `try`.
2. **各方法恆回傳 `undefined`**,使用端之方法回傳什麼都不交回.why:只把被拒之 Promise 標記為已處理而仍交回者,階段寫 `await ctx.log.info(…)` 即隨之失敗;只於被拒時改值則須把回傳換成另一個 Promise,同步與非同步之記錄器得到不同形狀.盤點(2026-12-31):`src` 與四個下游套件之 `src` 共 421 處呼叫,沒有一處使用回傳值.
3. **印不印得出東西,看方法是否為補上之空操作**(`isSilent`,內部件),不看 `opt.log` 有無該方法:`ctx.log` 為已正規化者,四個方法恆在.補上之空操作全模組只有一個;再正規化時原樣保留,故經幾層都認得出來.

**依據**:記錄為附加之通知,不承擔成敗.記錄常寫在 `catch` 與 `finally` 內,外流者會蓋掉原錯誤,或使其後之集合不關閉、執行鎖不釋放.

**盤點指令**:`Grep "normalizeLogger\(" src`(呼叫 6 處:`definePipeline.mjs` 2、`createSeenStore.mjs`、`openCollection.mjs`、`runListFetch.mjs`、`runDetailFetch.mjs` 各 1);`Grep "opt\.log\.|spec\.log\." src`(0 處:不直接呼叫使用端之記錄器);`Grep "isSilent\(" src`(2 處:`normalizeLogger` 內與 `runListFetch.mjs`).

**測試**:`test/unit-logger-throw.test.mjs`(日誌四種 × 接日誌之各入口;新增入口即加一列).

## R23 留到之後才用之相對路徑,於呼叫當時定案(2027-01-01)

**規則**:
1. 使用端所給之檔案或資料夾路徑,凡留到其後之方法、回呼或任何等待之後才存取者,檢測通過後隨即以 wsemi `fsGetAbsPath` 轉為絕對路徑,其後一律以此存取.須先檢測再轉:空字串會轉成工作目錄.
2. 回傳值、日誌與錯誤訊息維持使用端所給之寫法,不換成絕對路徑.
3. 交給注入之 WOrm 者照所給之寫法(他後端之 `path` 不一定是資料夾);只有工作目錄已切換、原寫法已指到他處時才改給絕對路徑.帶協定之連線字串恆不轉.
4. `..` 之處置:Windows 以 `path.resolve` 轉換(會消去 `..`,與系統解析路徑之方式相同);其他平台只在前面接上工作目錄,不消去 `..`(前一段為連結時,消去後會指到別處).

**why**:工作目錄為整個行程共用,使用端或他套件於執行途中切換時,鎖檔留著而 `release()` 回報成功,日誌寫進他處之同名資料夾,自檢於他處另開一個資料庫,皆沒有訊息.

**盤點指令**:`Grep "fsGetAbsPath\(" src` 命中 3 處(下表前三列).站點全集為各對外函數所收之路徑:

| 站點 | 何時存取 | 狀態 |
|---|---|---|
| `executionLock.mjs` `releaserOf` 之 `file` | `release()` | 已套 |
| `runLogger.mjs` `createRunLogger` 之 `root`(`createLogger` 之 `dir` 亦經此) | `open` 與各行 | 已套 |
| `openCollection.mjs` 之 `path` | `replace` 首次自檢 | 已套(自檢之位置與其失敗之共用範圍皆以絕對路徑比對;`createSeenStore`、`withCollections` 經此) |
| `executionLock.mjs` `acquireLock`、`inspectLock` 之 `file` | 呼叫當下,全程同步 | 不適用;登記表之鍵原即為 `path.resolve` |

**測試**:`test/unit-path-at-call.test.mjs`(切換工作目錄者以子行程 `test/tools/chdirCase.mjs` 執行).

## R18 日誌檔名之各段須為單一檔名片段(2026-12-24)

**規則**:`log/runLogger.mjs` 之 `open(runId, day?, name?)` 與 `createLogger(name)` 所收之名稱,於建資料夾之前以 `assertSegment`(wsemi `chkPath(v, name, { segment: true, nonBlank: true })`;純空白者 2026-12-28 起亦拒,R11)檢查,不合即拋 `invalid <名稱>: must be …`,不改變現行日誌檔;`day`、`name` 為 `undefined`、`null`、空字串者視為未給。why:`'../../x'` 會寫出日期夾之外;`'job:1'` 於 Windows 寫進替代資料流而檔案大小為 0。

**盤點指令**:`Grep "path\.join\(" src/log`(2 處,其各引數除根目錄外皆已經 `assertSegment`)。

**測試**:`test/unit-log-name.test.mjs`。
