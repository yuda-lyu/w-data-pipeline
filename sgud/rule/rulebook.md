# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

## R1 集合層寫入必檢查逐筆結果(fail-closed)

**規則**:`src/dedup/openCollection.mjs` 內,凡呼叫傳入 WOrm 之寫入函數(`save`/`del`/`insert`),其回傳之逐筆結果必須被檢查並據以判定成敗,不得丟棄.WOrm(w-orm-lmdb)對單筆失敗不 reject,而以 `{ ok:0, err }` 回報,「由呼叫端逐筆檢查」;集合層即是該呼叫端.w-orm 系列規定 `ok` 僅 `1`/`0`,故**只認 `ok === 1` 為成功**(結果缺漏、`ok` 為其他任何值皆視為失敗),失敗一律拋錯,訊息帶 `cl`、`id` 與 `err`;集合層不把記錄內容放進訊息,但 `err` 為儲存層原文、原樣轉出(編碼錯誤可能引述欄位值,本層無從過濾,文件已如實寫明).

**why**:丟棄逐筆結果 = fail-open,寫入失敗呼叫端完全不知(建議書第 2 項;下游 94 處呼叫 `patch`).

**站點全集與判準**(盤點指令:`Grep "wo\.(save|del|insert)\(" src/dedup/openCollection.mjs`):

| 站點 | 判準 | 狀態 |
|---|---|---|
| `patch` → `wo.save` | 已檢查逐筆結果,`ok:0` 拋錯 | 已套 |
| `replace` → `wo.save(…,{merge:false})` | 已檢查逐筆結果,`ok:0` 拋錯 | 已套 |
| `del` → `wo.del` | 已檢查逐筆結果,`ok:0` 拋錯;回傳 `nDeleted === 1` | 已套 |
| `insertNew` → `wo.insert(…,{returnList:true})` | 以 `lt[i]?.nInserted === 1` 反推新增,`ok:0`/缺項被計為重複(dup) | **未套,待裁示**(w-orm-lmdb 之 insert 錯誤皆整批 reject,逐筆恆 ok:1,故現行後端下不發生;換成他後端才有風險;不在本次範圍) |
| `count` → `wo.select` | 非陣列回 0(掩蓋異常) | **未套,待裁示**(讀取路徑,非逐筆寫入結果) |
| `close` → `wo.close` | 吞錯 | 刻意不套(註解已述「關閉失敗不影響已寫入資料」) |
| `probeMergeFalse` → `pw.save`(種入/覆寫) | 已以 `assertSaved` 檢查,失敗視為自檢未完成(拋錯、不快取) | 已套 |
| `probeMergeFalse` → `pw.del`/`pw.close`(清理) | 吞錯 | 刻意不套(殘留只在保留集合 `__wdp_probe__`,不影響業務集合,下次自檢用新 id;不因清理失敗推翻已得判定;不遮蔽主錯誤) |

**待裁示(外審提出、既有行為或上游限制,本次未改)**:①`del` 不 trim id,與 `get`/`patch`/`replace`/`insertNew` 之 trim 不一致,`del(undefined)` 會刪字面鍵 `"undefined"`(舊版即如此;建議統一走 `assertId`,屬相容性變更);②`replace(null/undefined)` 拋 `TypeError` 而非 `ContractError`(舊版即如此);③`patch(id, fields)` 未檢查 `fields` 型別(舊版即如此);④整批 reject(如已 close)之錯誤原樣外拋,不帶 `cl`/`id`(逐筆失敗才帶);⑤w-orm-lmdb 1.0.41 之 `del` 先讀存在再刪、非同一交易,併發刪同一 id 可能多個回 `nDeleted:1`(上游,已於 JSDoc/README 載明限制);⑥`insertNew`/`count` 見上表.

**測試**:`test/unit-open-collection.test.mjs`(R1 區塊);指令 `npx mocha --no-parallel test/unit-open-collection.test.mjs --timeout 180000`.

## R2 `replace` 須單一寫交易、不經刪除

**規則**:`replace(rec)` 必須以 `wo.save([{ ...rec, id }], { merge: false })` 於 WOrm 同一寫交易內整筆覆寫(舊記錄不在新記錄之鍵不保留、陣列整筆替換);不得出現「先 `del` 再 `insert`」兩步寫入.

**why**:兩步之間無交易 —— ①刪後插前失敗 → 原記錄消失;②刪後插前他者插入同 id → 本次寫入無聲遺失(建議書第 1 項).

**盤點指令**:`Grep "wo\.del|wo\.insert\(" src/dedup/openCollection.mjs` —— `replace` 函數體內不得出現 `wo.del`/`wo.insert`;`wo.del` 只允許出現在 `del`(及探針清理)內.

## R3 `replace` 須在確認 WOrm 支援 `merge:false` 後才寫入(不得靜默降級)

**規則**:`merge:false` 為 w-orm-lmdb >= 1.0.41 之選項.WOrm 由呼叫端傳入,若為舊版或他後端,選項會被忽略而當成深合併,舊鍵殘留且無任何錯誤.故 `replace` 在對真實集合寫入**之前**,須對該 WOrm 建構函數做一次性自檢(同 path/db 之隔離探針集合,不碰真實集合之任何記錄):先存 `{id,keep,drop,arr:[1,2,3],nest:{a:1,b:1}}`,再以 `{merge:false}` 存 `{id,keep,arr:[9],nest:{a:2}}`,讀回須恰為後者(頂層刪鍵、陣列整筆替換、巢狀物件刪鍵三者皆驗),否則判為不支援.不支援者拋 `ContractError`,訊息含「w-orm-lmdb >= 1.0.41」,真實集合不被改動.判定結果以 WOrm 建構函數為鍵快取(WeakMap).**判定分兩種**:讀回記錄存在且 id 相符而內容不符 → 確定不支援(終態、快取);查無探針記錄或 id 不符、種入/覆寫 `ok` 非 1、探針實例建不起來 → 無法判定(一般 `Error`、不快取、下次重試).`__wdp_probe__` 為保留 cl 名,`openCollection` 拒收.

**前提(已文件化,不在支援範圍者)**:支援度視為 WOrm 建構函數之性質,對任何 cl/path/db 一致;會依 cl/path/db 分派到不同後端或版本之工廠,探針結果不能代表業務集合(外審 sol 以此提出,屬設計前提而非可由程式補救;改法需要適配器提供能力宣告或對目標實例原子 replace 原語).

**取捨**:①覆寫後讀回比對鍵集合 —— 偵測時資料已被誤合併,無法滿足「資料不被誤改」,且儲存值為編碼往返結果,鍵集合比對易誤報,故不採為唯一手段;②開集合時自檢 —— `openCollection` 為同步函數無法 await,且不用 `replace` 者不應受牽連,故改為首次 `replace` 時惰性自檢;③探針放同集合(保留 id)—— 會讓真實集合在自檢期間(或行程中斷後)出現非業務記錄,污染 `select`/`count`,故放隔離之探針集合(代價:同 path/db 下多一個空的 `__wdp_probe__` 資料夾;w-orm-lmdb 每個 cl 是獨立 LMDB 環境資料夾 `${url}/${db}/${cl}`).

**測試**補充:`unit-open-collection.test.mjs` 另含:巢狀物件仍深合併之替身判不支援、自檢讀回異常屬無法判定(一般 Error、不快取、恢復後成功)、保留名拒收、同 id 多個 replace 併行(含首次自檢同時進行)之最終值恰為其中一筆完整記錄.變異驗證(`tmp/mutate.mjs`,13 個變異)全數轉紅.

**測試**:同上 R1 測試檔之 R3 區塊(不支援 merge 之替身 WOrm 呼叫 replace 必拋錯、資料不被誤改).

## R4 集合層 find 之說明與 w-orm 系列條件白名單一致(透傳,不另檢核)

**規則**:`src/dedup/openCollection.mjs` 之 `select(find)`、`count(find)` 把 find 原樣交注入之 WOrm,說明須與系列條件白名單一致(dspec〈一之三〉): 欄位等值 `{欄:純量}`、`$eq $ne $gt $gte $lt $lte`(值為純量)、`$in $nin`(值為純量陣列)、文件層 `$and $or`;不給 find(未給、`undefined`、`{}`)為全部;傳了值卻不是條件物件或使用白名單外運算子(`$regex $not $exists` 等)由 WOrm 整批 reject.本層為透傳出口,**不另檢核、不改寫 find**,故不得再稱「mingo 語法」.

**why**:各 w-orm-* 後端已把關白名單(第 33 項批 1),集合層若仍寫「mingo 語法」會讓開發者誤以為 `$regex`、`$not` 等可用;改寫 find 或另設檢核會與後端漂移(方案 §5.2:透傳出口只更新註解).

**盤點指令**:`Grep "mingo|find" src/dedup/openCollection.mjs`(不得有「mingo」;`select`、`count` 各一處說明).

**站點全集與判準**(2026-10-19):`select` 之 JSDoc(已套)、`count` 之 JSDoc(已套);`wo.select(find)` 透傳 2 處(`select`、`count`):刻意不檢核(白名單由 WOrm 把關).

**測試**:無新增(僅註解變更,行為不變);`npm test` 104 案全綠為不變證據.

## R5 預設實作(執行鎖／截止／預算／日誌)之行為與契約以執行殼原始碼為準,不改語意(Gitea #39)

**規則**:`src/lock/`、`src/budget/`、`src/log/` 四組件(自執行殼 `core/lock.mjs`、`core/deadline.mjs`、`core/budget.mjs`、`core/ops/logger.mjs` 移入)為 `spec.lock`／`spec.deadlineMs`／ctx 時間預算消費／`spec.log` 之**可選預設實作**(外部仍可注入自有實作,`definePipeline` 介面不變)。下列為**契約**,改動須連動消費端(4 個下游套件之巡檢與日誌解析、`略過本輪` 字樣比對),不得單方改字:

| 契約 | 內容 | 位置 |
|---|---|---|
| 常數 | 預設陳舊期限 3600000(2026-12-22 起其值定於 `src/util/numSetting.mjs` 之 `staleMs` 種類,數值不變,見 R9)、持鎖者宣告上限 7 天、空鎖檔寬限 2000ms、取鎖至多兩回合 | `src/lock/executionLock.mjs` |
| 訊息字面 | 「另一個執行中（pid X，已執行 Ns，陳舊期限 N 分（持鎖者宣告））」(含「，鎖時刻在未來（時鐘回撥）」尾綴)、「另一個執行中（鎖檔建立中）」、「本行程已持有此鎖（&lt;file&gt;）：同一行程內不可重複取得」、「另一個執行中（鎖檔於清除後即被他實例取得）」 | 同上 `busyMessage`／`acquireLock` |
| 狀態名與回傳形狀 | `none／corrupt／dead／stale／held／self`;`{ state, pid, at, ageMs, staleMs, staleMsFrom, alive, clockSkew, self }`;`{ ok, message, release }` | 同上 |
| 截止常數 | `DEADLINE_MARGIN_MS` 360000、`DEADLINE_FLOOR_MS` 600000;一律取整 | `src/budget/deadline.mjs` |
| 預算介面 | `budgetOf` 回 `{ expired, remainingMs, shouldStop, capMs, capSeat }`;`capSeat` 之 `budgetMs` 為可列舉 getter(2026-12-22 起 `capMs` 之請求、`capSeat` 之 `budgetMs`、`reserveOf.canStart` 之門檻經 `readNum`,數字字串亦收,見 R9;「非正數與無效值視為無要求」、無截止時 `capMs` 原樣回傳 `ms` 之語意不變) | `src/budget/budget.mjs` |
| 日誌格式 | 行 `[ISO] LEVEL msg`,LEVEL 字面 `INFO `／`WARN `／`ERROR`(五字元對齊,解析端據此);檔名 `{root}/{day}/{runId}[-{name}].log`;每次執行一檔;open 與建立分離(open 前只輸出 stdout);寫檔失敗吞掉;`log／logWarn／logError` 與 `info／warn／error` 兩套名 | `src/log/runLogger.mjs` |

**why**:執行殼混有排程外殼與管線秩序件兩種用途,秩序件依本質歸入本套件;主控裁定行為與契約隨件移動、不改語意(原則:執行秩序只有一份實作)。

**與執行殼原始碼之刻意差異(僅此;2026-12-22 對①③⑤之變更確有語意差異,已於各項與〈破壞性變更紀錄〉載明,其餘皆不改語意)**:①`callerStaleOf` 取 `opt.staleMs` 不再依賴 `lodash-es/get.js`(呼叫端已確認 opt 為物件,等價;不隱性依賴 wsemi 之轉依賴);2026-12-22 起其判讀改經 `readNum(opt.staleMs, 'staleMs')`(R9:正整數毫秒,數字字串亦收,未給或無效取預設 3600000;原為 `ispint ? cint : 3600000`,對 `Infinity`、`'0x10'`、逾 4294967295 者之處置因而改變,見〈破壞性變更紀錄〉);②`createLogger.cliFail` 之失敗摘要改用 wsemi `execCliFailDetail`(主控裁定;與原 `cliFailDetail` 同契約,細節差異見下);③行程存活判定改用 wsemi `isPidAlive`(2026-12-22,取代本檔自寫之 `pidAlive`;**此項與⑤為本段「皆不改語意」之例外**:原自寫版只有 `EPERM` 判活、其餘錯誤〔含 `EACCES`〕判死,`isPidAlive` 改為只有 `ESRCH` 判死、其餘錯誤皆判活,即「無法判定」由判死〔可能接管仍在執行之持鎖者〕改判活〔保守,不搶鎖〕;無效 pid 仍判死;`ESRCH`、`EPERM` 兩常見情形結果不變,見〈破壞性變更紀錄〉),`inspectLock`／`acquireLock` 對 `file` 以 wsemi `chkPath` 判定(NUL、空白、非字串即拋),拋出之訊息字面不變(`inspectLock 需要 file（鎖檔路徑字串）`、`acquireLock 需要 file（鎖檔路徑字串）`);④檔頭與 JSDoc 僅改檔名、時鐘說明(`util/clock` → 鴨子型別/wsemi `genClockTZ`)並補 `definePipeline` 用法範例;⑤`opt` 形態檢查由 `isobj` 改 wsemi `isPlainObj`(2026-12-22,規格 V4;`inspectLock`／`acquireLock`／`createRunLogger`／`createLogger` 四處,審計 PL20):陣列、類別實例、`Map` 等原會被讀取其屬性,現視為未給(`{}`);一般物件與無原型物件(`Object.create(null)`)照讀;R5 訊息字面不變(類別實例形態之 `root`／`dir` 因此視為缺而拋既定訊息),讀鎖檔內容之 `isobj(tok)`(`executionLock.mjs:132`)為判讀檔案資料而非 `opt`,不改。**`execCliFailDetail` 與原 `cliFailDetail` 之細節差異(屬 wsemi 契約;實測 14 類輸入 10 同 4 異,腳本存主控任務夾證據 `pl39-evidence/diff-clifail.mjs`)**:僅在畸形輸入相異——`attempts` 為小數(`1.5`)或負數(`-1`)時原會顯示「，共試 1.5 次」、wsemi 不顯示;`stderr` 非字串(數字、Buffer)時原以 `String(x)` 轉字串顯示、wsemi 視為無.整數(含數字字串 `'3'`)、`0`、`null`／`undefined`／`{}`、多行與超長 stderr 皆相同;`execCli` 實際產出(整數 attempts、字串 stderr)不受影響.

**盤點指令**:`Grep "lodash|from '\.\./util|w-dispatch-ai" src/lock src/budget src/log`(僅 `budget.mjs` 檔頭註解提及 w-dispatch-ai,不得有 import;`from '../util` 之命中只能是 `../util/numSetting.mjs`,恰 3 處:`budget.mjs`、`deadline.mjs`、`executionLock.mjs`;`numSetting.mjs` 只 import `wsemi/src/iseint.mjs`、`wsemi/src/isenum.mjs` 與 `../core/errors.mjs`〔無 import 之錯誤類別檔〕,故三組件對外之相依邊界不增);`Grep "^import" src/lock src/budget src/log`(只允許 `fs`、`path`、`wsemi/src/*`,另加上述 3 處 `../util/numSetting.mjs`;2026-12-22 前為「不得有 `../util`」)。

**測試**:`test/unit-lock.test.mjs`(執行殼 `unit-lock` 14 案＋`unit-util:24-75` 4 案,逐字移植,含 8 子行程取鎖與崩潰殘留接管)、`test/unit-budget.test.mjs`(原檔實有 6 個 `it`,派工單／建議檔稱 7 案,以原檔為準)、`test/unit-deadline.test.mjs`(5 案)、`test/unit-run-logger.test.mjs`(`unit-runner:80,100`＋`unit-check-ops:34,39` 共 4 案,另補 4 案:寫檔失敗吞掉、echo 與五字元對齊、兩套方法名同一函數、clock 鴨子型別)、`test/unit-default-impl.test.mjs`(整合 9 案);`it` 標題前綴 `[原檔簡名:行號]` 標原檔行號,`[新增]` 為原測試未覆蓋者。指令 `npx mocha --no-parallel test/unit-lock.test.mjs test/unit-budget.test.mjs test/unit-deadline.test.mjs test/unit-run-logger.test.mjs test/unit-default-impl.test.mjs --timeout 180000`(經 `quiet-run --lock`)。變異證明 26 個全數轉紅(腳本模式見經驗檔)。

## R6 執行鎖登記表 `HELD` 為模組級單一份;主入口與深層路徑須為同一引用

**規則**:`src/lock/executionLock.mjs` 內 `HELD`(`Map`)只有一份,`acquireLock`／`inspectLock` 同檔共用;`src/WDataPipeline.mjs` 之 `acquireLock`／`inspectLock` 屬性與深層路徑之具名匯出為**同一函數引用**(不得包裝、複製)。同一行程內取用同一把鎖者須用同一份本模組,兩份實作各有自己的登記表,混用會互判殘留而接管(兩條管線同時寫同一個資料庫)。

**主入口形狀**:`WDataPipeline.mjs` 維持**只有預設匯出物件**(新增之 11 個名稱為該物件之屬性),**不加** ESM 具名 `export { … }`——實驗證實(腳本存主控任務夾證據 `pl39-evidence/build2.mjs`)主入口同時有 default 與具名匯出時,rollup UMD 之 `require('w-data-pipeline')` 變成 `{ default, acquireLock, … }`,`require(...).definePipeline` 為 `undefined`,破壞既有消費方式。要具名匯入者走深層路徑(`w-data-pipeline/src/lock/executionLock.mjs` 等)。

**盤點指令**:`Grep "new Map\(" src/lock`(恰 1 處);`Grep "^export" src/WDataPipeline.mjs`(恰 `export default`)。

**測試**:`test/unit-default-impl.test.mjs`「單一實作」區塊(11 名稱同一引用;經主入口取得之鎖,深層路徑之 `inspectLock`／`acquireLock` 亦判 `self`／拒絕)；變異 M02、M26 轉紅。

## R7 預設實作之相依邊界

**規則**:①不依賴 w-dispatch-ai(`capSeat` 只對席位物件做鴨子型別淺拷貝與 getter 定義);②`createLogger` 之 `clock` 為鴨子型別,只呼叫 `stamp8()` 與 `iso8`,不 import 任何時鐘實作(測試用 wsemi `genClockTZ` 產生);③`cliFail` 之失敗摘要委派 wsemi `execCliFailDetail`(`wsemi >= 1.9.39`),本套件不內嵌副本;④不 import `lodash-es`(用 wsemi 既有函數與原生語法);另 `lock`／`budget` 之數值設定判讀經包內件 `src/util/numSetting.mjs`(R9;其相依只有 wsemi `iseint`／`isenum` 與無 import 之 `core/errors.mjs`,不改變 R5 所列之對外相依邊界);⑤`oneline` 維持本套件既有版(`src/util/oneline.mjs`),不另引入他套件之實作;其 `n` 之檢查改由本套件自行負責,見 R8。

**測試**:`unit-run-logger` 之 `[新增] clock 為鴨子型別` 案;盤點指令見 R5。

## R8 傳給 wsemi 之值須由本套件自行檢查、轉型,不依賴 wsemi 之寬鬆處置(wsemi 第 221 項第二批第 3 輪,下游先行,2026-11-02 r3pl)

**規則**:wsemi 第 3 輪起,`strTruncate` 之 `maxLen` 為必須參數(以 `iseint` 之 count 判定,未給或非預期即拋錯);`interp1` 之無效 px 元素原位輸出 `{ err }`;`arrGroupByMaxmin`／`arrLookupByMaxmin` 之上下限無效即拋錯。本套件傳給上列函數之值須先自行以 `iseint`／`isenum` 判定、轉型,有效才傳入;無效時照本套件文件所載語意處置,不靠 wsemi 對無效值之寬鬆回傳。`oneline(s, n = 200)`:`iseint(n, { use: 'count' })` 為真才以 `Number(n)` 交給 `strTruncate`,否則回壓平後之整行(JSDoc「非有效值則不截斷」由本函數自行實現)。

**站點全集與判準**(2026-11-02):

| 站點 | wsemi 函數 | 傳入值來源 | 判準 |
|---|---|---|---|
| `src/util/oneline.mjs:22-26`(檢查 23、呼叫 26) | `strTruncate(line, Number(n))` | `line` 為本函數壓平後字串;`n` 為呼叫端參數 | 已套:`iseint` count 判定,有效才轉數字傳入 |
| `oneline` 之呼叫端 `src/core/definePipeline.mjs`(5 處)、`src/fetch/runDetailFetch.mjs`(9 處)、`src/fetch/runListFetch.mjs`(7 處) | — | `n` 皆為字面數字(40／120／200／300／500)或未給 | 不適用(恆有效;行為不變) |
| `interp1`／`arrGroupByMaxmin`／`arrLookupByMaxmin` | — | — | 不適用:`src/` 無呼叫(站點 0) |

**唯一行為差異(r3pl 實測,806 組 s×n 差分 25 組)**:改前 `oneline` 的 `n` 經 wsemi `isp0int`／`cint` 判定,該判定寬鬆到接受 `'0x10'`、`'0b11'`、`new Number(5)`、`new String('5')`(分別截於 16、3、5、5 字);依 `iseint` count 與 JSDoc「非有效值則不截斷」,此 4 種屬無效,現改為不截斷。其餘 58 種 `n`(共 62 種;有效值、`0`、`'200'`、未給、`null`、`-1`、`1.5`、`Infinity`、`'abc'`、`[]`、`{}`、`5n`、`Symbol` 等)新舊輸出逐字相同。全部站內呼叫端皆傳字面數字,不受影響。

**盤點指令**:`Grep "interp1|arrGroupByMaxmin|arrLookupByMaxmin|strTruncate" src`(僅 `src/util/oneline.mjs` 之 import 與 1 處呼叫);`Grep "oneline\(" src`(確認 `n` 皆字面數字);新增對上列 wsemi 函數之呼叫須先補檢查並登記於本表。

**測試**:`test/unit-oneline.test.mjs`(72 案:壓平空白、`n` 有效值 24 種、非有效值 38 種〔含上述 4 種〕、新舊逐字差分、第 3 輪嚴格版替身下不拋錯且無效 `n` 不抵達 `strTruncate`、有效 `n` 以數字型別傳入);輔助 `test/tools/strictWsemi.mjs`(嚴格版替身與載入器)、`test/tools/strictWsemiHooks.mjs`(resolve 鉤子)、`test/tools/legacyOneline.mjs`(改前版與其依賴之寬鬆 `strTruncate`,**自足**:改前 `isp0int`／`cint`／`strleft`／`isestr` 之判定語意內嵌,零 wsemi import)。指令 `npx mocha --no-parallel test/unit-oneline.test.mjs --timeout 180000`(經 `quiet-run --lock`)。修前紅:改前碼 7 案轉紅(5 案為 4 種寬鬆 `n` 與差異案,2 案為嚴格版下拋錯與無效 `n` 抵達 `strTruncate`);變異 15 個全數轉紅(拿掉檢查、回空字串、不轉數字、用途 safe／index／timer、isenum 取代、預設值、trim、壓平、截長 +1、檢查反向、包裝物件解包)。

**改前參考須自足(2026-11-19 補)**:測試中凡以「改前實作」作差分基準者,其語意(含判斷、轉型、截取)須內嵌於 `test/tools/`、不得呼叫現行 wsemi 函數——wsemi 升版(如 1.9.69 之 W-20:判斷函數只收原始值)會使基準之輸出隨之改變,差分即失去「改前」之意義。站點全集與判準(2026-11-19):`test/tools/legacyOneline.mjs`(已套:自足,零 wsemi import);`test/tools/strictWsemi.mjs`(刻意不套:第 3 輪契約替身,非改前參考,其判定即契約本體 `iseint` count,與產品同源);`test/unit-default-impl.test.mjs`、`test/unit-run-logger.test.mjs` 之 `genClockTZ`(不適用:為注入產品之時鐘輸入,非參考實作);`test/unit-identity-dedup.test.mjs`(不適用:參考實作用 node crypto,不呼叫 wsemi)。盤點指令:`Grep "^import .*wsemi" test`(命中 6 處、3 檔:`strictWsemi` 4、`unit-default-impl` 1、`unit-run-logger` 1;`legacyOneline` 0);新增改前參考時,命中 `test/tools/legacy*.mjs` 須為 0。比對指令(內嵌版對真舊版):`npm pack wsemi@1.9.44` 與 `@1.9.68` 解到 `./tmp/`,以改前呼叫鏈(`isestr`／`isp0int`／`cint`／`strleft`)對內嵌版跑 13 種字串 × 756 種 `n`,逐字相同(差異 0)。

## R9 數值設定之判讀集中於一處(`src/util/numSetting.mjs`;2026-12-22)

**規則**:逾時、重試、延遲、併發、截止、保留、字數／筆數上限等「數值設定」之判讀,全套件只有 `src/util/numSetting.mjs` 一份(內部件,**不**由 `WDataPipeline.mjs` 匯出);各站不自寫 `Number.isFinite`／`Number.isInteger`／`Math.max(0, Number(x) || 0)` 之判斷。判讀統一取 wsemi `iseint`／`isenum`:接受十進位數字字串並轉為數字;不收 `'0x10'`、`Infinity`、`NaN`、包裝物件、BigInt;整數類不收小數與負數、計時類不收逾 2147483647 者(Node 對逾者改以 1 毫秒觸發,反而立即逾時)。種類表 `KINDS` 為 `Map`(不用物件字面值,避免查表走到原型鏈,見 R10)。

**兩種處置,由站點性質決定,不由值決定**:①**定義期欄位**(`defineFetcher`／`defineStage`／`definePipeline` 建構時給定者)給了而無效 → `defNum` 拋 `ContractError`,訊息 `invalid <名稱>: must be <種類描述>`(不含傳入值;`reserveMsOf` 為組裝時給定之保留值,同屬此類,惟錯誤類別沿用該函數既有之 `Error`);②**執行期選項**(`runListFetch`／`runDetailFetch`／`mapLimit`／`createContext`／`reserveOf`／`budgetOf` 之 `capMs`／`capSeat`／`canStart`／`deadlineMsOf` 之 `marginMs`／`floorMs`／`acquireLock`／`inspectLock` 等)給了而無效 → `readNum` 視同未給、取預設,於開工前判一次(規格 K3);③**必給參數**(`deadlineMsOf` 之 `limitMin`)未給或無效 → `needNum` 拋(類別 `Error`,與該函數既有類別一致)。三者皆:`undefined`／`null` ＝預設(V5);`0` 之意義由各站定義(逾時、重試、截止為「不限／不重試」),不在此改寫。

**種類表**:`timeoutMs`／`retryDelayMs`(整數 0～2147483647 毫秒)、`retries`(整數 ≥ 0)、`concurrency`(整數 ≥ 1,預設 1)、`deadlineMs`(安全整數 ≥ 0)、`staleMs`(整數 ≥ 1,預設 3600000)、`count`(整數 ≥ 0)、`ms`(非負數,可小數)、`posMs`(正數)、`minutes`(非負數)。

**站點全集與判準**(2026-12-22;判讀前 → 後;「測試案」欄之站點名同 `test/unit-numeric-settings.test.mjs` 之表):

| 站點(`src/` 下) | 設定 | 種類／處置 | 判讀前 | 判讀後 |
|---|---|---|---|---|
| `fetch/defineFetcher.mjs:55` | `timeoutMs` | `timeoutMs`／定義期 | 非負整數否則拋(訊息回顯傳入值);字串、`null` 皆拋;逾 2147483647 放行 | 數字字串收;逾上限、小數、負數、`Infinity`、`'0x10'` 拋;`null` ＝預設 |
| `fetch/defineFetcher.mjs:56` | `retries` | `retries`／定義期 | `Math.max(0, Number(x) \|\| 0)`:`Infinity` 永遠重試、`1.5`、`'0x10'`→16 皆放行,負數靜默成 0 | 同上(無效即拋) |
| `fetch/defineFetcher.mjs:57` | `retryDelayMs` | `retryDelayMs`／定義期 | 同 `retries` 之 `Math.max(0, Number(x) \|\| 0)` | 同上 |
| `core/defineStage.mjs:48` | `timeoutMs` | `timeoutMs`／定義期 | 同 `defineFetcher.timeoutMs` | 同 `defineFetcher.timeoutMs` |
| `core/definePipeline.mjs:71` | `deadlineMs` | `deadlineMs`／定義期 | 有限且 > 0 否則靜默視為不限(負數、字串被吞) | 無效即拋;`0` ＝不限 |
| `core/definePipeline.mjs:72` | `timeoutMs` | `timeoutMs`／定義期 | `isFinite ? v : 0` | 無效即拋 |
| `core/context.mjs:33` | `deadlineMs` | `deadlineMs`／執行期 | 有限且 > 0 否則不設限 | `readNum`,無效視同未給(仍為不設限;是否改為警告待主控裁示) |
| `fetch/runListFetch.mjs:53` | `concurrency` | `concurrency`／執行期 | `Math.max(1, Number(x) \|\| 1)`:`Infinity` 全開並行、`'0x10'`→16 | 無效 → 1 |
| `fetch/runListFetch.mjs:54` | `timeoutMs` | `timeoutMs`／執行期 | 未檢查(`fetcher.timeoutMs \|\| opt.timeoutMs \|\| 0`) | 無效 → 0(不限) |
| `fetch/runDetailFetch.mjs:44` | `concurrency` | 同 `runListFetch:53` | 同左 | 同左 |
| `fetch/runDetailFetch.mjs:45` | `timeoutMs` | 同 `runListFetch:54` | 同左 | 同左 |
| `fetch/itemContract.mjs:57` | `maxTextChars` | `count`／執行期 | `Number.isFinite`(小數、負數放行) | 無效 → 0(不截) |
| `fetch/itemContract.mjs:144` | `maxItems` | `count`／執行期 | `Number.isFinite && > 0` | 無效 → 0(不限) |
| `fetch/itemContract.mjs:202` | `minTextChars`(`runDetailFetch` 經 `normalizeContent` 傳入) | `count`(預設 1)／執行期 | `Number.isFinite`(小數、負數放行) | 無效 → 1 |
| `util/mapLimit.mjs:30` | `limit` | `concurrency`／執行期 | `Math.max(1, Number(x) \|\| 1)` | 無效 → 1;`opt` 非物件(含 `null`)亦視同未給 |
| `budget/deadline.mjs:59` | `limitMin`(必給) | `minutes`／必給 | `Number.isFinite && >= 0` 否則拋(訊息回顯傳入值);數字字串被拒 | 數字字串收;訊息 `invalid limitMin: must be a non-negative number (minutes)` |
| `budget/deadline.mjs:63` | `marginMs` | `ms`／執行期 | `Number.isFinite && >= 0`(字串靜默取預設) | 數字字串收;無效 → 預設 360000 |
| `budget/deadline.mjs:64` | `floorMs` | `posMs`／執行期 | `Number.isFinite && > 0`(字串靜默取預設) | 數字字串收;無效 → 預設 600000 |
| `budget/budget.mjs:101` | `reserveMs`(`reserveOf`) | `ms`／執行期 | 非有限或 < 0 → 0 | 數字字串收;無效 → 0 |
| `budget/budget.mjs:127` | `reserveMsOf(v)` 之非函數值(各選配段 `opt.reserveMs`、組裝者 `deps.reserveMs`) | `ms`／定義期(拋 `Error`,與該函數既有類別一致) | `Number.isFinite && >= 0` 否則拋 `<where> 須為非負毫秒數或 (ctx) => 毫秒數，收到 <值>`(回顯傳入值);數字字串被拒 | 數字字串收;無效拋 `invalid <where>: must be a non-negative number (milliseconds)`(不回顯傳入值) |
| `budget/budget.mjs:125` | `reserveMsOf(fn)` 之函數回傳值 | `ms`／必給(拋 `Error`) | 同上之 `<where> 函數須回傳非負毫秒數，收到 <值>` | 數字字串收;無效於呼叫時拋 `invalid <where> function result: must be a non-negative number (milliseconds)` |
| `budget/budget.mjs:61` | `capMs(ms)` 之請求值 | `posMs`(預設 0)／執行期 | `Number.isFinite(ms) && ms > 0`:數字字串被當成「無要求」 | 數字字串收;非正數與無效值仍為「無要求」(以剩餘為上限);無截止時仍原樣回傳 `ms` |
| `budget/budget.mjs:73` | `capSeat` 之席位 `budgetMs` | `posMs`(預設 0)／執行期 | 同 `capMs` 之判斷 | 數字字串收;無效者以剩餘為預算 |
| `budget/budget.mjs:106` | `reserveOf.canStart(minMs)` 之門檻 | `posMs`(預設 0)／執行期 | `Number.isFinite && > 0` 否則 0(字串被當 0) | 數字字串收;無效 → 0 |
| `lock/executionLock.mjs:76` | `staleMs`(`callerStaleOf`,`inspectLock`／`acquireLock` 共用) | `staleMs`／K3 例外(規格 §11 之心跳失效判定:決定何時接管並刪除他人之鎖檔;主控 2026-12-22 更正任務書) | `ispint ? cint : 3600000`:`'0x10'`→16;`Infinity`、逾 4294967295 者亦被放行(修前紅案可證) | 未給取 3600000;給了而無效(0、負數、小數、`Infinity`、`'0x10'`、逾 4294967295)即拋 `invalid opt.staleMs: must be a positive integer (milliseconds)`,先於讀寫鎖檔;opt 非一般物件拋 `invalid opt: must be a readable object`(`defNum` 以 `Error` 類別,`optOf`) |

共 25 處呼叫;資料驅動測試涵蓋 26 格(`runDetailFetch.minTextChars` 與 `normalizeContent.minTextChars` 同走 `itemContract.mjs:202`,`inspectLock`／`acquireLock` 同走 `executionLock.mjs:76`,`reserveMsOf` 之函數回傳值另以 `unit-budget` 之 `[unit-budget:84]` 與 `unit-invalid-param-messages` 之案覆蓋)。

**刻意不套(非「設定」或受他規則約束)**:

| 站點 | 理由 |
|---|---|
| `budget/budget.mjs:46,60,62,104`(`budgetOf.remainingMs` 對 `ctx.remainingMs()` 回傳之判讀、無截止之判斷、`capMs` 之封頂算術、`reserveOf.remainingMs` 之扣保留) | 輸入為脈絡(`ctx`)提供之剩餘時間而非「設定」,且為內部算術;`ctx.remainingMs` 之回傳判讀屬審計 PL22(D 類,不在本輪範圍) |
| `budget/deadline.mjs:34,66` | `parseIsoDuration` 之 `Number(m[n])` 為正規式擷取之數字字串;`Math.round/max` 為由已驗證值推導之內部算術 |
| `core/context.mjs:62`、`core/definePipeline.mjs:95,100`、`util/mapLimit.mjs:59` | 由已驗證值推導之內部算術(剩餘時間、取較小預算、`Math.min(limit, 筆數)`) |
| `lock/executionLock.mjs:132,134,135`(含 `cint`／`ispint` 之 import) | 讀鎖檔內容(`tok.pid`、持鎖者宣告之 `staleMs` ≤ 7 天、`tok.at`)之判定,資料來自檔案而非設定,語意屬 R5 |
| `util/oneline.mjs:26` | 截字長度 `n`,以 R8 之 `iseint` count 自行檢查(站內皆字面數字) |
| `fetch/attemptFetch.mjs:27,40,41` | 讀的是 `defineFetcher` 已於定義期驗過之 `fetcher.retries`／`retryDelayMs`;重試等待改用 wsemi `delay(ms)` |

**盤點指令**(寫入或改計數時須實跑):①`Grep "readNum\(|defNum\(|needNum\(" src`,排除 `src/util/numSetting.mjs` 後**恰 25 處**(`budget` 6、`deadline` 3、`context` 1、`definePipeline` 2、`defineStage` 1、`defineFetcher` 3、`itemContract` 3、`runDetailFetch` 2、`runListFetch` 2、`executionLock` 1、`mapLimit` 1);②`Grep "Number\.isFinite|Number\.isInteger|Number\.isSafeInteger|Math\.max\(|Math\.min\(|\bispint\b|\bisp0int\b|\bcint\b|parseInt|parseFloat|Number\(" src`,排除 `src/util/numSetting.mjs` 後**恰 16 處**,且全落在上表「刻意不套」所列之站點(`budget` 4、`deadline` 2、`context` 1、`definePipeline` 2、`executionLock` 5〔2 處 import、3 處程式碼〕、`mapLimit` 1、`oneline` 1);命中不在該表者,即為新增之自寫判讀,須改走 `numSetting` 或登記於該表;③`Grep "^import" src/util/numSetting.mjs`(恰 3 處:`wsemi/src/iseint.mjs`、`wsemi/src/isenum.mjs`、`../core/errors.mjs`);④`Grep "numSetting" src/WDataPipeline.mjs`(0 處,不匯出)。

**新增數值設定時**:先選種類(必要時於 `KINDS` 增列並補測試),再依「定義期／執行期／必給」擇一函數;不得於站內自寫判讀。

**測試**:`test/unit-numeric-settings.test.mjs`(26 站 × 11 類輸入〔未給、有效數字、數字字串、`0`、負數、小數、`Infinity`、`NaN`、`'0x10'`、逾上限、非數字;小數型之 8 站略逾上限格〕之資料驅動案,另含 `retries`／`retryDelayMs` 之行為案與站數守門案)、`test/unit-budget.test.mjs`(`[unit-budget:84]`、`[unit-budget:100]`:`reserveMsOf` 之訊息與數字字串、`capMs`／`capSeat`／`canStart` 之數字字串)、`test/unit-numsetting.test.mjs`(輔助件本身 25 案:十種類、包裝物件、未知種類名含原型鏈名稱、不由主入口匯出)、`test/unit-mutation-supplement.test.mjs`(機械變異檢查之補案 46 案:各種類之訊息字面值與下界、`capMs`／`capSeat`／`canStart` 之邊界、`createContext`／`definePipeline`／`defineFetcher` 之設定轉交與訊息、逾時優先序、`withCollections` 之屬性描述等)。修前紅:對修前 `src/` 副本跑同一批測試,上列各站之「字串、小數、`Infinity`、`'0x10'`、逾上限、負數」格大量轉紅(詳見本輪修正報告之案名清單)。

## R10 以使用者給定之字串查表,只認表自身之鍵(2026-12-22)

**規則**:凡以使用者或呼叫端給定之字串(主鍵策略名、抓取器角色、階段 `onError`、集合名等)查表者,一律查 `Map`／`Set`,或以 `Object.hasOwn(表, 名)` 先判自有鍵再取值;不得 `表[名]` 直取(`'toString'`、`'constructor'`、`'__proto__'` 等繼承名稱會取到非預期之函數)。未知名稱拋既有 `ContractError`,訊息列出可用名稱而不回顯所給之值;非字串之名稱(陣列、包裝物件、`Symbol` 等)不經 `String()` 轉型,一律視為未知。**why**:`keyOf: 'toString'` 曾取到 `Object.prototype.toString`,所有項目之主鍵同為 `[object Undefined]`,下游去重靜默地把整批判為重複(審計 PL-D1)。

**站點全集與判準**(2026-12-22):`dedup/keyOf.mjs:67-68`(`Object.hasOwn(keyStrategies, keyOf)` 後才取值:已套);`dedup/openCollection.mjs:268,278`(`opt.cls[n]` 之 `n` 取自 `Object.keys(opt.cls)` 之自有鍵,且 `cols` 以 `Object.defineProperty` 建立以保留 `'__proto__'` 名稱:已套);`core/defineStage.mjs:37`、`fetch/defineFetcher.mjs:47`(`ON_ERROR`／`ROLES` 為 `Set`,`.has`:已套);`core/context.mjs:31,51,55`(`bag` 為 `Map`:已套);`fetch/fetcherRegistry.mjs:23`(`Map`:已套);`util/logger.mjs:19`(`log[name]` 之 `name` 為程式內寫死之 `info`／`warn` 等,不來自使用者:不適用)。

**盤點指令**:`Grep "keyStrategies\[" src`(恰 1 處,`keyOf.mjs:68`,其前一行須有 `Object.hasOwn`);`Grep "\b[A-Za-z_]\w*\[(?:name|id|key|keyOf|kind|role|cl|n|k|type|opt\.\w+|spec\.\w+)\]" src`(恰 4 處:`keyOf.mjs:68`、`openCollection.mjs:268,278`、`logger.mjs:19`,逐一對照上列判準)。

**測試**:`test/unit-key-strategy.test.mjs`(18 案:原型鏈名稱、非字串名稱、`Object.create(null)`、自有鍵順序與回傳、訊息不回顯、`withCollections` 之 `'__proto__'` 名稱,以及 `raw`／`asis`／`normalized`／`unwrapped` 四策略對 15 種輸入〔中文、大小寫混雜、結尾斜線、查詢字串等〕之主鍵逐字不變之金標準案)。修前紅:原型鏈名稱各案。

## R11 無效參數之訊息:`invalid <名稱>: must be <種類描述>`,不回顯傳入值(2026-12-22)

**規則**:公開函數與建構時對無效參數拋出之錯誤,訊息一律為英文 `invalid <名稱>: must be <種類描述>`(規格 V19),`<名稱>` 為程式內寫死之欄位名(或由程式員給定之 id／階段名),**不含**傳入之值(路徑、網址、資料內容;規格 V20);不得讓無效參數洩為內部 `TypeError`(如對 `undefined` 取屬性)。**例外**:受規則帳本 R5 釘住之字面不改(`inspectLock／acquireLock 需要 file（鎖檔路徑字串）`、`createRunLogger 需要 root`、`createLogger 需要 { dir, clock }` 等、取鎖失敗之各訊息、「本行程已持有此鎖（&lt;file&gt;）：同一行程內不可重複取得」);各站之逐來源／逐項營運標籤(`來源[…]`、`內文[…]` 日誌與 `no-fetcher` 結果訊息,屬營運紀錄而非參數檢核)暫不改,待主控裁示。`reserveMsOf` 之訊息於 2026-12-22 起已依本規則改寫(見 R9),下游釘住其舊訊息之測試須連帶更新(見〈破壞性變更紀錄〉)。**`opt` 之形態**(規格 V4):`opt` 須為一般物件,陣列、類別實例、`Map` 等視為未給;站點全集(已套,`isPlainObj`):`lock/executionLock.mjs:106,204`、`log/runLogger.mjs:50,151`(R5 差異⑤)、`budget/deadline.mjs:60`(`deadlineMsOf`,審計 PL6);**`opt === null` 之容錯**(原對 `null` 洩內部 `TypeError`,現視同未給;只收斂 `null`,類別實例等仍照既有行為被讀取,待主控裁示是否一併收斂至 `isPlainObj`):`core/context.mjs:27`、`core/definePipeline.mjs:338`(`runPipeline`)、`dedup/createSeenStore.mjs:39`、`dedup/openCollection.mjs:141`、`fetch/itemContract.mjs:37,118,172`、`fetch/runDetailFetch.mjs:39`、`fetch/runListFetch.mjs:48`、`util/normalizeUrl.mjs:18`(共 9 檔 10 處);`util/mapLimit.mjs:29` 原即容錯 `null`／非物件(`opt !== null && typeof opt === 'object'`),類別實例仍被讀取,同上待裁示;`lock/executionLock.mjs:132` 之 `isobj(tok)` 為判讀鎖檔內容(檔案資料)而非 `opt`,不屬本規則。**盤點指令**:`Grep "isPlainObj\(" src`(5 處)、`Grep "opt === null" src`(10 處)、`Grep "typeof opt (===|!==) 'object'" src`(1 處,`mapLimit.mjs:29`)。**測試**:`test/unit-invalid-param-messages.test.mjs` 之 P3-e(`isPlainObj` 站,含 `deadlineMsOf`)與 P3-f(10 站 `opt = null`)。

**站點全集與判準**(2026-12-22):已套 `deadline.mjs:33`(`invalid duration`)、`numSetting.mjs:86,105`(`invalid <name>`)、`defineStage.mjs:38`、`defineFetcher.mjs:47`、`itemContract.mjs:46`(`invalid url: must be an http or https URL`)、`runLogger.mjs:158,160`、`openCollection.mjs`(經 wsemi `chkPath`)、`runListFetch`／`runDetailFetch` 之 `invalid opt.sources`／`invalid opt.items`;刻意不套見上。

**盤點指令**:①`Grep "invalid [^\`'\"]*: must " src` 全部 16 處,其中 8 處為 JSDoc／註解,**程式碼 8 處**(`deadline` 1、`defineStage` 1、`defineFetcher` 1、`itemContract` 1、`runLogger` 2、`numSetting` 2);②`Grep "invalid opt\.(sources|items): " src`(2 處,`runListFetch.mjs:71`、`runDetailFetch.mjs:54`);`openCollection` 之訊息由 wsemi `chkPath` 產生,不在上列式內。

**測試**:`test/unit-invalid-param-messages.test.mjs`(各站訊息之精確比對與「不回顯傳入值」之案,另含 `[R5-pin]` 區塊釘住不改之字面)。

## 破壞性變更紀錄

- **本次(w-orm-lmdb >= 1.0.41 起)**:`patch`/`replace` 寫入單筆失敗由靜默改為拋錯;`replace` 改為單一交易原子覆寫;`del` 回傳值語意改為「是否真的刪掉」(刪除不存在 id 回 `false`,原恆回 `true`;失敗改為拋錯,原回 `false`);`replace` 要求注入之 WOrm 支援 `merge:false`(w-orm-lmdb >= 1.0.41),否則拋錯.
- **2026-11-02(r3pl,wsemi 第 3 輪下游先行)**:`oneline` 對 4 種舊寬鬆無效 `n`(`'0x10'`、`'0b11'`、`new Number(5)`、`new String('5')`)由「截斷」改為「不截斷」(依 `iseint` count 與 JSDoc「非有效值則不截斷」);站內呼叫端皆傳字面數字,無影響。詳見 R8.
- **2026-12-22(pl1054;主鍵策略、數值設定、無效參數訊息)**:
  - **主鍵策略查表**(R10):`keyOf` 為 `'toString'`、`'valueOf'`、`'constructor'`、`'__proto__'` 等繼承名稱者,原取到 `Object.prototype` 之函數而使整批項目主鍵相同、靜默誤去重,現與其他未知名稱同拋 `ContractError`;非字串之 `keyOf`(陣列、包裝物件、`Symbol`、數字、布林)原經 `String()` 轉型後查表,現一律視為未知而拋;錯誤訊息改列可用策略名(仍含「主鍵策略」字樣),不回顯所給之值。`raw`／`asis`／`normalized`／`unwrapped` 四策略之主鍵輸出逐字不變(`test/unit-key-strategy.test.mjs` 金標準案)。
  - **數值設定**(R9):`defineFetcher`／`defineStage`／`definePipeline` 之 `timeoutMs`、`retries`、`retryDelayMs`、`deadlineMs` 於定義期給了而非有效值者拋 `ContractError`(`Infinity`、`NaN`、小數、負數、`'0x10'`、逾 2147483647 之計時值;原 `retries`／`retryDelayMs` 靜默收下 `Infinity`、`1.5`、`'0x10'`→16,原 `definePipeline.deadlineMs` 之負數與字串靜默視為不限);數字字串(如 `'1000'`)改為收下並轉為數字(原 `defineFetcher.timeoutMs`、`defineStage.timeoutMs` 拋、`deadlineMsOf`／`reserveOf` 之字串靜默取預設);`null` 視同未給。執行期選項(`runListFetch`／`runDetailFetch` 之 `concurrency`／`timeoutMs`、`mapLimit` 之 `limit`、`createContext` 之 `deadlineMs`、`normalizeItem(s)`／`normalizeContent` 之字數與筆數上限、`deadlineMsOf` 之 `marginMs`／`floorMs`、`reserveOf` 之保留、`acquireLock`／`inspectLock` 之 `staleMs`)給了而無效者取預設(`Infinity`、`'0x10'`、逾上限、小數、負數不再被放行或錯收);`deadlineMsOf(limitMin)` 之 `limitMin` 改收數字字串,無效之訊息改為 `invalid limitMin: must be a non-negative number (minutes)`。`retries` 之上限以 wsemi `iseint` count 為準(0～4294967295,`'1e9'` 亦屬有效),不另設重試次數上限。
  - **訊息**(R11):`defineFetcher` 之 `role`、`defineStage` 之 `onError`、數值欄位、`parseIsoDuration`、`createLogger` 之 `clock`、`openCollection` 之 `path`／`db`／`cl`、`normalizeItem` 之無效網址原因、`runListFetch`／`runDetailFetch` 之 `strictUnhandled` 改為英文 `invalid <名稱>: must be …`,不回顯傳入值(路徑、網址、資料);`createLogger` 之 `clock` 缺 `stamp8` 或 `stamp8()` 回非字串時原拋內部 `TypeError`,現拋 `Error`;`mapLimit(items, fn, null)` 原拋 `TypeError`,現視同未給。
  - **集合名**(R1 區塊以外):`openCollection` 之 `db`／`cl` 另須為單一路徑段(以 wsemi `chkPath` 之 `segment` 判定),`path`／`db`／`cl` 須為非空白字串、不含 NUL(下游預設值皆符合);`withCollections` 以 `Object.defineProperty` 建立 `cols`,`'__proto__'` 名稱不再被吞。
  - **執行鎖**(R5):行程存活判定改用 wsemi `isPidAlive`:只有 `ESRCH` 判死,其餘錯誤(含原判死之 `EACCES`)判活,即「無法判定」由判死改判活(不搶鎖);`ESRCH`、`EPERM`、無效 pid 之結果不變。R5 訊息字面、狀態名、常數與回傳形狀不變。
  - **`opt` 形態**(R5 差異⑤、R11;審計 PL6、PL20):`inspectLock`／`acquireLock`／`createRunLogger`／`createLogger`／`deadlineMsOf` 之 `opt` 為類別實例、`Map`、陣列、繼承鍵者,原被讀取其屬性,現視為未給(`{}`);一般物件與 `Object.create(null)` 不變。例:`acquireLock(file, new Opts({ staleMs: 30 }))` 之 `staleMs` 原為 30、現為預設 3600000;`deadlineMsOf(20, new Opts({ marginMs: 60000 }))` 原為 1140000、現為 840000。另 `createContext`、`runPipeline`、`createSeenStore`、`openCollection`、`normalizeItem`／`normalizeItems`／`normalizeContent`、`runListFetch`／`runDetailFetch`、`normalizeUrl` 之 `opt` 為 `null` 者,原洩內部 `TypeError`,現視同未給(其餘 `opt` 之行為不變)。
  - **保留時間與預算封頂**(R9;審計 PL7):`reserveMsOf` 收數字字串(原拒),無效值之訊息由 `<where> 須為非負毫秒數或 (ctx) => 毫秒數，收到 <值>`／`<where> 函數須回傳非負毫秒數，收到 <值>` 改為 `invalid <where>: must be a non-negative number (milliseconds)`／`invalid <where> function result: must be a non-negative number (milliseconds)`(不回顯傳入值);`'0x10'`、`Infinity`、`NaN`、負數、非數字字串仍拋。`capMs`／`capSeat`／`reserveOf.canStart` 收數字字串(原視為「無要求」或 0),無效與非正數之處置不變;無截止時 `capMs` 仍原樣回傳 `ms`。**下游影響**:`w-knowledge-summarize`(`unit-summarize-reserve-gate`、`unit-summarize-reserve`、`unit-summarize-retag`)與 `w-knowledge-relate`(`unit-relate-forward-reserve`、`unit-relate-stage`)之測試釘住 `reserveMsOf` 舊訊息字面(含回顯傳入值)並以 `'900000'`、`Infinity` 為不合法者,須連帶更新;`w-knowledge-capture`、`w-knowledge-extract` 不受影響(詳本輪修正報告)。
  - **未改(待主控裁示)**:各站逐來源／逐項之營運標籤;`mapLimit` 與上列 10 個 `opt === null` 站之 `opt` 為類別實例、陣列等者仍被讀取其屬性(只收斂了 `null`,見 R11)。
