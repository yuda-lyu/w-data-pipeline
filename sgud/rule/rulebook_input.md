# 規則帳本:輸入檢查與轉換

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

本檔於 2026-12-30 續拆為 `rulebook_input.md`(本檔)、`rulebook_input_num.md`、`rulebook_input_key.md`(只搬移,標題與內容不變);各條所在之檔見 `rulebook.md` 之索引,或以條號 Grep 本資料夾.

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

**測試**:`test/unit-oneline.test.mjs`(72 案:壓平空白、`n` 有效值 24 種、非有效值 38 種〔含上述 4 種〕、新舊差分〔除切點落在代理對中間之 8 格外逐字相同;該 8 格於 wsemi 1.9.127 起整對不取〕、第 3 輪嚴格版替身下不拋錯且無效 `n` 不抵達 `strTruncate`、有效 `n` 以數字型別傳入);輔助 `test/tools/strictWsemi.mjs`(嚴格版替身與載入器)、`test/tools/strictWsemiHooks.mjs`(resolve 鉤子;`strTruncate` 改由 `strOneline` 間接匯入後,鉤子使 `strOneline` 帶同一查詢字串重新解析,替身才換得到)、`test/tools/legacyOneline.mjs`(改前版與其依賴之寬鬆 `strTruncate`,**自足**:改前 `isp0int`／`cint`／`strleft`／`isestr` 之判定語意內嵌,零 wsemi import)。指令 `npx mocha --no-parallel test/unit-oneline.test.mjs --timeout 180000`(經 `quiet-run --lock`)。修前紅:改前碼 7 案轉紅(5 案為 4 種寬鬆 `n` 與差異案,2 案為嚴格版下拋錯與無效 `n` 抵達 `strTruncate`);變異 15 個全數轉紅(拿掉檢查、回空字串、不轉數字、用途 safe／index／timer、isenum 取代、預設值、trim、壓平、截長 +1、檢查反向、包裝物件解包)。

**改前參考須自足(2026-11-19 補)**:測試中凡以「改前實作」作差分基準者,其語意(含判斷、轉型、截取)須內嵌於 `test/tools/`、不得呼叫現行 wsemi 函數——wsemi 升版(如 1.9.69 之 W-20:判斷函數只收原始值)會使基準之輸出隨之改變,差分即失去「改前」之意義。站點全集與判準(2026-11-19):`test/tools/legacyOneline.mjs`(已套:自足,零 wsemi import);`test/tools/strictWsemi.mjs`(刻意不套:第 3 輪契約替身,非改前參考,其判定即契約本體 `iseint` count,與產品同源);`test/unit-default-impl.test.mjs`、`test/unit-run-logger.test.mjs` 之 `genClockTZ`(不適用:為注入產品之時鐘輸入,非參考實作);`test/unit-identity-dedup.test.mjs`(不適用:參考實作用 node crypto,不呼叫 wsemi)。盤點指令:`Grep "^import .*wsemi" test`(命中 6 處、3 檔:`strictWsemi` 4、`unit-default-impl` 1、`unit-run-logger` 1;`legacyOneline` 0);新增改前參考時,命中 `test/tools/legacy*.mjs` 須為 0。比對指令(內嵌版對真舊版):`npm pack wsemi@1.9.44` 與 `@1.9.68` 解到 `./tmp/`,以改前呼叫鏈(`isestr`／`isp0int`／`cint`／`strleft`)對內嵌版跑 13 種字串 × 756 種 `n`,逐字相同(差異 0)。

## R10 以使用者給定之字串查表,只認表自身之鍵(2026-12-22)

**規則**:凡以使用者或呼叫端給定之字串(主鍵策略名、抓取器角色、階段 `onError`、集合名等)查表者,一律查 `Map`／`Set`,或以 `Object.hasOwn(表, 名)` 先判自有鍵再取值;不得 `表[名]` 直取(`'toString'`、`'constructor'`、`'__proto__'` 等繼承名稱會取到非預期之函數)。未知名稱拋既有 `ContractError`,訊息列出可用名稱而不回顯所給之值;非字串之名稱(陣列、包裝物件、`Symbol` 等)不經 `String()` 轉型,一律視為未知。**why**:`keyOf: 'toString'` 曾取到 `Object.prototype.toString`,所有項目之主鍵同為 `[object Undefined]`,下游去重靜默地把整批判為重複(審計 PL-D1)。

**站點全集與判準**(2026-12-24 重取行號):`dedup/keyOf.mjs:79-80`(`Object.hasOwn(keyStrategies, keyOf)` 後才取值:已套);`dedup/openCollection.mjs:372`(`opt.cls[n]` 之 `n` 取自 `Object.keys(opt.cls)` 之自有鍵,且 `cols` 以 `Object.defineProperty` 建立以保留 `'__proto__'` 名稱:已套);`fetch/defineFetcher.mjs:48`(`ROLES` 為 `Set`,`.has`:已套);`core/defineStage.mjs:18`(`onError` 直接比對兩個字面值:不適用);`core/context.mjs:31,55,57`(`bag` 為 `Map`,以 `get`／`set` 存取:已套);`fetch/fetcherRegistry.mjs:24`(`Map`:已套);`util/logger.mjs:19`(`log[name]` 之 `name` 為程式內寫死之 `info`／`warn` 等,不來自使用者:不適用);`util/labelOf.mjs:14`(`rec?.[k]` 之 `k` 為兩個抓取流程寫死之欄位名:不適用;不在下列盤點式內)。

**盤點指令**:`Grep "keyStrategies\[" src`(恰 1 處,`keyOf.mjs:80`,其前一行須有 `Object.hasOwn`);`Grep "\b[A-Za-z_]\w*\[(?:name|id|key|keyOf|kind|role|cl|n|k|type|opt\.\w+|spec\.\w+)\]" src`(恰 4 處:`keyOf.mjs:80`、`openCollection.mjs:256`〔`rs[k]`,`k` 為陣列索引:不適用〕、`openCollection.mjs:372`、`logger.mjs:19`,逐一對照上列判準)。

**測試**:`test/unit-key-strategy.test.mjs`(18 案:原型鏈名稱、非字串名稱、`Object.create(null)`、自有鍵順序與回傳、訊息不回顯、`withCollections` 之 `'__proto__'` 名稱,以及 `raw`／`asis`／`normalized`／`unwrapped` 四策略對 15 種輸入〔中文、大小寫混雜、結尾斜線、查詢字串等〕之主鍵逐字不變之金標準案)。修前紅:原型鏈名稱各案。

## R11 無效參數之訊息:`invalid <名稱>: must be <種類描述>`,不回顯傳入值(2026-12-22)

**規則**:公開函數與建構時對無效參數拋出之錯誤,訊息一律為英文 `invalid <名稱>: must be <種類描述>`(規格 V19),`<名稱>` 為程式內寫死之欄位名(或由程式員給定之 id／階段名),**不含**傳入之值(路徑、網址、資料內容;規格 V20);不得讓無效參數洩為內部 `TypeError`(如對 `undefined` 取屬性)。**例外**:受規則帳本 R5 釘住之字面不改(`inspectLock／acquireLock 需要 file（鎖檔路徑字串）`、`createRunLogger 需要 root`、`createLogger 需要 { dir, clock }` 等、取鎖失敗之各訊息、「本行程已持有此鎖（&lt;file&gt;）：同一行程內不可重複取得」);各站之逐來源／逐項營運標籤(`來源[…]`、`內文[…]` 日誌與 `no-fetcher` 結果訊息,屬營運紀錄而非參數檢核)暫不改,待主控裁示。`reserveMsOf` 之訊息於 2026-12-22 起已依本規則改寫(見 R9),下游釘住其舊訊息之測試須連帶更新(見〈破壞性變更紀錄〉)。**`opt` 之形態**(規格 V4):`opt` 須為一般物件;站點全集(已套,`isPlainObj`):`log/runLogger.mjs:60,169`(R5 差異⑤)、`budget/deadline.mjs:64`(`deadlineMsOf`,審計 PL6)對陣列、類別實例、`Map` 等視為未給;`lock/executionLock.mjs:101`(`optOf`,`inspectLock`／`acquireLock` 共用)則拋 `invalid opt: must be a readable object`(其 `staleMs` 決定何時接管他人之鎖,不得靜默取預設);**`opt === null` 之容錯**(原對 `null` 洩內部 `TypeError`,現視同未給;只收斂 `null`,類別實例等仍照既有行為被讀取,待主控裁示是否一併收斂至 `isPlainObj`):`core/context.mjs:27`、`core/definePipeline.mjs:529`(`runPipeline`)、`dedup/createSeenStore.mjs:44`、`dedup/openCollection.mjs:183`、`fetch/itemContract.mjs:83,182,248`、`fetch/runDetailFetch.mjs:65`、`fetch/runListFetch.mjs:93`、`util/normalizeUrl.mjs:40`(共 8 檔 10 處);`util/mapLimit.mjs:32` 原即容錯 `null`／非物件(`opt !== null && typeof opt === 'object'`),類別實例仍被讀取,同上待裁示;`lock/executionLock.mjs:258` 之 `isobj(tok)` 為判讀鎖檔內容(檔案資料)而非 `opt`,不屬本規則。**盤點指令**:`Grep "isPlainObj\(" src`(4 處)、`Grep "opt === null" src`(11 處,含 `executionLock.mjs:98` 之 `optOf`)、`Grep "typeof opt (===|!==) 'object'" src`(1 處,`mapLimit.mjs:32`)。**測試**:`test/unit-invalid-param-messages.test.mjs` 之 P3-e(`isPlainObj` 站,含 `deadlineMsOf`)與 P3-f(10 站 `opt = null`)。

**站點全集與判準**(2026-12-24):已套 `deadline.mjs:36,63`(`invalid duration`、`limitMin` 逾上限)、`numSetting.mjs:86,105`(`invalid <name>`)、`defineStage.mjs:19,22,24,26`(R14;依序為 `onError`、`always`、`when`、`summary`)、`definePipeline.mjs:343` 與 `fetcherRegistry.mjs:63`(R12 之回傳值)、`identity.mjs:35`(R15 之自訂 `identityOf`、`keyOf` 回傳)、`defineFetcher.mjs:48,51`(`role`、`match`)、`itemContract.mjs:102`(`invalid url: must be an http or https URL`)、`listOf.mjs:20,39,57`(R16;後兩者為元素之 `<清單名>[i]`:39 為不是物件,清單名為 `items`;57 為 `must not be a Promise`,清單名為 `rawItems`)、`normalizeUrl.mjs:14`(`opt.dropParams`)、`executionLock.mjs:102`(`must be a readable object`)、`runLogger.mjs:176,180`(`clock.stamp8` 與其回傳)、`openCollection.mjs:280,305`(`fields`、`rec`)、`runListFetch.mjs:118`(`opt.identity`;R21)、`createSeenStore.mjs:135,153`(`toRecord result (items[i])`,及同一行之 `x`、`fields`;皆於任何寫入之前)與 `openCollection.mjs:190`、`runLogger.mjs:35`(後二者經 wsemi `chkPath`)、`runListFetch`／`runDetailFetch` 之 `invalid opt.sources`／`invalid opt.items`;刻意不套見上。

**盤點指令**:①`Grep "invalid [^\`'\"]*: must " src` 全部 44 處,其中 18 處為 JSDoc／註解,**程式碼 26 處**(`runListFetch` 1、`deadline` 2、`definePipeline` 1、`defineStage` 4、`createSeenStore` 2、`identity` 1、`openCollection` 2、`defineFetcher` 2、`fetcherRegistry` 1、`itemContract` 1、`executionLock` 1、`runLogger` 2、`listOf` 3、`normalizeUrl` 1、`numSetting` 2);②`Grep "invalid opt\.(sources|items): " src`(2 處,`runListFetch.mjs:124`、`runDetailFetch.mjs:80`);`openCollection` 之訊息由 wsemi `chkPath` 產生,不在上列式內。

**路徑與檔名一律給 `nonBlank: true`(2026-12-28)**:使用端給定之路徑、檔名,以 wsemi `chkPath` 判定時一律帶 `{ nonBlank: true }`;不帶者放行純空白,結果依空白之種類而異:於工作目錄建出名稱為空白之檔案或資料夾(Windows 之檔案總管刪不掉),或寫不進而日誌靜默缺漏。wsemi 對 `nonBlank` 之處置含「任一段為純空白」者,故 `'logs/ /x'` 亦拒。同類自有套件對寫入目標亦如此。訊息仍為各站既有之字面(R5)。站點全集(6 處,已全套):`openCollection.mjs:190`(`path`／`db`／`cl`)、`executionLock.mjs:187,427`(`inspectLock`、`acquireLock` 之 `file`)、`runLogger.mjs:35`(`runId`／`day`／`name`)、`runLogger.mjs:67`(`root`)、`runLogger.mjs:174`(`dir`)。盤點:`Grep "chkPath\(.*nonBlank: true" src`(6 處)須等於 `Grep "chkPath\([a-z]" src`(6 處)。測試:`unit-invalid-param-messages` 之 `[path:純空白]`、`unit-log-name` 之 `[name:純空白]`。

**測試**:`test/unit-invalid-param-messages.test.mjs`(各站訊息之精確比對與「不回顯傳入值」之案,另含 `[R5-pin]` 區塊釘住不改之字面)。

## R12 使用端函數回傳之布林只認 `true`／`false`(2026-12-24)

**規則**:階段之 `when` 與抓取器之 `match` 決定「這段跑不跑」「由誰抓」,回傳值只認 `true`、`false`,其他值(含漏寫 `return` 之 `undefined`、`0`、`1`)一律為 `ContractError`,訊息 `invalid return value of <何處>: must be a boolean`。why:以真假值判讀時,非同步函數回傳之 Promise 恆為真,條件形同虛設;漏寫 `return` 則整段靜默不跑。

| 站點 | 同步性 | 非布林與拋錯之處置 | 狀態 |
|---|---|---|---|
| `core/definePipeline.mjs:341` `st.when(ctx)` | `await`;於該階段之 `try` 內、時間預算判定之前 | 該階段失敗,照 `onError`,`always` 段照跑,report 照回 | 已套 |
| `fetch/fetcherRegistry.mjs:60` `f.match(target, ctx)` | 同步(`resolve` 為同步函數) | `resolve` 拋 `ContractError`;回傳 Promise 者先經 `muteReject`,不留未處理之 rejection(R16) | 已套 |

`when` 不受 `timeoutMs` 限制、不計入 `rec.ms`(失敗時 `rec.ms` 為 `when` 之耗時);會查外部資料者由使用端自帶時限。`runListFetch` 之 `filter` 為既有之陣列篩選,不屬本規則。

**盤點指令**:`Grep "\.when\(|\.match\(" src`(3 處:上列 2 處,另 `budget/deadline.mjs:35` 為字串之 `match`,不適用)。

**測試**:`test/unit-stage-policy.test.mjs`(`[when:…]`)、`test/unit-fetch-inputs.test.mjs`(`[match:…]`)。

## R17 外來錯誤之訊息一律以 `errText` 或 wsemi `getErrorMessage` 取得(2026-12-24)

**規則**:使用端函數或 ORM 拋出之值不一定是 `Error`,取其文字不得用 `e?.message`(`throw 'HTTP 429'` 會得空字串,日誌與結果都看不出原因)。

- **抓取層與集合層一律用 `util/errText.mjs` 之 `errText(e)`**:先取 `getErrorMessage`(自身訊息為空之 `AggregateError` 得 `errors` 各項之訊息,以 `; ` 相連;wsemi 1.9.127 起,原只取得第一項),得空字串時取非空字串之 `code`,最後為「未知原因」,恆不為空。why:連線失敗常為 `AggregateError`,自身之訊息為空字串,原因在 `errors` 與 `code`。函數內取 `errors[0]` 之一步只在較舊之 wsemi 用得到,可移除(只留 `code` 與「未知原因」之補底)。
- **管道層(`definePipeline`、`errors`)用 `getErrorMessage(e)`**:`StageError` 另以 `String(cause)` 或「未知原因」補底,不留空訊息。

寫入日誌與結果者另經 `oneline` 限長:結果之 `message` 300 字,日誌 200 字(中止之階段 500、子管道失敗 300、內文失敗 120),逾者截斷並補 `...`。

**盤點指令**:
1. `Grep "\berrText\(" src`(12 行:定義 1〔`errText.mjs:18`〕;集合層 `openCollection.mjs:43,65,138`;抓取層 `runListFetch.mjs:32,153,232,250`、`runDetailFetch.mjs:23,104,127,141`)。
2. `Grep "getErrorMessage\(" src`(9 行:`errText.mjs:18,20`、`errors.mjs:28`、`definePipeline.mjs:242,268,298,396,418,421`);`src/fetch`、`src/dedup` 須為 0。
3. `Grep "\.message\b" src`(8 行,皆非外來之拋出值):`definePipeline.mjs:275,295`(鎖介面之欄位)、`definePipeline.mjs:418` 之 `PipelineError` 與 `errors.mjs:48`(本套件自己之錯誤)、`itemContract.mjs:275`、`runDetailFetch.mjs:130`、`runListFetch.mjs:237`(抓取器結果之欄位)、`executionLock.mjs:417`(範例);新增命中須逐一判定。
4. `Grep "settledError" src`:回調是否失敗以 `Object.hasOwn(r, 'settledError')` 判(`runListFetch.mjs:249`、`runDetailFetch.mjs:140`),不看值之真假;使用端可能拋出 `undefined`、`''`、`0`。測試須斷言失敗之回調確有一則 `error` 日誌,不只斷言結果未受影響。

**拋錯項目之結果物件只由各流程之 `thrownResult` 組成(2026-12-28)**:逐項回調(`onSource`、`onItem`)收到者與回傳之 `results` 須為同一份內容;各自寫一份物件字面值,增減欄位時會漏改其一。盤點:`Grep "thrownResult\(" src/fetch`(6 處:兩個流程各定義 1、回調 1、結果 1);`Grep "reason: 'throw'" src/fetch`(2 處,皆在 `thrownResult` 內)。測試:`unit-fetch-inputs` 之 `[callback:同一份內容]`。

**遮罩之範圍**(`Grep "maskDiag(Text|Err)\(" src`,3 行,皆在 `openCollection.mjs`):集合層之寫入錯誤已遮罩,讀取錯誤與主鍵未遮罩。

| 站點 | 內容 | 是否遮罩 |
|---|---|---|
| `dedup/openCollection.mjs:43` `failReason` | 逐筆結果之 `err` | 已遮罩(先取文字再遮罩) |
| `dedup/openCollection.mjs:64-66` `write` | 整批失敗之訊息、`cause`、`code` | 已遮罩(先遮罩再組字) |
| `dedup/openCollection.mjs:138` | `replace` 自檢失敗之訊息 | 已遮罩 |
| `dedup/openCollection.mjs:350-353` `close` | 關閉失敗之訊息 | 不含原訊息:只有集合名與 wsemi `getDiagBriefErr` 之錯誤類別、代碼 |
| `dedup/openCollection.mjs` 之 `get`(215)、`select`(207)、`count`(334) | 讀取之 reject | 未遮罩:原樣外拋(R1) |
| `dedup/openCollection.mjs:49,262,279,307,324,326` 訊息內之 `id=…` | 主鍵 | 未遮罩:定位用;以網址原文當主鍵(`asis` 策略)而網址帶憑證者會出現於訊息 |
| 抓取層與管道層之日誌、結果之 `message`、`report.error` | 外來錯誤之文字 | 未遮罩 |

**測試**:`unit-stage-policy`、`unit-fetch-inputs` 之 `[message:…]`、`unit-fetch-inputs` 之 `[errText]`、`[callback:拋出值]`,`unit-collection-write` 之 `[batch:非錯誤物件]`、`[row:…]`、`[probe:遮罩]`、`[read:原樣]`;長度上限為 `test/unit-message-limit.test.mjs`。

## R19 選項是否給了,只看 `undefined` 與 `null`,不以真假值判(2026-12-28)

**規則**:取預設值之判斷為「是否為 `undefined`、`null`」(規格 V5);其他值一律交給該選項之檢查,不得以 `||` 或 `if (x)` 讓空字串、`false`、`0`、`NaN` 靜默得到預設或相反之行為。給了而無效者之處置依站點性質,與 R9 同:定義期欄位拋 `ContractError`;執行期之布林選項(規格 B1)只認與預設相反之那一個字面值,其餘為預設。why:`role: ''` 靜默成為 `'list'`,該抓取器即處理錯的對象;`echo: null` 靜默關閉輸出,而同檔之 `createLogger` 卻為開啟。

| 站點 | 判法 | 狀態 |
|---|---|---|
| `fetch/defineFetcher.mjs:47` `role` | `?? 'list'`,其後以 `ROLES` 檢查,不在表內即拋 | 已套(原為 `\|\|`) |
| `log/runLogger.mjs:65` `echo`(`createRunLogger`;`createLogger` 原樣轉交) | `!== false` | 已套(原為解構預設加真假值) |
| `runListFetch.mjs:122`、`runDetailFetch.mjs:78` `strictUnhandled`;`itemContract.mjs:110` `unwrap` | `!== false`、`=== false` | 原已符合 |
| `core/defineStage.mjs` 之 `getPolicy`(R14)、`numSetting`(R9)、`listOf`(R16) | 只看 `undefined`、`null` | 原已符合 |
| `dedup/identity.mjs:108` `identityOf` | `customOf \|\|`:假值皆為未自訂 | 刻意不套:`條件 && 函數` 之寫法得 `false`,改拋會使現行可用之使用端整輪停擺,而取預設之主鍵即為未自訂時之主鍵 |
| `deps`、`bag`、`meta`、`contract`、`source`、`keyOpt`、`cls`、`unwrapRules`、`opt.identity`、`seen.identity` 之 `\|\| {}` 等 | 假值視為未給 | 刻意不套:物件與清單類選項之假值依規格 K3 即為未給,結果相同 |
| `defineFetcher` 之 `match: null`、`fetcherRegistry` 之名稱與 `kind` | 前者 `null` 照 R12 拋;後者為取文字後判空字串 | 不適用 |

**盤點指令**:`Grep "\|\| (\{|\[|'|[0-9]|null|make|DEFAULT|undefined)" src`,逐一對照上表;新增命中為選項之預設者須改用 `??` 或於上表列理由。

**測試**:`unit-fetch-runner` 之 `role 未給(undefined、null)為 list…`、`unit-run-logger` 之 `[echo:判定]`。

## R20 建立時收下之設定,各鍵只讀一次(2026-12-28)

**規則**:回傳物件之函數(`createContext`、`createIdentity` 等),同一鍵由多個欄位或方法使用者,建立時讀進區域變數、共用同一值,方法內不再讀傳入之 `opt`、`spec`(規格 V11)。why:使用端其後改動該物件,會使 `ctx.signal` 與 `ctx.expired()` 看不同之 `signal`、`describe()` 所載與實際使用之主鍵策略不同。

| 站點 | 狀態 |
|---|---|
| `core/context.mjs:38` `signal`(`ctx.signal`、`expired` 共用) | 已套 |
| `dedup/identity.mjs:104-105` `keyOf`、`identityOf`(`of`、`describe` 共用) | 已套 |
| `dedup/identity.mjs:107` `keyOpt` | 刻意不套:物件本身只取一次,其內容於算主鍵時才讀;契約層(經 `__keyOpt`,R15)與檢測層共用同一物件而結果一致,且改為複本會改變使用端自訂策略函數所收到之物件 |
| `core/definePipeline.mjs:184,189,258-260` 與各鉤子之 `spec.log`、`spec.deps`、`spec.lock`、`spec.onStart`／`onEnd`／`onStageEnd` | 刻意不套:執行時才讀,定義後改動 `spec` 者於下一次執行生效;每鍵只有一個使用處,不會有兩處看到不同之值,改為定義時讀取反而會改變先定義、後補相依之寫法 |
| `createSeenStore`、`openCollection`、`createFetcherRegistry`、`defineFetcher`、`defineStage`、`createRunLogger`、`createLogger` | 原已符合:皆於建立時取值,方法不再讀 `opt`、`spec` |

**測試**:`unit-mutation-supplement` 之 `[createContext] signal 於建立時定下…`、`unit-key-convert` 之 `[identity:describe]`。
