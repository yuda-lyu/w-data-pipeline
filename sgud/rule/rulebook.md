# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

## R1 集合層寫入必檢查逐筆結果(fail-closed)

**規則**:`src/dedup/openCollection.mjs` 內,凡呼叫傳入 WOrm 之寫入函數(`save`/`del`/`insert`),其回傳之逐筆結果必須被檢查並據以判定成敗,不得丟棄.WOrm(w-orm-lmdb)對單筆失敗不 reject,而以 `{ ok:0, err }` 回報,「由呼叫端逐筆檢查」;集合層即是該呼叫端.w-orm 系列規定 `ok` 僅 `1`/`0`,故**只認 `ok === 1` 為成功**(結果缺漏、`ok` 為其他任何值皆視為失敗),失敗一律拋錯,訊息帶 `cl`、`id` 與 `err`;集合層不把記錄內容放進訊息;`err` 為儲存層之文字,經 `errText`(R17)取文字、`maskDiagText` 遮罩連線字串等憑證後轉出(編碼錯誤仍可能引述欄位值,本層無從過濾,文件已如實寫明).判定只有 `failReason` 一份,四個寫入函數共用.

**整批失敗**(reject 或同步拋錯):四個寫入函數一律經 `write(op, at, fn)` 呼叫 WOrm,包成 `<函數> 寫入失敗（cl=…，id=…）：<原訊息>`(`insertNew` 為筆數);訊息、`cause`、`code` 皆取自 `maskDiagErr` 之結果,`code` 只在原錯自帶非空字串時帶出,不轉型、不從 `cause` 取.讀取函數(`get`、`select`、`count`)之 reject 原樣外拋,不包.

**輸入檢查先於任何寫入**:`insertNew` 之 `items` 經 `listOf`(R16)、元素須為物件,全部檢查完才寫;`patch` 之 `fields`、`replace` 之 `rec` 須為物件(`replace` 先於自檢探針);`del` 與其他函數同經 `assertId`(以 `idProblem` 判:轉字串並 trim 後,拒空、超過長度上限、含 NUL 或孤立代理字元者;R15).

**寫入失敗不得算成重複**:`insertNew` 之回傳須為與輸入等長之陣列,否則拋「無從判定」;逐筆須 `ok === 1` 且 `nInserted` 為 1 或 0,有任一筆不合即拋,錯誤帶 `added`(已確認新增者)與 `failed`.`runListFetch` 之失敗結果以 `error.added` 作 `fresh`,只於 `seen.admit` 拋錯處取(`placed`),`filter`、格式檢查等處之錯誤自帶同名屬性者不採用:已寫入者下一輪會判為重複,這一輪不交出就永遠遺失;而不是本來源寫入之記錄混入 `fresh`,後段會處理到不存在之記錄.「無從判定」與整批失敗者不帶 `added`(不知道哪幾筆已寫入),故後續處理須以記錄之狀態欄取件.

**why**:丟棄逐筆結果 = fail-open,寫入失敗呼叫端完全不知(建議書第 2 項;下游 94 處呼叫 `patch`).

**站點全集與判準**(盤點指令:`Grep "wo\.(save|del|insert)\(" src/dedup/openCollection.mjs`,恰 4 處,每處皆須在 `write(` 之引數內):

| 站點 | 判準 | 狀態 |
|---|---|---|
| `patch` → `wo.save` | 已檢查逐筆結果,`ok:0` 拋錯 | 已套 |
| `replace` → `wo.save(…,{merge:false})` | 已檢查逐筆結果,`ok:0` 拋錯 | 已套 |
| `del` → `wo.del` | 已檢查逐筆結果,`ok:0` 拋錯;`nDeleted` 只認 1(回 `true`)與 0(回 `false`),其餘拋「無從判定」 | 已套(`nDeleted` 之檢查 2026-12-24) |
| `insertNew` → `wo.insert(…,{returnList:true})` | 逐筆檢查 `ok` 與 `nInserted`,形狀不合或任一筆失敗即拋 | 已套(2026-12-24;w-orm-lmdb 之 insert 錯誤皆整批 reject、逐筆恆 ok:1,此檢查防的是他後端與不支援 `returnList` 之版本) |
| `count` → `wo.select` | 非陣列即拋「讀取結果無從判定」,不回 0 | 已套(2026-12-24) |
| `close` → `wo.close` | 吞錯 | 刻意不套(註解已述「關閉失敗不影響已寫入資料」) |
| `probeMergeFalse` → `pw.save`(種入/覆寫) | 已以 `assertSaved` 檢查,失敗視為自檢未完成(拋錯、不快取) | 已套 |
| `probeMergeFalse` → `pw.del`/`pw.close`(清理) | 吞錯 | 刻意不套(殘留只在保留集合 `__wdp_probe__`,不影響業務集合,下次自檢用新 id;不因清理失敗推翻已得判定;不遮蔽主錯誤) |

**處置紀錄(2026-12-24)**:原列待裁示之①`del` 不 trim、②`replace(null)` 拋原生 `TypeError`、③`patch` 未檢查 `fields`、④整批 reject 不帶定位、⑥`insertNew`/`count`,皆已依上列規則改完.`get` 對未給、`null`、空字串仍回 `null` 而不拋(查無,非寫入),其餘無法當鍵之值經 `assertId`.

**上游限制(保留)**:⑤w-orm-lmdb 1.0.41 之 `del` 先讀存在再刪、非同一交易,併發刪同一 id 可能多個回 `nDeleted:1`(上游,已於 JSDoc/README 載明限制).

**測試**:`test/unit-open-collection.test.mjs`(R1 區塊)、`test/unit-collection-write.test.mjs`(逐筆結果、輸入檢查、整批失敗與遮罩、`count`、`nDeleted`、`withCollections` 開到一半失敗與關閉時點、`createSeenStore` 之輸入檢查、`runListFetch` 之部分失敗與 `added` 之來源);指令 `npx mocha --no-parallel test/unit-open-collection.test.mjs --timeout 180000`.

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
| 常數 | 預設陳舊期限 3600000(2026-12-22 起其值定於 `src/util/numSetting.mjs` 之 `staleMs` 種類,數值不變,見 R9)、持鎖者宣告上限 7 天、空鎖檔寬限 2000ms、取鎖至多兩回合;短暫占用之同步重試(2026-12-24 增):取鎖與判定之每一步(建立、讀取、清除殘留)`RETRY_TAKE` 至多 3 次、每次間隔 25ms(合計不逾 100ms),釋放 `RETRY_RELEASE` 至多 5 次、每次間隔 40ms(合計不逾 250ms) | `src/lock/executionLock.mjs` |
| 訊息字面 | 「另一個執行中（pid X，已執行 Ns，陳舊期限 N 分（持鎖者宣告））」(含「，鎖時刻在未來（時鐘回撥）」尾綴)、「另一個執行中（鎖檔建立中）」、「本行程已持有此鎖（&lt;file&gt;）：同一行程內不可重複取得」、「另一個執行中（鎖檔於清除後即被他實例取得）」、「另一個執行中（無法讀取鎖檔，系統錯誤碼 X）」「另一個執行中（無法建立鎖檔，系統錯誤碼 X）」「另一個執行中（無法刪除殘留之鎖檔，系統錯誤碼 X）」與釋放之「鎖檔未能刪除（系統錯誤碼 X，&lt;file&gt;）」(後四者 2026-12-24 增) | 同上 `busyMessage`／`acquireLock`／`releaserOf` |
| 狀態名與回傳形狀 | `none／corrupt／dead／stale／held／self`;`{ state, pid, at, ageMs, staleMs, staleMsFrom, alive, clockSkew, self }`,讀不到鎖檔時另帶 `readError`(R6);取鎖 `{ ok, message, release }`,因系統錯誤而判為占用者另帶 `code`;`release()` 回 `{ ok, message }` 而不拋錯(R6) | 同上 |
| 釋放時點 | `runPipeline` 返回之前釋放並等完成;有逾時而未落定之階段者保留至其落定(R13) | `src/core/definePipeline.mjs` |
| 截止常數 | `DEADLINE_MARGIN_MS` 360000、`DEADLINE_FLOOR_MS` 600000;一律取整 | `src/budget/deadline.mjs` |
| 預算介面 | `budgetOf` 回 `{ expired, remainingMs, shouldStop, capMs, capSeat }`;`capSeat` 之 `budgetMs` 為可列舉 getter(2026-12-22 起 `capMs` 之請求、`capSeat` 之 `budgetMs`、`reserveOf.canStart` 之門檻經 `readNum`,數字字串亦收,見 R9;「非正數與無效值視為無要求」、無截止時 `capMs` 原樣回傳 `ms` 之語意不變) | `src/budget/budget.mjs` |
| 日誌格式 | 行 `[ISO] LEVEL msg`,LEVEL 字面 `INFO `／`WARN `／`ERROR`(五字元對齊,解析端據此);檔名 `{root}/{day}/{runId}[-{name}].log`;每次執行一檔;open 與建立分離(open 前只輸出 stdout);寫檔失敗吞掉;`log／logWarn／logError` 與 `info／warn／error` 兩套名 | `src/log/runLogger.mjs` |

**why**:執行殼混有排程外殼與管線秩序件兩種用途,秩序件依本質歸入本套件;主控裁定行為與契約隨件移動、不改語意(原則:執行秩序只有一份實作)。

**與執行殼原始碼之刻意差異(僅此;2026-12-22 對①③⑤之變更確有語意差異,已於各項與〈破壞性變更紀錄〉載明,其餘皆不改語意)**:①`callerStaleOf` 取 `opt.staleMs` 不再依賴 `lodash-es/get.js`(呼叫端已確認 opt 為物件,等價;不隱性依賴 wsemi 之轉依賴);2026-12-22 起其判讀改經 `defNum(opt.staleMs, 'staleMs', …)`(R9:正整數毫秒,數字字串亦收,未給取預設 3600000,給了而無效即拋;原為 `ispint ? cint : 3600000`,見〈破壞性變更紀錄〉);②`createLogger.cliFail` 之失敗摘要改用 wsemi `execCliFailDetail`(主控裁定;與原 `cliFailDetail` 同契約,細節差異見下);③行程存活判定改用 wsemi `isPidAlive`(2026-12-22,取代本檔自寫之 `pidAlive`;**此項與⑤為本段「皆不改語意」之例外**:原自寫版只有 `EPERM` 判活、其餘錯誤〔含 `EACCES`〕判死,`isPidAlive` 改為只有 `ESRCH` 判死、其餘錯誤皆判活,即「無法判定」由判死〔可能接管仍在執行之持鎖者〕改判活〔保守,不搶鎖〕;無效 pid 仍判死;`ESRCH`、`EPERM` 兩常見情形結果不變,見〈破壞性變更紀錄〉),`inspectLock`／`acquireLock` 對 `file` 以 wsemi `chkPath` 判定(NUL、空白、非字串即拋),拋出之訊息字面不變(`inspectLock 需要 file（鎖檔路徑字串）`、`acquireLock 需要 file（鎖檔路徑字串）`);④檔頭與 JSDoc 僅改檔名、時鐘說明(`util/clock` → 鴨子型別/wsemi `genClockTZ`)並補 `definePipeline` 用法範例;⑤`opt` 形態檢查由 `isobj` 改 wsemi `isPlainObj`(2026-12-22,規格 V4;`inspectLock`／`acquireLock`／`createRunLogger`／`createLogger` 四處,審計 PL20):陣列、類別實例、`Map` 等原會被讀取其屬性,現於 `createRunLogger`／`createLogger` 視為未給(`{}`),於 `inspectLock`／`acquireLock` 即拋 `invalid opt: must be a readable object`;一般物件與無原型物件(`Object.create(null)`)照讀;R5 訊息字面不變(類別實例形態之 `root`／`dir` 因此視為缺而拋既定訊息),讀鎖檔內容之 `isobj(tok)`(`executionLock.mjs:217`)為判讀檔案資料而非 `opt`,不改。**`execCliFailDetail` 與原 `cliFailDetail` 之細節差異(屬 wsemi 契約;實測 14 類輸入 10 同 4 異,腳本存主控任務夾證據 `pl39-evidence/diff-clifail.mjs`)**:僅在畸形輸入相異——`attempts` 為小數(`1.5`)或負數(`-1`)時原會顯示「，共試 1.5 次」、wsemi 不顯示;`stderr` 非字串(數字、Buffer)時原以 `String(x)` 轉字串顯示、wsemi 視為無.整數(含數字字串 `'3'`)、`0`、`null`／`undefined`／`{}`、多行與超長 stderr 皆相同;`execCli` 實際產出(整數 attempts、字串 stderr)不受影響.

**盤點指令**:`Grep "lodash|from '\.\./util|w-dispatch-ai" src/lock src/budget src/log`(僅 `budget.mjs` 檔頭註解提及 w-dispatch-ai,不得有 import;`from '../util` 之命中只能是 `../util/numSetting.mjs` 恰 3 處〔`budget.mjs`、`deadline.mjs`、`executionLock.mjs`〕與 `../util/muteReject.mjs` 恰 2 處〔`budget.mjs`、`runLogger.mjs`;本身零 import,用途見 R16〕;`numSetting.mjs` 只 import `wsemi/src/iseint.mjs`、`wsemi/src/isenum.mjs` 與 `../core/errors.mjs`〔錯誤類別檔,只 import wsemi `getErrorMessage`、`isobj`〕,故三組件對外之相依邊界不增);`Grep "^import" src/lock src/budget src/log`(25 處;只允許 `fs`、`path`、`wsemi/src/*`〔`executionLock.mjs` 之同步等待取 wsemi `delay` 之 `useSync`,不自寫〕,另加上述 5 處 `../util`;2026-12-22 前為「不得有 `../util`」)。

**測試**:`test/unit-lock.test.mjs`(執行殼 `unit-lock` 14 案＋`unit-util:24-75` 4 案,逐字移植,含 8 子行程取鎖與崩潰殘留接管)、`test/unit-budget.test.mjs`(原檔實有 6 個 `it`,派工單／建議檔稱 7 案,以原檔為準)、`test/unit-deadline.test.mjs`(5 案)、`test/unit-run-logger.test.mjs`(`unit-runner:80,100`＋`unit-check-ops:34,39` 共 4 案,另補 4 案:寫檔失敗吞掉、echo 與五字元對齊、兩套方法名同一函數、clock 鴨子型別)、`test/unit-default-impl.test.mjs`(整合 9 案);`it` 標題前綴 `[原檔簡名:行號]` 標原檔行號,`[新增]` 為原測試未覆蓋者。指令 `npx mocha --no-parallel test/unit-lock.test.mjs test/unit-budget.test.mjs test/unit-deadline.test.mjs test/unit-run-logger.test.mjs test/unit-default-impl.test.mjs --timeout 180000`(經 `quiet-run --lock`)。變異證明 26 個全數轉紅(腳本模式見經驗檔)。

## R6 執行鎖登記表 `HELD` 為模組級單一份;主入口與深層路徑須為同一引用

**規則**:`src/lock/executionLock.mjs` 內 `HELD`(`Map`)只有一份,`acquireLock`／`inspectLock` 同檔共用;`src/WDataPipeline.mjs` 之 `acquireLock`／`inspectLock` 屬性與深層路徑之具名匯出為**同一函數引用**(不得包裝、複製)。同一行程內取用同一把鎖者須用同一份本模組,兩份實作各有自己的登記表,混用會互判殘留而接管(兩條管線同時寫同一個資料庫)。

**讀不到鎖檔不得接管(2026-12-24)**:`inspectLock` 讀取鎖檔(`statSync`、`readFileSync`)之錯誤,只有 `ENOENT` 當成無鎖;其餘(`EBUSY`、`EPERM`、`EACCES`、`EMFILE`、`EISDIR` 等)先同步重試(R5 之 `RETRY_TAKE`),仍讀不到者一律回 `held` 並帶 `readError`,`acquireLock` 回 `ok:false` 與 `code`,不刪檔。why:讀不到不等於壞檔,當成 `corrupt` 會刪掉仍在執行者之鎖;防毒、備份、索引開檔之占用多在數十毫秒內結束,不重試則整輪白白略過。讀得到而內容壞掉者仍為 `corrupt`、可接管。

**本行程登記優先(2026-12-24)**:`acquireLock` 先查 `HELD`,本行程未釋放者一律回「本行程已持有此鎖」,不看鎖檔是否還在。why:本行程逾期而被他行程接管並釋放後鎖檔已不存在,但本行程之工作可能仍在執行。故此時以人工刪除鎖檔無效,須重啟該行程(README 已寫明)。

**`none` 不刪檔(2026-12-24)**:只有 `corrupt`、`dead`、`stale` 才刪檔後重建;判定為 `none` 者直接再以 `'wx'` 建立。why:建立遇 `EEXIST` 後判為 `none`,表示持鎖者剛正常釋放,此刻若有鎖檔必為第三者新建。

**刪不掉殘留之鎖檔(2026-12-24)**:清除 `corrupt`、`dead`、`stale` 之鎖檔得 `EBUSY`、`EPERM`、`EACCES` 者以 `RETRY_TAKE` 重試,仍刪不掉即判為占用(`ok:false` 帶 `code`),不拋錯;`ENOENT` 為已被他人移除,照常再建立一次;其他錯誤拋出。why:讀得到而刪不掉與讀不到、建不出來同為暫時占用,拋錯會使管道記為取鎖失敗。
**每次重試都重新判定鎖檔,判定與刪除在同一個 `retrySync` 之內**:等待期間他行程可能已清除殘留並取得鎖,沿用等待前之判定會刪掉它的鎖檔而兩者並行。只在第一回合清除:清除後又遇既有鎖檔者為他人新建,不再刪。

**已知限制:同時接管同一把殘留之鎖可能重疊(2026-12-24 實測)**:判定與刪除仍為兩步,兩個行程同時接管同一把殘留或陳舊之鎖時,後刪者可能刪到先取得者剛建立之鎖,兩者皆得 `ok:true`。發生率:殘留之鎖存在而多個行程於數毫秒內同時起跑者,4 個行程為 45／581 次,2 個行程約 6／40 次;前一持鎖者正常釋放而無殘留者為 0。本套件不改:跨行程之互斥將由共用模組統一處理。使用端須避免前次異常中止後由多個行程同時起跑。

**建不出鎖檔(2026-12-24)**:`EPERM`、`EBUSY`、`EACCES` 先重試;仍失敗而鎖檔存在或無法判定者視為占用(`ok:false` 帶 `code`),確定不存在者(資料夾不可寫)拋原錯誤。其他錯誤碼直接拋出。

**釋放之結果(2026-12-24)**:`release()` 回 `{ ok, message }` 而不拋錯(釋放常寫在 `finally`,拋錯會蓋掉原錯誤)。已刪除、鎖檔已不存在、已非自己之鎖、壞檔者 `ok:true`;占用者重試後仍刪不掉或遇其他系統錯誤者 `ok:false`。不論成敗都清除登記(占用解除後,本行程下一輪可把殘留之鎖判為 `dead` 而接管;仍被占用者取鎖得 `ok:false` 帶 `code`);重複呼叫者第 2 次起不動檔案。管道對 `ok:false` 與拋錯同樣記 warn,且不記「執行鎖已釋放」;未回傳者(自訂之鎖)視為成功。**錯誤碼寫在鎖檔路徑之前**:管道把訊息截為 200 字,路徑很長時錯誤碼在後者會被截掉。

**系統錯誤須看得見(2026-12-24)**:取鎖失敗帶 `code` 者,管道以 `error`(非 `warn`)記「略過本輪」,並填 `report.lockCode`(其他情形為空字串);每輪皆然者不會自行恢復。

盤點:`Grep "ENOENT" src/lock`(程式碼 5 處、JSDoc 1 處,全在 `executionLock.mjs`):`isAbsent`(155;確定不存在與無法判定之分界)、`inspectLock` 之重試條件(198;不存在者不必重試)與其 `catch`(201;回 `none`,其下一句即回 `held`)、`releaserOf`(274;不存在視為已釋放)、接管前之刪檔(380;已被他人移除即續行)。`Grep "retrySync\(" src/lock`(5 處:定義 1、呼叫 4,依序為讀取、釋放、建立、清除殘留)。新增命中須說明不存在與讀不到各如何處置。

**主入口形狀**:`WDataPipeline.mjs` 維持**只有預設匯出物件**(新增之 11 個名稱為該物件之屬性),**不加** ESM 具名 `export { … }`——實驗證實(腳本存主控任務夾證據 `pl39-evidence/build2.mjs`)主入口同時有 default 與具名匯出時,rollup UMD 之 `require('w-data-pipeline')` 變成 `{ default, acquireLock, … }`,`require(...).definePipeline` 為 `undefined`,破壞既有消費方式。要具名匯入者走深層路徑(`w-data-pipeline/src/lock/executionLock.mjs` 等)。

**盤點指令**:`Grep "new Map\(" src/lock`(恰 1 處);`Grep "^export" src/WDataPipeline.mjs`(恰 `export default`)。

**測試**:`test/unit-default-impl.test.mjs`「單一實作」區塊(11 名稱同一引用;經主入口取得之鎖,深層路徑之 `inspectLock`／`acquireLock` 亦判 `self`／拒絕)；變異 M02、M26 轉紅。登記優先與 `none` 不刪檔:`test/unit-lock.test.mjs` 之 `[lock:…]`。系統錯誤:`test/unit-lock-unreadable.test.mjs`(讀取以真實存活子行程持鎖,對兩個讀取函數各注入 4 種錯誤碼;`[create:…]` 建檔、`[clear:…]` 清除殘留〔三種錯誤碼、等待期間易主、已被他人移除、只清除一次、釋放失敗後再取鎖〕、`[release:…]` 釋放、`[pipe:…]` 管道之日誌與 `lockCode`;持續失敗、短暫失敗後恢復兩種情形皆有,另含真占用檔案之案,該類案僅於 Windows 執行)。

## R7 預設實作之相依邊界

**規則**:①不依賴 w-dispatch-ai(`capSeat` 只對席位物件做鴨子型別淺拷貝與 getter 定義);②`createLogger` 之 `clock` 為鴨子型別,只呼叫 `stamp8()` 與 `iso8`,不 import 任何時鐘實作(測試用 wsemi `genClockTZ` 產生);③`cliFail` 之失敗摘要委派 wsemi `execCliFailDetail`(`wsemi >= 1.9.39`),本套件不內嵌副本;④不 import `lodash-es`(用 wsemi 既有函數與原生語法);另 `lock`／`budget` 之數值設定判讀經包內件 `src/util/numSetting.mjs`(R9;其相依只有 wsemi `iseint`／`isenum` 與只 import wsemi 之 `core/errors.mjs`,不改變 R5 所列之對外相依邊界);⑤`oneline`(`src/util/oneline.mjs`)之壓平與截斷委派 wsemi `strOneline`,本套件只負責把非字串轉成字串與 `n` 之預設值,見 R8。

**測試**:`unit-run-logger` 之 `[新增] clock 為鴨子型別` 案;盤點指令見 R5。

## R8 傳給 wsemi 之值須由本套件自行檢查、轉型,不依賴 wsemi 之寬鬆處置(wsemi 第 221 項第二批第 3 輪,下游先行,2026-11-02 r3pl)

**規則**:wsemi 第 3 輪起,`strTruncate` 之 `maxLen` 為必須參數(以 `iseint` 之 count 判定,未給或非預期即拋錯);`interp1` 之無效 px 元素原位輸出 `{ err }`;`arrGroupByMaxmin`／`arrLookupByMaxmin` 之上下限無效即拋錯。本套件傳給上列函數之值須先自行以 `iseint`／`isenum` 判定、轉型,有效才傳入;無效時照本套件文件所載語意處置,不靠 wsemi 對無效值之寬鬆回傳。**例外**:wsemi 已把「無效時如何處置」寫成契約之函數,直接委派而不重複檢查。`oneline(s, n = 200)` 即屬此類(2026-12-24 起):wsemi `strOneline(str, n)` 之文件載明 `n` 非有效個數時不截斷,與本函數所載相同,故整個委派;自寫版與委派版對 56 組輸入(字串與 `n` 之各類有效、無效值)輸出逐字相同。

**站點全集與判準**(2026-11-02):

| 站點 | wsemi 函數 | 傳入值來源 | 判準 |
|---|---|---|---|
| `src/util/oneline.mjs:21` | `strOneline(String(s ?? ''), n)` | `s` 先轉字串;`n` 為呼叫端參數(未給取 200) | 刻意不另檢查:無效 `n` 之處置為 `strOneline` 之契約(不截斷、不拋錯) |
| `oneline` 之呼叫端 `src/core/definePipeline.mjs`(6 行)、`src/fetch/runDetailFetch.mjs`(7 行;其中日誌標籤只有 `itemLabel` 1 行,三個呼叫處共用)、`src/fetch/runListFetch.mjs`(6 行;2026-12-24 重取) | — | `n` 皆為字面數字(40／120／200／300／500)或未給 | 不適用(恆有效;行為不變) |
| `interp1`／`arrGroupByMaxmin`／`arrLookupByMaxmin` | — | — | 不適用:`src/` 無呼叫(站點 0) |

**唯一行為差異(r3pl 實測,806 組 s×n 差分 25 組)**:改前 `oneline` 的 `n` 經 wsemi `isp0int`／`cint` 判定,該判定寬鬆到接受 `'0x10'`、`'0b11'`、`new Number(5)`、`new String('5')`(分別截於 16、3、5、5 字);依 `iseint` count 與 JSDoc「非有效值則不截斷」,此 4 種屬無效,現改為不截斷。其餘 58 種 `n`(共 62 種;有效值、`0`、`'200'`、未給、`null`、`-1`、`1.5`、`Infinity`、`'abc'`、`[]`、`{}`、`5n`、`Symbol` 等)新舊輸出逐字相同。全部站內呼叫端皆傳字面數字,不受影響。

**盤點指令**:`Grep "interp1|arrGroupByMaxmin|arrLookupByMaxmin|strTruncate" src`(0 處);`Grep "strOneline\(" src`(1 處,`oneline.mjs:21`);`Grep "oneline\(" src`(確認 `n` 皆字面數字);新增對上列 wsemi 函數之呼叫須先補檢查並登記於本表。

**測試**:`test/unit-oneline.test.mjs`(72 案:壓平空白、`n` 有效值 24 種、非有效值 38 種〔含上述 4 種〕、新舊逐字差分、第 3 輪嚴格版替身下不拋錯且無效 `n` 不抵達 `strTruncate`、有效 `n` 以數字型別傳入);輔助 `test/tools/strictWsemi.mjs`(嚴格版替身與載入器)、`test/tools/strictWsemiHooks.mjs`(resolve 鉤子;`strTruncate` 改由 `strOneline` 間接匯入後,鉤子使 `strOneline` 帶同一查詢字串重新解析,替身才換得到)、`test/tools/legacyOneline.mjs`(改前版與其依賴之寬鬆 `strTruncate`,**自足**:改前 `isp0int`／`cint`／`strleft`／`isestr` 之判定語意內嵌,零 wsemi import)。指令 `npx mocha --no-parallel test/unit-oneline.test.mjs --timeout 180000`(經 `quiet-run --lock`)。修前紅:改前碼 7 案轉紅(5 案為 4 種寬鬆 `n` 與差異案,2 案為嚴格版下拋錯與無效 `n` 抵達 `strTruncate`);變異 15 個全數轉紅(拿掉檢查、回空字串、不轉數字、用途 safe／index／timer、isenum 取代、預設值、trim、壓平、截長 +1、檢查反向、包裝物件解包)。

**改前參考須自足(2026-11-19 補)**:測試中凡以「改前實作」作差分基準者,其語意(含判斷、轉型、截取)須內嵌於 `test/tools/`、不得呼叫現行 wsemi 函數——wsemi 升版(如 1.9.69 之 W-20:判斷函數只收原始值)會使基準之輸出隨之改變,差分即失去「改前」之意義。站點全集與判準(2026-11-19):`test/tools/legacyOneline.mjs`(已套:自足,零 wsemi import);`test/tools/strictWsemi.mjs`(刻意不套:第 3 輪契約替身,非改前參考,其判定即契約本體 `iseint` count,與產品同源);`test/unit-default-impl.test.mjs`、`test/unit-run-logger.test.mjs` 之 `genClockTZ`(不適用:為注入產品之時鐘輸入,非參考實作);`test/unit-identity-dedup.test.mjs`(不適用:參考實作用 node crypto,不呼叫 wsemi)。盤點指令:`Grep "^import .*wsemi" test`(命中 6 處、3 檔:`strictWsemi` 4、`unit-default-impl` 1、`unit-run-logger` 1;`legacyOneline` 0);新增改前參考時,命中 `test/tools/legacy*.mjs` 須為 0。比對指令(內嵌版對真舊版):`npm pack wsemi@1.9.44` 與 `@1.9.68` 解到 `./tmp/`,以改前呼叫鏈(`isestr`／`isp0int`／`cint`／`strleft`)對內嵌版跑 13 種字串 × 756 種 `n`,逐字相同(差異 0)。

## R9 數值設定之判讀集中於一處(`src/util/numSetting.mjs`;2026-12-22)

**規則**:逾時、重試、延遲、併發、截止、保留、字數／筆數上限等「數值設定」之判讀,全套件只有 `src/util/numSetting.mjs` 一份(內部件,**不**由 `WDataPipeline.mjs` 匯出);各站不自寫 `Number.isFinite`／`Number.isInteger`／`Math.max(0, Number(x) || 0)` 之判斷。判讀統一取 wsemi `iseint`／`isenum`:接受十進位數字字串並轉為數字;不收 `'0x10'`、`Infinity`、`NaN`、包裝物件、BigInt;整數類不收小數與負數、計時類不收逾 2147483647 者(Node 對逾者改以 1 毫秒觸發,反而立即逾時)。種類表 `KINDS` 為 `Map`(不用物件字面值,避免查表走到原型鏈,見 R10)。

**兩種處置,由站點性質決定,不由值決定**:①**定義期欄位**(`defineFetcher`／`defineStage`／`definePipeline` 建構時給定者)給了而無效 → `defNum` 拋 `ContractError`,訊息 `invalid <名稱>: must be <種類描述>`(不含傳入值;`reserveMsOf` 為組裝時給定之保留值,同屬此類,惟錯誤類別沿用該函數既有之 `Error`);②**執行期選項**(`runListFetch`／`runDetailFetch`／`mapLimit`／`createContext`／`reserveOf`／`budgetOf` 之 `capMs`／`capSeat`／`canStart`／`deadlineMsOf` 之 `marginMs`／`floorMs`／`acquireLock`／`inspectLock` 等)給了而無效 → `readNum` 視同未給、取預設,於開工前判一次(規格 K3);③**必給參數**(`deadlineMsOf` 之 `limitMin`)未給或無效 → `needNum` 拋(類別 `Error`,與該函數既有類別一致)。三者皆:`undefined`／`null` ＝預設(V5);`0` 之意義由各站定義(逾時、重試、截止為「不限／不重試」),不在此改寫。

**種類表**:`timeoutMs`／`retryDelayMs`(整數 0～2147483647 毫秒)、`retries`(整數 ≥ 0)、`concurrency`(整數 ≥ 1,預設 1)、`deadlineMs`(安全整數 ≥ 0)、`staleMs`(整數 ≥ 1,預設 3600000)、`count`(整數 ≥ 0)、`ms`(非負數,可小數)、`posMs`(正數)、`minutes`(非負數)。

**站點全集與判準**(2026-12-22,行號 2026-12-24 重取;判讀前 → 後;「測試案」欄之站點名同 `test/unit-numeric-settings.test.mjs` 之表):

| 站點(`src/` 下) | 設定 | 種類／處置 | 判讀前 | 判讀後 |
|---|---|---|---|---|
| `fetch/defineFetcher.mjs:56` | `timeoutMs` | `timeoutMs`／定義期 | 非負整數否則拋(訊息回顯傳入值);字串、`null` 皆拋;逾 2147483647 放行 | 數字字串收;逾上限、小數、負數、`Infinity`、`'0x10'` 拋;`null` ＝預設 |
| `fetch/defineFetcher.mjs:57` | `retries` | `retries`／定義期 | `Math.max(0, Number(x) \|\| 0)`:`Infinity` 永遠重試、`1.5`、`'0x10'`→16 皆放行,負數靜默成 0 | 同上(無效即拋) |
| `fetch/defineFetcher.mjs:58` | `retryDelayMs` | `retryDelayMs`／定義期 | 同 `retries` 之 `Math.max(0, Number(x) \|\| 0)` | 同上 |
| `core/defineStage.mjs:73` | `timeoutMs` | `timeoutMs`／定義期 | 同 `defineFetcher.timeoutMs` | 同 `defineFetcher.timeoutMs` |
| `core/definePipeline.mjs:142` | `deadlineMs` | `deadlineMs`／定義期 | 有限且 > 0 否則靜默視為不限(負數、字串被吞) | 無效即拋;`0` ＝不限 |
| `core/definePipeline.mjs:143` | `timeoutMs` | `timeoutMs`／定義期 | `isFinite ? v : 0` | 無效即拋 |
| `core/context.mjs:33` | `deadlineMs` | `deadlineMs`／執行期 | 有限且 > 0 否則不設限 | `readNum`,無效視同未給(仍為不設限;是否改為警告待主控裁示) |
| `fetch/runListFetch.mjs:88` | `concurrency` | `concurrency`／執行期 | `Math.max(1, Number(x) \|\| 1)`:`Infinity` 全開並行、`'0x10'`→16 | 無效 → 1 |
| `fetch/runListFetch.mjs:89` | `timeoutMs` | `timeoutMs`／執行期 | 未檢查(`fetcher.timeoutMs \|\| opt.timeoutMs \|\| 0`) | 無效 → 0(不限) |
| `fetch/runDetailFetch.mjs:53` | `concurrency` | 同 `runListFetch.mjs:88` | 同左 | 同左 |
| `fetch/runDetailFetch.mjs:54` | `timeoutMs` | 同 `runListFetch.mjs:89` | 同左 | 同左 |
| `fetch/itemContract.mjs:112` | `maxTextChars` | `count`／執行期 | `Number.isFinite`(小數、負數放行) | 無效 → 0(不截) |
| `fetch/itemContract.mjs:216` | `maxItems` | `count`／執行期 | `Number.isFinite && > 0` | 無效 → 0(不限) |
| `fetch/itemContract.mjs:279` | `minTextChars`(`runDetailFetch` 經 `normalizeContent` 傳入) | `count`(預設 1)／執行期 | `Number.isFinite`(小數、負數放行) | 無效 → 1 |
| `util/mapLimit.mjs:33` | `limit` | `concurrency`／執行期 | `Math.max(1, Number(x) \|\| 1)` | 無效 → 1;`opt` 非物件(含 `null`)亦視同未給 |
| `budget/deadline.mjs:59` | `limitMin`(必給) | `minutes`／必給 | `Number.isFinite && >= 0` 否則拋(訊息回顯傳入值);數字字串被拒 | 數字字串收;訊息 `invalid limitMin: must be a non-negative number (minutes)` |
| `budget/deadline.mjs:63` | `marginMs` | `ms`／執行期 | `Number.isFinite && >= 0`(字串靜默取預設) | 數字字串收;無效 → 預設 360000 |
| `budget/deadline.mjs:64` | `floorMs` | `posMs`／執行期 | `Number.isFinite && > 0`(字串靜默取預設) | 數字字串收;無效 → 預設 600000 |
| `budget/budget.mjs:102` | `reserveMs`(`reserveOf`) | `ms`／執行期 | 非有限或 < 0 → 0 | 數字字串收;無效 → 0 |
| `budget/budget.mjs:131` | `reserveMsOf(v)` 之非函數值(各選配段 `opt.reserveMs`、組裝者 `deps.reserveMs`) | `ms`／定義期(拋 `Error`,與該函數既有類別一致) | `Number.isFinite && >= 0` 否則拋 `<where> 須為非負毫秒數或 (ctx) => 毫秒數，收到 <值>`(回顯傳入值);數字字串被拒 | 數字字串收;無效拋 `invalid <where>: must be a non-negative number (milliseconds)`(不回顯傳入值) |
| `budget/budget.mjs:128` | `reserveMsOf(fn)` 之函數回傳值 | `ms`／必給(拋 `Error`) | 同上之 `<where> 函數須回傳非負毫秒數，收到 <值>` | 數字字串收;無效於呼叫時拋 `invalid <where> function result: must be a non-negative number (milliseconds)` |
| `budget/budget.mjs:62` | `capMs(ms)` 之請求值 | `posMs`(預設 0)／執行期 | `Number.isFinite(ms) && ms > 0`:數字字串被當成「無要求」 | 數字字串收;非正數與無效值仍為「無要求」(以剩餘為上限);無截止時仍原樣回傳 `ms` |
| `budget/budget.mjs:74` | `capSeat` 之席位 `budgetMs` | `posMs`(預設 0)／執行期 | 同 `capMs` 之判斷 | 數字字串收;無效者以剩餘為預算 |
| `budget/budget.mjs:107` | `reserveOf.canStart(minMs)` 之門檻 | `posMs`(預設 0)／執行期 | `Number.isFinite && > 0` 否則 0(字串被當 0) | 數字字串收;無效 → 0 |
| `lock/executionLock.mjs:117` | `staleMs`(`callerStaleOf`,`inspectLock`／`acquireLock` 共用) | `staleMs`／K3 例外(規格 §11 之心跳失效判定:決定何時接管並刪除他人之鎖檔;主控 2026-12-22 更正任務書) | `ispint ? cint : 3600000`:`'0x10'`→16;`Infinity`、逾 4294967295 者亦被放行(修前紅案可證) | 未給取 3600000;給了而無效(0、負數、小數、`Infinity`、`'0x10'`、逾 4294967295)即拋 `invalid opt.staleMs: must be a positive integer (milliseconds)`,先於讀寫鎖檔;opt 非一般物件拋 `invalid opt: must be a readable object`(`defNum` 以 `Error` 類別,`optOf`) |

共 25 處呼叫;資料驅動測試涵蓋 26 格(`runDetailFetch.minTextChars` 與 `normalizeContent.minTextChars` 同走 `itemContract.mjs:279`,`inspectLock`／`acquireLock` 之 `staleMs` 同走 `executionLock.mjs:117`,`reserveMsOf` 之函數回傳值另以 `unit-budget` 之 `[unit-budget:84]` 與 `unit-invalid-param-messages` 之案覆蓋)。

**`0` 為不設限,「已用盡」與「有沒有給」另以內部旗標傳遞,不改公開選項之意義(2026-12-24)**:①父管道時間已用盡時,子管道之剩餘為 0,但公開之 `deadlineMs: 0` 是不設限,故 `definePipeline` 以內部選項 `__budgetMs` 交給 `createContext`(有限值即為截止,0 為已用盡);②抓取器之 `timeoutMs` 明給 `0` 為不設限、不套用全域值,`defineFetcher` 以 `__hasTimeoutMs` 記是否有給,`attemptTimeoutOf(fetcher, globalTimeoutMs)` 據以取值(使用端以展開改寫 `timeoutMs` 為正數者照改寫值)。取值只有 `attemptFetch.mjs:15` 一處,由兩個抓取流程於呼叫時代入(`runListFetch.mjs:127`、`runDetailFetch.mjs:79`);`attemptFetch` 對第 4 參數照值使用,不看抓取器自身之宣告(深層路徑直接呼叫者給多少就是多少)。盤點:`Grep "attemptTimeoutOf\(" src`(程式碼 3 處:定義 1、呼叫 2)。測試:`unit-stage-policy` 之 `[deadline:…]`、`unit-fetch-inputs` 之 `[timeout:…]`。

**刻意不套(非「設定」或受他規則約束)**:

| 站點 | 理由 |
|---|---|
| `budget/budget.mjs:47,61,63,105`(`budgetOf.remainingMs` 對 `ctx.remainingMs()` 回傳之判讀、無截止之判斷、`capMs` 之封頂算術、`reserveOf.remainingMs` 之扣保留;皆為 `Number.isFinite` 或 `Math.max`) | 輸入為脈絡(`ctx`)提供之剩餘時間而非「設定」,且為內部算術;`ctx.remainingMs` 之回傳判讀屬審計 PL22(D 類,不在本輪範圍) |
| `budget/deadline.mjs:34,66` | `parseIsoDuration` 之 `Number(m[n])` 為正規式擷取之數字字串;`Math.round/max` 為由已驗證值推導之內部算術 |
| `core/context.mjs:36,65`、`core/definePipeline.mjs:186`、`util/mapLimit.mjs:62` | 由已驗證值推導之內部算術(內部剩餘預算 `__budgetMs`、剩餘時間、取較小預算、`Math.min(limit, 筆數)`) |
| `lock/executionLock.mjs:217,219,220`(含 `cint`／`ispint` 之 import) | 讀鎖檔內容(`tok.pid`、持鎖者宣告之 `staleMs` ≤ 7 天、`tok.at`)之判定,資料來自檔案而非設定,語意屬 R5 |
| `dedup/identity.mjs:30` | 自訂 `identityOf`、`keyOf` 之回傳是否為有限數字(`Number.isFinite`;R15),不是設定 |
| `fetch/attemptFetch.mjs:15,40,53,54` | 讀的是 `defineFetcher` 已於定義期驗過之 `fetcher.timeoutMs`／`retries`／`retryDelayMs`;重試等待改用 wsemi `delay(ms)` |

**盤點指令**(寫入或改計數時須實跑):①`Grep "readNum\(|defNum\(|needNum\(" src`,排除 `src/util/numSetting.mjs` 後**恰 25 處**(`budget` 6、`deadline` 3、`context` 1、`definePipeline` 2、`defineStage` 1、`defineFetcher` 3、`itemContract` 3、`runDetailFetch` 2、`runListFetch` 2、`executionLock` 1、`mapLimit` 1);②`Grep "Number\.isFinite|Number\.isInteger|Number\.isSafeInteger|Math\.max\(|Math\.min\(|\bispint\b|\bisp0int\b|\bcint\b|parseInt|parseFloat|Number\(" src`,排除 `src/util/numSetting.mjs` 後**恰 16 處**,且全落在上表「刻意不套」所列之站點(`budget` 4、`deadline` 2、`context` 2、`definePipeline` 1、`identity` 1、`executionLock` 5〔2 處 import、3 處程式碼〕、`mapLimit` 1);命中不在該表者,即為新增之自寫判讀,須改走 `numSetting` 或登記於該表;③`Grep "^import" src/util/numSetting.mjs`(恰 3 處:`wsemi/src/iseint.mjs`、`wsemi/src/isenum.mjs`、`../core/errors.mjs`);④`Grep "numSetting" src/WDataPipeline.mjs`(0 處,不匯出)。

**新增數值設定時**:先選種類(必要時於 `KINDS` 增列並補測試),再依「定義期／執行期／必給」擇一函數;不得於站內自寫判讀。

**測試**:`test/unit-numeric-settings.test.mjs`(26 站 × 11 類輸入〔未給、有效數字、數字字串、`0`、負數、小數、`Infinity`、`NaN`、`'0x10'`、逾上限、非數字;小數型之 8 站略逾上限格〕之資料驅動案,另含 `retries`／`retryDelayMs` 之行為案與站數守門案)、`test/unit-budget.test.mjs`(`[unit-budget:84]`、`[unit-budget:100]`:`reserveMsOf` 之訊息與數字字串、`capMs`／`capSeat`／`canStart` 之數字字串)、`test/unit-numsetting.test.mjs`(輔助件本身 25 案:十種類、包裝物件、未知種類名含原型鏈名稱、不由主入口匯出)、`test/unit-mutation-supplement.test.mjs`(機械變異檢查之補案 46 案:各種類之訊息字面值與下界、`capMs`／`capSeat`／`canStart` 之邊界、`createContext`／`definePipeline`／`defineFetcher` 之設定轉交與訊息、逾時優先序、`withCollections` 之屬性描述等)。修前紅:對修前 `src/` 副本跑同一批測試,上列各站之「字串、小數、`Infinity`、`'0x10'`、逾上限、負數」格大量轉紅(詳見本輪修正報告之案名清單)。

## R10 以使用者給定之字串查表,只認表自身之鍵(2026-12-22)

**規則**:凡以使用者或呼叫端給定之字串(主鍵策略名、抓取器角色、階段 `onError`、集合名等)查表者,一律查 `Map`／`Set`,或以 `Object.hasOwn(表, 名)` 先判自有鍵再取值;不得 `表[名]` 直取(`'toString'`、`'constructor'`、`'__proto__'` 等繼承名稱會取到非預期之函數)。未知名稱拋既有 `ContractError`,訊息列出可用名稱而不回顯所給之值;非字串之名稱(陣列、包裝物件、`Symbol` 等)不經 `String()` 轉型,一律視為未知。**why**:`keyOf: 'toString'` 曾取到 `Object.prototype.toString`,所有項目之主鍵同為 `[object Undefined]`,下游去重靜默地把整批判為重複(審計 PL-D1)。

**站點全集與判準**(2026-12-24 重取行號):`dedup/keyOf.mjs:79-80`(`Object.hasOwn(keyStrategies, keyOf)` 後才取值:已套);`dedup/openCollection.mjs:348`(`opt.cls[n]` 之 `n` 取自 `Object.keys(opt.cls)` 之自有鍵,且 `cols` 以 `Object.defineProperty` 建立以保留 `'__proto__'` 名稱:已套);`fetch/defineFetcher.mjs:48`(`ROLES` 為 `Set`,`.has`:已套);`core/defineStage.mjs:18`(`onError` 直接比對兩個字面值:不適用);`core/context.mjs:31,54,56`(`bag` 為 `Map`,以 `get`／`set` 存取:已套);`fetch/fetcherRegistry.mjs:24`(`Map`:已套);`util/logger.mjs:19`(`log[name]` 之 `name` 為程式內寫死之 `info`／`warn` 等,不來自使用者:不適用);`util/labelOf.mjs:14`(`rec?.[k]` 之 `k` 為兩個抓取流程寫死之欄位名:不適用;不在下列盤點式內)。

**盤點指令**:`Grep "keyStrategies\[" src`(恰 1 處,`keyOf.mjs:80`,其前一行須有 `Object.hasOwn`);`Grep "\b[A-Za-z_]\w*\[(?:name|id|key|keyOf|kind|role|cl|n|k|type|opt\.\w+|spec\.\w+)\]" src`(恰 4 處:`keyOf.mjs:80`、`openCollection.mjs:247`〔`rs[k]`,`k` 為陣列索引:不適用〕、`openCollection.mjs:348`、`logger.mjs:19`,逐一對照上列判準)。

**測試**:`test/unit-key-strategy.test.mjs`(18 案:原型鏈名稱、非字串名稱、`Object.create(null)`、自有鍵順序與回傳、訊息不回顯、`withCollections` 之 `'__proto__'` 名稱,以及 `raw`／`asis`／`normalized`／`unwrapped` 四策略對 15 種輸入〔中文、大小寫混雜、結尾斜線、查詢字串等〕之主鍵逐字不變之金標準案)。修前紅:原型鏈名稱各案。

## R11 無效參數之訊息:`invalid <名稱>: must be <種類描述>`,不回顯傳入值(2026-12-22)

**規則**:公開函數與建構時對無效參數拋出之錯誤,訊息一律為英文 `invalid <名稱>: must be <種類描述>`(規格 V19),`<名稱>` 為程式內寫死之欄位名(或由程式員給定之 id／階段名),**不含**傳入之值(路徑、網址、資料內容;規格 V20);不得讓無效參數洩為內部 `TypeError`(如對 `undefined` 取屬性)。**例外**:受規則帳本 R5 釘住之字面不改(`inspectLock／acquireLock 需要 file（鎖檔路徑字串）`、`createRunLogger 需要 root`、`createLogger 需要 { dir, clock }` 等、取鎖失敗之各訊息、「本行程已持有此鎖（&lt;file&gt;）：同一行程內不可重複取得」);各站之逐來源／逐項營運標籤(`來源[…]`、`內文[…]` 日誌與 `no-fetcher` 結果訊息,屬營運紀錄而非參數檢核)暫不改,待主控裁示。`reserveMsOf` 之訊息於 2026-12-22 起已依本規則改寫(見 R9),下游釘住其舊訊息之測試須連帶更新(見〈破壞性變更紀錄〉)。**`opt` 之形態**(規格 V4):`opt` 須為一般物件;站點全集(已套,`isPlainObj`):`log/runLogger.mjs:60,168`(R5 差異⑤)、`budget/deadline.mjs:60`(`deadlineMsOf`,審計 PL6)對陣列、類別實例、`Map` 等視為未給;`lock/executionLock.mjs:100`(`optOf`,`inspectLock`／`acquireLock` 共用)則拋 `invalid opt: must be a readable object`(其 `staleMs` 決定何時接管他人之鎖,不得靜默取預設);**`opt === null` 之容錯**(原對 `null` 洩內部 `TypeError`,現視同未給;只收斂 `null`,類別實例等仍照既有行為被讀取,待主控裁示是否一併收斂至 `isPlainObj`):`core/context.mjs:27`、`core/definePipeline.mjs:529`(`runPipeline`)、`dedup/createSeenStore.mjs:44`、`dedup/openCollection.mjs:175`、`fetch/itemContract.mjs:82,179,245`、`fetch/runDetailFetch.mjs:48`、`fetch/runListFetch.mjs:83`、`util/normalizeUrl.mjs:35`(共 8 檔 10 處);`util/mapLimit.mjs:32` 原即容錯 `null`／非物件(`opt !== null && typeof opt === 'object'`),類別實例仍被讀取,同上待裁示;`lock/executionLock.mjs:217` 之 `isobj(tok)` 為判讀鎖檔內容(檔案資料)而非 `opt`,不屬本規則。**盤點指令**:`Grep "isPlainObj\(" src`(4 處)、`Grep "opt === null" src`(11 處,含 `executionLock.mjs:97` 之 `optOf`)、`Grep "typeof opt (===|!==) 'object'" src`(1 處,`mapLimit.mjs:32`)。**測試**:`test/unit-invalid-param-messages.test.mjs` 之 P3-e(`isPlainObj` 站,含 `deadlineMsOf`)與 P3-f(10 站 `opt = null`)。

**站點全集與判準**(2026-12-24):已套 `deadline.mjs:33`(`invalid duration`)、`numSetting.mjs:86,105`(`invalid <name>`)、`defineStage.mjs:19,22,24,26`(R14;依序為 `onError`、`always`、`when`、`summary`)、`definePipeline.mjs:343` 與 `fetcherRegistry.mjs:63`(R12 之回傳值)、`identity.mjs:32`(R15 之自訂 `identityOf`、`keyOf` 回傳)、`defineFetcher.mjs:48,51`(`role`、`match`)、`itemContract.mjs:101`(`invalid url: must be an http or https URL`)、`listOf.mjs:20,39,57`(R16;後兩者為元素之 `<清單名>[i]`:39 為不是物件,清單名為 `items`;57 為 `must not be a Promise`,清單名為 `rawItems`)、`normalizeUrl.mjs:14`(`opt.dropParams`)、`executionLock.mjs:101`(`must be a readable object`)、`runLogger.mjs:175,179`(`clock.stamp8` 與其回傳)、`openCollection.mjs:269,294`(`fields`、`rec`)、`createSeenStore.mjs:134,151`(`toRecord result (items[i])`,及同一行之 `x`、`fields`;皆於任何寫入之前)與 `openCollection.mjs:181`、`runLogger.mjs:35`(後二者經 wsemi `chkPath`)、`runListFetch`／`runDetailFetch` 之 `invalid opt.sources`／`invalid opt.items`;刻意不套見上。

**盤點指令**:①`Grep "invalid [^\`'\"]*: must " src` 全部 42 處,其中 18 處為 JSDoc／註解,**程式碼 24 處**(`deadline` 1、`definePipeline` 1、`defineStage` 4、`createSeenStore` 2、`identity` 1、`openCollection` 2、`defineFetcher` 2、`fetcherRegistry` 1、`itemContract` 1、`executionLock` 1、`runLogger` 2、`listOf` 3、`normalizeUrl` 1、`numSetting` 2);②`Grep "invalid opt\.(sources|items): " src`(2 處,`runListFetch.mjs:106`、`runDetailFetch.mjs:63`);`openCollection` 之訊息由 wsemi `chkPath` 產生,不在上列式內。

**測試**:`test/unit-invalid-param-messages.test.mjs`(各站訊息之精確比對與「不回顯傳入值」之案,另含 `[R5-pin]` 區塊釘住不改之字面)。

## R12 使用端函數回傳之布林只認 `true`／`false`(2026-12-24)

**規則**:階段之 `when` 與抓取器之 `match` 決定「這段跑不跑」「由誰抓」,回傳值只認 `true`、`false`,其他值(含漏寫 `return` 之 `undefined`、`0`、`1`)一律為 `ContractError`,訊息 `invalid return value of <何處>: must be a boolean`。why:以真假值判讀時,非同步函數回傳之 Promise 恆為真,條件形同虛設;漏寫 `return` 則整段靜默不跑。

| 站點 | 同步性 | 非布林與拋錯之處置 | 狀態 |
|---|---|---|---|
| `core/definePipeline.mjs:341` `st.when(ctx)` | `await`;於該階段之 `try` 內、時間預算判定之前 | 該階段失敗,照 `onError`,`always` 段照跑,report 照回 | 已套 |
| `fetch/fetcherRegistry.mjs:60` `f.match(target, ctx)` | 同步(`resolve` 為同步函數) | `resolve` 拋 `ContractError`;回傳 Promise 者先經 `muteReject`,不留未處理之 rejection(R16) | 已套 |

`when` 不受 `timeoutMs` 限制、不計入 `rec.ms`(失敗時 `rec.ms` 為 `when` 之耗時);會查外部資料者由使用端自帶時限。`runListFetch` 之 `filter` 為既有之陣列篩選,不屬本規則。

**盤點指令**:`Grep "\.when\(|\.match\(" src`(3 處:上列 2 處,另 `budget/deadline.mjs:32` 為字串之 `match`,不適用)。

**測試**:`test/unit-stage-policy.test.mjs`(`[when:…]`)、`test/unit-fetch-inputs.test.mjs`(`[match:…]`)。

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

## R15 鍵之轉換一律 wsemi `cstr`(2026-12-24)

**規則**:去重之自然鍵、主鍵與集合層之 `id`,轉字串一律用 `cstr`,不用 `String()`;值取自項目欄位者(可能為陣列)一律經 `dedup/keyText.mjs` 之 `keyText`,契約層與身分層共用同一函數,不各寫;自訂 `identityOf` 之回傳以同檔之 `unwrapOne` 取陣列之元素,再依下述〈自訂函數之回傳〉判讀。why:`String()` 把任何物件轉成 `'[object Object]'`,XML 解析所得之 `{ '#text': 'g1' }` 與 `{ '#text': 'g2' }` 得同一個鍵,第 2 筆起全被當成重複而丟掉。

`cstr` 與 `String` 之差異(實跑):**相同**者為字串、數字(含 `-0`→`'0'`、`1.5`、`1e21`、`2**53+2`、`±Infinity`)、BigInt、`Symbol`、`[]`;`cstr` 得**空字串**者為 `NaN`、布林、`Date`、一般物件、非空陣列、`URL` 實例、函數、自帶 `toString` 之物件。故字串與數字之鍵逐字不變,布林與 `Date` 不再能當鍵。

**陣列**(`keyText`、`unwrapOne`):只含一個元素且該元素為字串或數字者,取其文字(XML 解析器常把每個欄位包成陣列;與改用 `cstr` 之前之主鍵逐字相同,`url` 為陣列者同此);空陣列、多元素、元素為其他型別者視為沒有鍵(以逗號相接之文字不是任何一筆資料之識別)。

**主鍵能否入庫只有一個判準 `dedup/idProblem.mjs` 之 `idProblem`**:轉字串並 trim 後,空、超過長度上限、含 NUL 或孤立代理字元(後兩者取 wsemi `chkOrmStr`)者回原因字串(不含主鍵內容)。契約層(`normalizeItem`)與檢測層(`createSeenStore` 之 `split`)據以列入 `invalid` 並附原因、不拋錯,集合層(`assertId`)據以拋 `ContractError`。why:儲存層對整批寫入之任一筆不合格即全部拒收,一筆壞資料會使同來源其餘項目每輪都入不了庫。同理,`normalizeItem` 之文字欄位以 `toWellFormed()` 換掉孤立代理字元、`maxTextChars` 之截斷不從代理對中間切開;`extra`、`toRecord` 所加之欄位原樣保留,由使用端自負。

| 站點 | 得空字串或無法入庫之後 | 狀態 |
|---|---|---|
| `fetch/itemContract.mjs:94` 項目之 `key`(`keyText`) | 退回以網址識別;皆無者為無效項目 | 已套 |
| `fetch/itemContract.mjs:96` 陣列形式之 `url`／`link`／`href`(`keyText`) | 視為沒有網址 | 已套 |
| `fetch/itemContract.mjs:37` 項目之 `id`(`idProblem`;為空者 `charProblem`) | 列為無效項目,附原因 | 已套 |
| `dedup/createSeenStore.mjs:70` `split`(`idProblem`;為空者 `charProblem`) | 列入 `invalid`,附原因 | 已套 |
| `dedup/createSeenStore.mjs:159` `mark`(為空者 `charProblem`) | 拋 `ContractError`,訊息帶原因 | 已套 |
| `dedup/identity.mjs:27` 自訂 `identityOf` 與策略函數之回傳(`returnedKey`) | 見下表 | 已套 |
| `dedup/identity.mjs:18` `key`／`canonicalUrl`(`keyText`) | 落到下一順位;皆無者自然鍵為空,呼叫端判無效 | 已套 |
| `dedup/identity.mjs:59-60` `item.url`(陣列經 `keyText`) | 一般物件視為沒有;`URL` 實例照舊可用(經 `normalizeUrl` 轉字串) | 已套 |
| `dedup/keyOf.mjs:33,41,44,47` 四策略(`cstr`) | 皆得空字串(`str2sha` 對空字串回空字串,不會成為共用之雜湊);正規路徑於算主鍵前已擋下空鍵 | 已套;陣列亦得空字串:取元素只在契約層與身分層,策略函數收到者已為字串 |
| `dedup/openCollection.mjs:20-26` `assertId`(`idProblem`)、`:205` `get` | 拋 `ContractError` | 已套 |
| `fetch/itemContract.mjs:10` `str`(`title`、`time` 等非鍵欄位) | — | 刻意不套:`time` 為 `Date` 者現得日期文字,改 `cstr` 會變空字串 |

**主鍵不變**:字串輸入是否包成 `{ url }`,仍以 `identity.mjs` 內之前綴比對 `looksLikeUrl` 決定,不用較嚴之 `isHttpUrl`,否則少數字串之主鍵會改變而與既有資料庫對不上。`dropParams` 之預設樣式同理不改。

**自訂函數(`identityOf`、`keyOf`)之回傳(2026-12-24)**:只由 `identity.mjs` 之 `returnedKey` 判讀,契約層、檢測層與 `mark` 皆取其結果。`identityOf` 另先經 `unwrapOne`:只含一個字串或數字之陣列取其元素(元素為空字串者即沒有自然鍵);`keyOf` 收到者已為文字,回傳陣列一律拋錯。

| 回傳 | 處置 |
|---|---|
| 字串 | `keyOf` 逐字為主鍵;`identityOf` 修剪後為自然鍵 |
| 有限數字(含 `0`)、BigInt、`Symbol` | 以 `cstr` 之文字為鍵 |
| `undefined`、`null`、`false`、空字串、純空白 | 沒有鍵,該筆列入 `invalid` |
| Promise、物件、陣列、`true`、函數等轉不出文字者,以及 `NaN`、`Infinity` | 拋 `ContractError` `invalid return value of <identityOf 或 keyOf>: must be a string or a finite number` |
| 過長、含 NUL 或孤立代理字元之文字 | 由 `idProblem` 判,該筆列入 `invalid` |

why:轉不出文字者是函數寫錯(多為漏寫 `await`),每一筆都會如此;列入 `invalid` 會使整批安靜地不入庫而來源仍為成功。`Infinity` 轉得出文字,但各筆會共用同一個鍵。`false` 例外:它來自 `(it) => isestr(it.extra?.guid) && it.extra.guid` 這類短路寫法,意思就是這一筆沒有鍵。拋錯之前,回傳值為陣列者對其元素(含巢狀一層)、其餘者對其本身接上空的 `catch`(R16)。

**主鍵算不出之原因(2026-12-24)**:主鍵為空而自然鍵含不能入庫之字元者(`str2sha` 對含孤立代理字元之文字回空字串),原因取 `charProblem(自然鍵)`,不寫成沒有自然鍵。`charProblem` 為 `idProblem` 中只看字元之一段;不直接以 `idProblem` 判自然鍵,因雜湊類策略之自然鍵不受長度限制,過長者會得到「請改用雜湊」之錯誤指引。

**單一項目之欄位轉不出文字(2026-12-24)**:`normalizeItems` 逐項接住欄位轉換(`convertItem`)之拋錯,該項列入 `invalid`,原因為固定字樣「項目欄位無法轉為文字」;`normalizeItem` 單獨呼叫者維持拋錯。不在接住之範圍者:`ContractError`(`dropParams` 無效)與主鍵之計算(`identify`;自訂 `identityOf`、`keyOf` 拋錯或回傳不是鍵),兩者為設定寫錯,仍使該來源失敗。

**來源記錄之欄位轉不出文字(2026-12-24)**:`opt.source` 之 `id`、`name`、`kind`、`lang` 與 `opt.fetcherId` 由 `sourceTexts` 於逐項迴圈之前轉換(`itemContract.mjs:185`;`normalizeItem` 同用),拋錯照舊外拋,該來源記為失敗並帶原因,有無項目皆同;逐項之 `try` 只涵蓋項目自己之欄位。why:在逐項之內轉者,整批項目列入 `invalid` 而來源仍為成功。**維持現狀**:找抓取器在開工之前,來源或項目之 `fetcher` 轉不出文字者,以及 `kind` 轉不出文字而未指名抓取器者,整輪拋錯(設定寫錯,同抓取器找不到之處置)。

**日誌標籤不得拋錯(2026-12-24)**:兩個抓取流程之日誌標籤一律由 `util/labelOf.mjs` 之 `labelOf(rec, keys, dflt)` 組成,依序取各欄位之文字,空值、讀取即拋錯或轉不出文字者改用下一個,全部不行者用固定字樣。欄位順序:`runListFetch` 為 `name` → `url` → `id`,固定字樣「未命名來源」;`runDetailFetch` 為 `title` → `url`,固定字樣「未命名項目」,再限長 40 字。why:標籤在逐項隔離之外組成,拋錯會使整輪失敗,其他來源或其他篇已完成之結果一併遺失。盤點:`Grep "\blabelOf\(" src`(3 處:定義 1、兩個流程各 1);`Grep "\b(sourceLabel|itemLabel)\(" src`(6 行:各流程皆為工作函數內、`onSettled`、逐項回調失敗之日誌);`src/fetch` 之日誌不得另以 `oneline(x.title …)` 等自組標籤。

**盤點指令**:`Grep "\bcstr\(" src`(9 行:`keyOf` 4、`keyText` 1、`idProblem` 1、`identity` 1、`openCollection` 2);`Grep "\bkeyText\(" src`(5 行:定義 1、`identity` 2、`itemContract` 2);`Grep "\breturnedKey\(" src`(3 行:定義 1、`identityOf` 與 `keyOf` 各 1);`Grep "\bidProblem\(" src`(4 行:定義 1、`itemContract`、`createSeenStore`、`openCollection` 各 1);`Grep "\bcharProblem\(" src`(5 行:定義 1、`idProblem` 1、`itemContract` 1、`createSeenStore` 2);`Grep "\bString\(" src`(20 行,其中註解 5;逐一確認非鍵);`Grep "toWellFormed\(" src`(2 行,皆在 `itemContract`)。

**測試**:`test/unit-key-convert.test.mjs`(`[keyText]`、`[id:…]`、`[text:…]`、`[identity:…]`、`[keyOf:…]` 等);來源記錄之欄位與日誌標籤見 `test/unit-fetch-inputs.test.mjs` 之 `[source:…]`、`[label:…]`;整批不受單一壞項目影響見 `test/unit-identity-dedup.test.mjs`(真實 LMDB)與 `test/unit-collection-write.test.mjs` 之 `[seen:主鍵無法入庫]`、`[seen:雜湊算不出]`、`[seen:keyOf 不是鍵]`;金標準 `test/unit-key-strategy.test.mjs`。

## R16 清單參數:未給為空,非陣列即拒,元素之檢查分兩種(`listOf`、`assertObjects`、`assertNoPromise`;2026-12-24)

**規則**:清單參數一律經 `util/listOf.mjs` 之 `listOf(v, name)`:`undefined`、`null` 為空清單,其餘非陣列拋 `ContractError` `invalid <名稱>: must be an array`。why:漏寫 `await` 而傳入 Promise、傳入 `Set` 時,當成空清單會「處理 0 筆而回報成功」。

**站點**(`Grep "\blistOf\(" src`,6 處:定義 1、呼叫 5):`mapLimit`(`items`)、`runListFetch`(`opt.sources`)、`runDetailFetch`(`opt.items`)、`insertNew`(`items`)、`createSeenStore` 之 `split`(`items`;`admit` 與 `peek` 共用。字串原被逐字元當成項目)。**刻意不套**:`normalizeItems` 對抓取器之回傳,非陣列即拋 `TypeError`(抓取器實作錯誤,該來源記為失敗,非靜默);`definePipeline` 之 `stages` 須為非空陣列,另有訊息。

**元素須為物件**:元素應為本套件已正規化之記錄,或即將寫入之清單,一律經同檔之 `assertObjects(list, name)`,有元素不是物件(判準為 wsemi `isobj`:類別實例與無原型物件為物件;`null`、字串、陣列、Promise、`Map`、`URL` 實例、稀疏陣列之洞皆不是)即拋 `ContractError` `invalid <清單名>[i]: must be an object`。先看完全部元素才處理任何一筆。站點(`Grep "\bassertObjects\(" src`,4 處:定義 1、呼叫 3):`openCollection.mjs:236`(`insertNew`)、`createSeenStore.mjs:67`(`split`)、`runListFetch.mjs:166`(`filter` 之回傳,清單名 `items`;有無 `seen` 皆同;不合者該來源記為失敗)。why:不是物件之元素並非某一筆資料缺欄位,而是函數寫錯(如非同步之 `map` 漏了 `Promise.all`);未給 `seen` 時若不檢查,`undefined` 會當成新增交給後段。**刻意不套**:`runListFetch` 之 `sources` 與 `runDetailFetch` 之 `items` 由「每個元素都要有抓取器」把關;抓取器回傳之陣列見下。

**抓取器回傳之陣列只擋 Promise**:`normalizeItems` 之 `rawItems` 經同檔之 `assertNoPromise(list, name)`(`itemContract.mjs:184`),有元素為 Promise 即拋 `ContractError` `invalid rawItems[i]: must not be a Promise`,該來源記為失敗;判準為 `util/muteReject.mjs` 之 `isThenable`(有可呼叫之 `then`;讀取 `then` 即拋錯者不算;不用 wsemi `ispm`,它看內部標籤,自製者會得 `false`)。其他不是物件之元素(`null`、`undefined`、字串、數字、陣列、稀疏陣列之洞等)逐項判讀,列入 `invalid` 或照常受理(`URL` 實例有 `href`),其餘項目不受影響。why:解析一筆失敗而回 `null` 是單筆資料之問題,為它使整個來源入不了庫,違反〈為何逐項判定而非整批拒絕〉;Promise 則是函數寫錯,每一筆都會如此。

**內文抓取器回傳之 `links` 同判準**:`normalizeContent`(`itemContract.mjs:252`,同以 `isThenable` 判)見任一元素為 Promise,該篇即為 `ok: false`、`reason: 'bad-return'`,訊息為固定字樣;`links` 之其他元素照常過濾。why:略去 Promise 而仍回成功者,連結靜默消失。

**遭拒收之 Promise 不得成為未處理之拒絕(2026-12-24)**:使用端漏寫 `await` 或把函數寫成非同步,而其回傳遭拒收者,拋錯之前先經 `util/muteReject.mjs` 之 `muteReject(v)` 接上空的 `catch`。why:原因已由所拋之錯誤說明,而該 Promise 其後 reject 時沒有人接,Node 預設會結束整個行程。清單由某一元素使整批拋錯者,全部元素逐一接上,不只被指出之那一個:以同檔之 `muteOnThrow(list, fn)` 包住檢查。

| 站點 | 遭拒收之值 |
|---|---|
| `listOf.mjs:19` | 清單參數 |
| `listOf.mjs:37`(`assertObjects`,`muteOnThrow`) | `insertNew`、`admit`、`peek`、`filter` 回傳之陣列,其全部元素 |
| `listOf.mjs:55`(`assertNoPromise`,`muteOnThrow`) | 抓取器回傳之陣列,其全部元素 |
| `itemContract.mjs:253` | 內文抓取器回傳之 `links`,其全部元素(不拋錯而記為 `bad-return`) |
| `runListFetch.mjs:101`、`runDetailFetch.mjs:58`(`muteOnThrow`) | `sources`、`items` 之全部元素(解析抓取器時拋錯者) |
| `runListFetch.mjs:108`、`runDetailFetch.mjs:65` | `strictUnhandled: false` 而沒有抓取器之元素;於開工前即接上,輪到它時可能已晚 |
| `itemContract.mjs:181` | 直接呼叫 `normalizeItems` 時之非陣列回傳 |
| `fetcherRegistry.mjs:62` | `match` 之回傳 |
| `identity.mjs:31` | `identityOf`、`keyOf` 之回傳(`returnedKey`);為陣列者對各元素,含巢狀一層 |
| `budget.mjs:128`(`muteOnThrow`) | `reserveMsOf` 所收函數之回傳 |
| `runLogger.mjs:178` | `createLogger` 之 `clock.stamp8()` 之回傳 |
| `createSeenStore.mjs:133` | `toRecord` 之回傳 |
| `createSeenStore.mjs:153,154` | `mark` 之 `x` 與 `fields`(任一不合即兩者皆接) |
| `openCollection.mjs:23` | `get`、`del`、`patch`、`replace`、`insertNew` 之主鍵 |
| `openCollection.mjs:267,293` | `patch` 之 `fields`(先於主鍵之檢查)、`replace` 之 `rec` |

盤點:`Grep "\bmuteReject\(" src` 去除定義檔後 14 處、`Grep "\bmuteOnThrow\(" src` 去除定義檔後 5 處,全在上表。**不在範圍**:記錄內個別欄位之值為 Promise 者(含抓取結果之 `text`、`links` 本身);設定期之參數(`createFetcherRegistry` 之抓取器清單、`definePipeline` 之 `stages`、`createIdentity` 之 `keyOf` 等);直接把 Promise 當單一參數傳給純函數者(`has`、`normalizeItem`、`normalizeContent`、`normalizeUrl` 等);抓取器逾時之後才回來之結果(無人查看);未被拒收而照常交給抓取器之元素。新增[使用端之值遭拒收而拋錯]之站點須一併處理。

**測試**:`test/unit-fetch-inputs.test.mjs`(`[list:…]`、`[element:…]`、`[links:…]`)、`test/unit-collection-write.test.mjs`(`[input:insertNew]`、`[seen:清單]`);未處理之拒絕以子行程驗離開碼 0 且標準錯誤為空:`test/unit-rejected-promise.test.mjs`(一支表列上表各站,新增站點即加一列)、`[seen:rejection]`、`[list:rejection]`、`[match:rejection]`、`[keyOf:rejection]`。

## R17 外來錯誤之訊息一律以 `errText` 或 wsemi `getErrorMessage` 取得(2026-12-24)

**規則**:使用端函數或 ORM 拋出之值不一定是 `Error`,取其文字不得用 `e?.message`(`throw 'HTTP 429'` 會得空字串,日誌與結果都看不出原因)。

- **抓取層與集合層一律用 `util/errText.mjs` 之 `errText(e)`**:先取 `getErrorMessage`,得空字串時依序取 `errors[0]` 之訊息、非空字串之 `code`,最後為「未知原因」,恆不為空。why:連線失敗常為 `AggregateError`,自身之訊息為空字串,原因在 `errors` 與 `code`。wsemi 之 `getErrorMessage` 日後支援訊息為空之 `AggregateError` 時,本函數可簡化(只留「未知原因」之補底)。
- **管道層(`definePipeline`、`errors`)用 `getErrorMessage(e)`**:`StageError` 另以 `String(cause)` 或「未知原因」補底,不留空訊息。

寫入日誌與結果者另經 `oneline` 限長:結果之 `message` 300 字,日誌 200 字(中止之階段 500、子管道失敗 300、內文失敗 120),逾者截斷並補 `...`。

**盤點指令**:
1. `Grep "\berrText\(" src`(13 行:定義 1〔`errText.mjs:17`〕;集合層 `openCollection.mjs:41,63,132`;抓取層 `runListFetch.mjs:29,135,208,226`、`runDetailFetch.mjs:87,110,116,124,129`)。
2. `Grep "getErrorMessage\(" src`(9 行:`errText.mjs:18,20`、`errors.mjs:28`、`definePipeline.mjs:242,268,298,396,418,421`);`src/fetch`、`src/dedup` 須為 0。
3. `Grep "\.message\b" src`(8 行,皆非外來之拋出值):`definePipeline.mjs:275,295`(鎖介面之欄位)、`definePipeline.mjs:418` 之 `PipelineError` 與 `errors.mjs:48`(本套件自己之錯誤)、`itemContract.mjs:272`、`runDetailFetch.mjs:113`、`runListFetch.mjs:213`(抓取器結果之欄位)、`executionLock.mjs:322`(範例);新增命中須逐一判定。
4. `Grep "settledError" src`:回調是否失敗以 `Object.hasOwn(r, 'settledError')` 判(`runListFetch.mjs:225`、`runDetailFetch.mjs:123`),不看值之真假;使用端可能拋出 `undefined`、`''`、`0`。

**遮罩之範圍**(`Grep "maskDiag(Text|Err)\(" src`,3 行,皆在 `openCollection.mjs`):集合層之寫入錯誤已遮罩,讀取錯誤與主鍵未遮罩。

| 站點 | 內容 | 是否遮罩 |
|---|---|---|
| `dedup/openCollection.mjs:41` `failReason` | 逐筆結果之 `err` | 已遮罩(先取文字再遮罩) |
| `dedup/openCollection.mjs:62-64` `write` | 整批失敗之訊息、`cause`、`code` | 已遮罩(先遮罩再組字) |
| `dedup/openCollection.mjs:132` | `replace` 自檢失敗之訊息 | 已遮罩 |
| `dedup/openCollection.mjs` 之 `get`(204)、`select`(198)、`count`(322) | 讀取之 reject | 未遮罩:原樣外拋(R1) |
| `dedup/openCollection.mjs:47,253,270,298,315,317` 訊息內之 `id=…` | 主鍵 | 未遮罩:定位用;以網址原文當主鍵(`asis` 策略)而網址帶憑證者會出現於訊息 |
| 抓取層與管道層之日誌、結果之 `message`、`report.error` | 外來錯誤之文字 | 未遮罩 |

**測試**:`unit-stage-policy`、`unit-fetch-inputs` 之 `[message:…]`、`unit-fetch-inputs` 之 `[errText]`、`[callback:拋出值]`,`unit-collection-write` 之 `[batch:非錯誤物件]`、`[row:…]`、`[probe:遮罩]`、`[read:原樣]`;長度上限為 `test/unit-message-limit.test.mjs`。

## R18 日誌檔名之各段須為單一檔名片段(2026-12-24)

**規則**:`log/runLogger.mjs` 之 `open(runId, day?, name?)` 與 `createLogger(name)` 所收之名稱,於建資料夾之前以 `assertSegment`(wsemi `chkPath(v, name, { segment: true })`)檢查,不合即拋 `invalid <名稱>: must be …`,不改變現行日誌檔;`day`、`name` 為 `undefined`、`null`、空字串者視為未給。why:`'../../x'` 會寫出日期夾之外;`'job:1'` 於 Windows 寫進替代資料流而檔案大小為 0。

**盤點指令**:`Grep "path\.join\(" src/log`(2 處,其各引數除根目錄外皆已經 `assertSegment`)。

**測試**:`test/unit-log-name.test.mjs`。

## 破壞性變更紀錄

- **本次(w-orm-lmdb >= 1.0.41 起)**:`patch`/`replace` 寫入單筆失敗由靜默改為拋錯;`replace` 改為單一交易原子覆寫;`del` 回傳值語意改為「是否真的刪掉」(刪除不存在 id 回 `false`,原恆回 `true`;失敗改為拋錯,原回 `false`);`replace` 要求注入之 WOrm 支援 `merge:false`(w-orm-lmdb >= 1.0.41),否則拋錯.
- **2026-11-02(r3pl,wsemi 第 3 輪下游先行)**:`oneline` 對 4 種舊寬鬆無效 `n`(`'0x10'`、`'0b11'`、`new Number(5)`、`new String('5')`)由「截斷」改為「不截斷」(依 `iseint` count 與 JSDoc「非有效值則不截斷」);站內呼叫端皆傳字面數字,無影響。詳見 R8.
- **2026-12-22(pl1054;主鍵策略、數值設定、無效參數訊息)**:
  - **主鍵策略查表**(R10):`keyOf` 為 `'toString'`、`'valueOf'`、`'constructor'`、`'__proto__'` 等繼承名稱者,原取到 `Object.prototype` 之函數而使整批項目主鍵相同、靜默誤去重,現與其他未知名稱同拋 `ContractError`;非字串之 `keyOf`(陣列、包裝物件、`Symbol`、數字、布林)原經 `String()` 轉型後查表,現一律視為未知而拋;錯誤訊息改列可用策略名(仍含「主鍵策略」字樣),不回顯所給之值。`raw`／`asis`／`normalized`／`unwrapped` 四策略之主鍵輸出逐字不變(`test/unit-key-strategy.test.mjs` 金標準案)。
  - **數值設定**(R9):`defineFetcher`／`defineStage`／`definePipeline` 之 `timeoutMs`、`retries`、`retryDelayMs`、`deadlineMs` 於定義期給了而非有效值者拋 `ContractError`(`Infinity`、`NaN`、小數、負數、`'0x10'`、逾 2147483647 之計時值;原 `retries`／`retryDelayMs` 靜默收下 `Infinity`、`1.5`、`'0x10'`→16,原 `definePipeline.deadlineMs` 之負數與字串靜默視為不限);數字字串(如 `'1000'`)改為收下並轉為數字(原 `defineFetcher.timeoutMs`、`defineStage.timeoutMs` 拋、`deadlineMsOf`／`reserveOf` 之字串靜默取預設);`null` 視同未給。執行期選項(`runListFetch`／`runDetailFetch` 之 `concurrency`／`timeoutMs`、`mapLimit` 之 `limit`、`createContext` 之 `deadlineMs`、`normalizeItem(s)`／`normalizeContent` 之字數與筆數上限、`deadlineMsOf` 之 `marginMs`／`floorMs`、`reserveOf` 之保留、`acquireLock`／`inspectLock` 之 `staleMs`)給了而無效者取預設(`Infinity`、`'0x10'`、逾上限、小數、負數不再被放行或錯收);`deadlineMsOf(limitMin)` 之 `limitMin` 改收數字字串,無效之訊息改為 `invalid limitMin: must be a non-negative number (minutes)`。`retries` 之上限以 wsemi `iseint` count 為準(0～4294967295,`'1e9'` 亦屬有效),不另設重試次數上限。
  - **訊息**(R11):`defineFetcher` 之 `role`、`defineStage` 之 `onError`、數值欄位、`parseIsoDuration`、`createLogger` 之 `clock`、`openCollection` 之 `path`／`db`／`cl`、`normalizeItem` 之無效網址原因、`runListFetch`／`runDetailFetch` 之 `strictUnhandled` 改為英文 `invalid <名稱>: must be …`,不回顯傳入值(路徑、網址、資料);`createLogger` 之 `clock` 缺 `stamp8` 或 `stamp8()` 回非字串時原拋內部 `TypeError`,現拋 `Error`;`mapLimit(items, fn, null)` 原拋 `TypeError`,現視同未給。
  - **集合名**(R1 區塊以外):`openCollection` 之 `db`／`cl` 另須為單一路徑段(以 wsemi `chkPath` 之 `segment` 判定),`path`／`db`／`cl` 須為非空白字串、不含 NUL(下游預設值皆符合);`withCollections` 以 `Object.defineProperty` 建立 `cols`,`'__proto__'` 名稱不再被吞。
  - **執行鎖**(R5):行程存活判定改用 wsemi `isPidAlive`:只有 `ESRCH` 判死,其餘錯誤(含原判死之 `EACCES`)判活,即「無法判定」由判死改判活(不搶鎖);`ESRCH`、`EPERM`、無效 pid 之結果不變。R5 訊息字面、狀態名、常數與回傳形狀不變。
  - **`opt` 形態**(R5 差異⑤、R11;審計 PL6、PL20;2026-12-24 更正):`createRunLogger`／`createLogger`／`deadlineMsOf` 之 `opt` 為類別實例、`Map`、陣列、繼承鍵者,原被讀取其屬性,現視為未給(`{}`);`inspectLock`／`acquireLock` 對同樣之 `opt` 為拋 `invalid opt: must be a readable object`(原文誤記為視為未給);一般物件與 `Object.create(null)` 不變。例:`acquireLock(file, new Opts({ staleMs: 30 }))` 之 `staleMs` 原為 30、現拋錯;`deadlineMsOf(20, new Opts({ marginMs: 60000 }))` 原為 1140000、現為 840000。另 `createContext`、`runPipeline`、`createSeenStore`、`openCollection`、`normalizeItem`／`normalizeItems`／`normalizeContent`、`runListFetch`／`runDetailFetch`、`normalizeUrl` 之 `opt` 為 `null` 者,原洩內部 `TypeError`,現視同未給(其餘 `opt` 之行為不變)。
  - **保留時間與預算封頂**(R9;審計 PL7):`reserveMsOf` 收數字字串(原拒),無效值之訊息由 `<where> 須為非負毫秒數或 (ctx) => 毫秒數，收到 <值>`／`<where> 函數須回傳非負毫秒數，收到 <值>` 改為 `invalid <where>: must be a non-negative number (milliseconds)`／`invalid <where> function result: must be a non-negative number (milliseconds)`(不回顯傳入值);`'0x10'`、`Infinity`、`NaN`、負數、非數字字串仍拋。`capMs`／`capSeat`／`reserveOf.canStart` 收數字字串(原視為「無要求」或 0),無效與非正數之處置不變;無截止時 `capMs` 仍原樣回傳 `ms`。**下游影響**:下游套件之測試釘住 `reserveMsOf` 舊訊息字面(含回顯傳入值)並以 `'900000'`、`Infinity` 為不合法者,須連帶更新。
  - **未改(待主控裁示)**:各站逐來源／逐項之營運標籤;`mapLimit` 與上列 10 個 `opt === null` 站之 `opt` 為類別實例、陣列等者仍被讀取其屬性(只收斂了 `null`,見 R11)。
- **2026-12-24(晚於 1.0.91;改前、改後與使用端作法逐條列於 README〈Breaking changes〉)**:
  - **條件**(R12):`when` 改為 await 且只認布林,其他值或拋錯為該階段失敗(原拋錯使 `runPipeline` reject、非同步者恆為真);`match` 只認同步布林,否則 `resolve` 拋 `ContractError`。
  - **逾時與執行鎖**(R13):有未落定之階段者,鎖保留至其落定,其間後續各輪略過;report 增 `unsettled`;`run` 增第二參數 `{ signal }`。父層對子管道逾時後,子管道其後之非 `always` 段以「已中止」略過(原照常執行)。
  - **階段失敗之分類**(R13):`rec.reason` 對 `AbortError` 為 `aborted`、對數字之 `code` 為 `error`(原為該數字之文字,如 `'20'`、`'429'`)。
  - **階段政策欄位**(R14):`definePipeline` 與 `defineStage` 同樣於定義期拋錯;`always` 只收布林;`summary` 拋錯只記 warn。
  - **集合層**(R1):`insertNew` 有失敗筆或結果無從判定即拋(原計為重複),經 `admit`／`mark` 外拋,`runListFetch` 之該來源為 `ok:false` 而 `fresh` 仍含已新增者;`del` 改為 trim 並檢查 `id`;`patch`、`replace`、`insertNew`、`get`、`count` 對無效輸入或無從判定之結果拋錯;整批失敗改為包裝後之 `Error`,原錯在 `cause`。
  - **網址**:`isHttpUrl` 改為須可解析,無法解析者為無效項目;主鍵不變(R15)。
  - **鍵**(R15):物件、布林、`Date`、`NaN` 與空、多元素、元素非字串或數字之陣列不再能當鍵;只含一個字串或數字之陣列照舊,主鍵逐字不變。主鍵無法入庫者由整批拋錯改為列入 `invalid`;文字欄位之孤立代理字元換成 U+FFFD。自訂 `keyOf`、`identityOf` 回傳轉不出文字之值或 `NaN`、`Infinity` 者拋 `ContractError`(原各筆共用同一個鍵而整批當成重複,或列入 `invalid`);回傳 `false` 者視為沒有鍵(`identityOf` 原以 `'false'` 為各筆共用之自然鍵);回傳數字者以其文字為鍵。某項之欄位值轉不出文字者只該項列入 `invalid`(原整個來源失敗);來源記錄之欄位轉不出文字者該來源失敗(原 `name`,或未給 `name` 時之 `url`、`id`,使整輪拋錯);`runDetailFetch` 之項目 `title`、`url` 轉不出文字者只影響日誌標籤(原 `title`,或未給 `title` 時之 `url`,使整輪拋錯)。
  - **去重檢測器之輸入**(R11、R16):`admit`、`peek` 之 `items` 非陣列或元素非物件、`toRecord` 之回傳非物件、`mark` 之 `x` 或 `fields` 不合者拋 `ContractError`,皆於寫入之前。
  - **抓取器與 `filter` 回傳之元素**(R16):抓取器回傳之陣列有元素為 Promise 者該來源失敗(原列入 `invalid` 而來源仍為成功),其他不是物件之元素之處置不變;`filter` 回傳之陣列有元素不是物件者該來源失敗(原於未給 `seen` 時原樣放進 `fresh`)。內文抓取器回傳之 `links` 有元素為 Promise 者該篇為 `bad-return`(原略去該連結而仍為成功)。
  - **清單參數**(R16)、**日誌檔名**(R18)、**`dropParams`**(須為正規式或其陣列):給了而無效即拋。
  - **`fetcher.timeoutMs: 0`**(R9):為不設限,不再套用全域值。父管道時間已用盡時,`always` 子管道之剩餘為 0(原為不設限)。
  - **執行鎖**(R6):讀不到鎖檔由 `corrupt`(可接管)改為 `held`;鎖檔建不出來而存在或無法判定者由拋錯改為 `ok:false` 帶 `code`;本行程未釋放者一律不可再取得(原於鎖檔已不存在時可取得);殘留之鎖檔因占用或權限刪不掉者由拋錯改為 `ok:false` 帶 `code`;`release()` 改為回傳 `{ ok, message }`(原無回傳,失敗時靜默);管道對帶 `code` 之略過改記 `error`,report 增 `lockCode`。
