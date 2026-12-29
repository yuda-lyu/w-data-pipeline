# 規則帳本:輸入檢查與轉換

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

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
| `core/context.mjs:33` | `deadlineMs` | `deadlineMs`／執行期 | 有限且 > 0 否則不設限 | `readNum`,無效視同未給(仍為不設限)。主控裁定 2026-12-29:維持,與本套件全部執行期選項一致;日後要改為警告者,全部執行期選項一併改 |
| `fetch/runListFetch.mjs:100` | `concurrency` | `concurrency`／執行期 | `Math.max(1, Number(x) \|\| 1)`:`Infinity` 全開並行、`'0x10'`→16 | 無效 → 1 |
| `fetch/runListFetch.mjs:101` | `timeoutMs` | `timeoutMs`／執行期 | 未檢查(`fetcher.timeoutMs \|\| opt.timeoutMs \|\| 0`) | 無效 → 0(不限) |
| `fetch/runDetailFetch.mjs:70` | `concurrency` | 同 `runListFetch.mjs:100` | 同左 | 同左 |
| `fetch/runDetailFetch.mjs:71` | `timeoutMs` | 同 `runListFetch.mjs:101` | 同左 | 同左 |
| `fetch/itemContract.mjs:115` | `maxTextChars` | `count`／執行期 | `Number.isFinite`(小數、負數放行) | 無效 → 0(不截) |
| `fetch/itemContract.mjs:219` | `maxItems` | `count`／執行期 | `Number.isFinite && > 0` | 無效 → 0(不限) |
| `fetch/itemContract.mjs:282` | `minTextChars`(`runDetailFetch` 經 `normalizeContent` 傳入) | `count`(預設 1)／執行期 | `Number.isFinite`(小數、負數放行) | 無效 → 1 |
| `util/mapLimit.mjs:33` | `limit` | `concurrency`／執行期 | `Math.max(1, Number(x) \|\| 1)` | 無效 → 1;`opt` 非物件(含 `null`)亦視同未給 |
| `budget/deadline.mjs:62` | `limitMin`(必給) | `minutes`／必給 | `Number.isFinite && >= 0` 否則拋(訊息回顯傳入值);數字字串被拒 | 數字字串收;訊息 `invalid limitMin: must be a non-negative number (minutes)`;逾 150119987579 者另拋 `invalid limitMin: must be at most 150119987579 (minutes)`(2026-12-28,見下) |
| `budget/deadline.mjs:67` | `marginMs` | `ms`／執行期 | `Number.isFinite && >= 0`(字串靜默取預設) | 數字字串收;無效 → 預設 360000 |
| `budget/deadline.mjs:68` | `floorMs` | `posMs`／執行期 | `Number.isFinite && > 0`(字串靜默取預設) | 數字字串收;無效或逾安全整數(2026-12-28)→ 預設 600000 |
| `budget/budget.mjs:102` | `reserveMs`(`reserveOf`) | `ms`／執行期 | 非有限或 < 0 → 0 | 數字字串收;無效 → 0 |
| `budget/budget.mjs:131` | `reserveMsOf(v)` 之非函數值(各選配段 `opt.reserveMs`、組裝者 `deps.reserveMs`) | `ms`／定義期(拋 `Error`,與該函數既有類別一致) | `Number.isFinite && >= 0` 否則拋 `<where> 須為非負毫秒數或 (ctx) => 毫秒數，收到 <值>`(回顯傳入值);數字字串被拒 | 數字字串收;無效拋 `invalid <where>: must be a non-negative number (milliseconds)`(不回顯傳入值) |
| `budget/budget.mjs:128` | `reserveMsOf(fn)` 之函數回傳值 | `ms`／必給(拋 `Error`) | 同上之 `<where> 函數須回傳非負毫秒數，收到 <值>` | 數字字串收;無效於呼叫時拋 `invalid <where> function result: must be a non-negative number (milliseconds)` |
| `budget/budget.mjs:62` | `capMs(ms)` 之請求值 | `posMs`(預設 0)／執行期 | `Number.isFinite(ms) && ms > 0`:數字字串被當成「無要求」 | 數字字串收;非正數與無效值仍為「無要求」(以剩餘為上限);無截止時仍原樣回傳 `ms` |
| `budget/budget.mjs:74` | `capSeat` 之席位 `budgetMs` | `posMs`(預設 0)／執行期 | 同 `capMs` 之判斷 | 數字字串收;無效者以剩餘為預算 |
| `budget/budget.mjs:107` | `reserveOf.canStart(minMs)` 之門檻 | `posMs`(預設 0)／執行期 | `Number.isFinite && > 0` 否則 0(字串被當 0) | 數字字串收;無效 → 0 |
| `lock/executionLock.mjs:118` | `staleMs`(`callerStaleOf`,`inspectLock`／`acquireLock` 共用) | `staleMs`／K3 例外(規格 §11 之心跳失效判定:決定何時接管並刪除他人之鎖檔;主控 2026-12-22 更正任務書) | `ispint ? cint : 3600000`:`'0x10'`→16;`Infinity`、逾 4294967295 者亦被放行(修前紅案可證) | 未給取 3600000;給了而無效(0、負數、小數、`Infinity`、`'0x10'`、逾 4294967295)即拋 `invalid opt.staleMs: must be a positive integer (milliseconds)`,先於讀寫鎖檔;opt 非一般物件拋 `invalid opt: must be a readable object`(`defNum` 以 `Error` 類別,`optOf`) |

共 25 處呼叫;資料驅動測試涵蓋 26 格(`runDetailFetch.minTextChars` 與 `normalizeContent.minTextChars` 同走 `itemContract.mjs:282`,`inspectLock`／`acquireLock` 之 `staleMs` 同走 `executionLock.mjs:118`,`reserveMsOf` 之函數回傳值另以 `unit-budget` 之 `[unit-budget:84]` 與 `unit-invalid-param-messages` 之案覆蓋)。

**`0` 為不設限,「已用盡」與「有沒有給」另以內部旗標傳遞,不改公開選項之意義(2026-12-24)**:①父管道時間已用盡時,子管道之剩餘為 0,但公開之 `deadlineMs: 0` 是不設限,故 `definePipeline` 以內部選項 `__budgetMs` 交給 `createContext`(有限值即為截止,0 為已用盡);②抓取器之 `timeoutMs` 明給 `0` 為不設限、不套用全域值,`defineFetcher` 以 `__hasTimeoutMs` 記是否有給,`attemptTimeoutOf(fetcher, globalTimeoutMs)` 據以取值(使用端以展開改寫 `timeoutMs` 為正數者照改寫值)。取值只有 `attemptFetch.mjs:15` 一處,由兩個抓取流程於呼叫時代入(`runListFetch.mjs:145`、`runDetailFetch.mjs:96`);`attemptFetch` 對第 4 參數照值使用,不看抓取器自身之宣告(深層路徑直接呼叫者給多少就是多少)。盤點:`Grep "attemptTimeoutOf\(" src`(程式碼 3 處:定義 1、呼叫 2)。測試:`unit-stage-policy` 之 `[deadline:…]`、`unit-fetch-inputs` 之 `[timeout:…]`。

**`deadlineMsOf` 之回傳恆為 1 以上之安全整數(2026-12-28)**:有限而過大之 `limitMin` 乘以 60000 會得 `Infinity` 或不精確之值,交給 `definePipeline` 即拋與排程上限無關之訊息;不足 0.5 之 `floorMs` 取整後為 0,而截止 0 之意義是不設限。依規格 K3 分別處置:`limitMin` 為必給,超出範圍即拋;`floorMs` 為選項,超出範圍視為未給;結果再以 `Math.max(1, …)` 夾住。範圍之判定寫在 `deadline.mjs`(19、69)而不放進 `KINDS`:該上限由乘以 60000 而來,只屬本函數,且 `minutes` 之種類描述為 R5 釘住之訊息字面。`marginMs` 為減項,過大者只會落到下限,不需上限。全 `src` 由分鐘換算成毫秒者只有本函數;`parseIsoDuration` 對位數極多之時距得極大值或 `Infinity`,交給本函數即被拒。盤點:`Grep "MAX_SAFE_INTEGER" src`(2 處,皆在 `deadline.mjs`)、`Grep "\* ?(60_000|60000|3600000|1000)\b" src`(2 處:`deadline.mjs:72` 與常數 `executionLock.mjs:60`)。測試:`unit-deadline` 之 `[limitMin:上限]`、`[limitMin:超長時距]`、`[floorMs:範圍]`。

**刻意不套(非「設定」或受他規則約束)**:

| 站點 | 理由 |
|---|---|
| `budget/budget.mjs:47,61,63,73,105`(`budgetOf.remainingMs` 對 `ctx.remainingMs()` 回傳之判讀、`capMs` 與 `capSeat` 對無截止之判斷〔兩者同以 `remainingMs()` 是否有限為準,不看 `ctx` 有無該函數;R5〕、`capMs` 之封頂算術、`reserveOf.remainingMs` 之扣保留;皆為 `Number.isFinite` 或 `Math.max`) | 輸入為脈絡(`ctx`)提供之剩餘時間而非「設定」,且為內部算術;`ctx.remainingMs` 之回傳判讀屬審計 PL22(D 類,不在本輪範圍) |
| `budget/deadline.mjs:37,72` | `parseIsoDuration` 之 `Number(m[n])` 為正規式擷取之數字字串;`Math.round/max` 為由已驗證值推導之內部算術 |
| `core/context.mjs:36,66`、`core/definePipeline.mjs:186`、`util/mapLimit.mjs:62` | 由已驗證值推導之內部算術(內部剩餘預算 `__budgetMs`、剩餘時間、取較小預算、`Math.min(limit, 筆數)`) |
| `lock/executionLock.mjs:258,260,261`(含 `cint`／`ispint` 之 import) | 讀鎖檔內容(`tok.pid`、持鎖者宣告之 `staleMs` ≤ 7 天、`tok.at`)之判定,資料來自檔案而非設定,語意屬 R5 |
| `dedup/identity.mjs:33` | 自訂 `identityOf`、`keyOf` 之回傳是否為有限數字(`Number.isFinite`;R15),不是設定 |
| `fetch/attemptFetch.mjs:15,45,58,59` | 讀的是 `defineFetcher` 已於定義期驗過之 `fetcher.timeoutMs`／`retries`／`retryDelayMs`;重試等待改用 wsemi `delay(ms)` |

**盤點指令**(寫入或改計數時須實跑):①`Grep "readNum\(|defNum\(|needNum\(" src`,排除 `src/util/numSetting.mjs` 後**恰 25 處**(`budget` 6、`deadline` 3、`context` 1、`definePipeline` 2、`defineStage` 1、`defineFetcher` 3、`itemContract` 3、`runDetailFetch` 2、`runListFetch` 2、`executionLock` 1、`mapLimit` 1);②`Grep "Number\.isFinite|Number\.isInteger|Number\.isSafeInteger|Math\.max\(|Math\.min\(|\bispint\b|\bisp0int\b|\bcint\b|parseInt|parseFloat|Number\(" src`,排除 `src/util/numSetting.mjs` 後**恰 17 處**,且全落在上表「刻意不套」所列之站點(`budget` 5、`deadline` 2、`context` 2、`definePipeline` 1、`identity` 1、`executionLock` 5〔2 處 import、3 處程式碼〕、`mapLimit` 1);命中不在該表者,即為新增之自寫判讀,須改走 `numSetting` 或登記於該表;③`Grep "^import" src/util/numSetting.mjs`(恰 3 處:`wsemi/src/iseint.mjs`、`wsemi/src/isenum.mjs`、`../core/errors.mjs`);④`Grep "numSetting" src/WDataPipeline.mjs`(0 處,不匯出)。

**新增數值設定時**:先選種類(必要時於 `KINDS` 增列並補測試),再依「定義期／執行期／必給」擇一函數;不得於站內自寫判讀。

**測試**:`test/unit-numeric-settings.test.mjs`(26 站 × 11 類輸入〔未給、有效數字、數字字串、`0`、負數、小數、`Infinity`、`NaN`、`'0x10'`、逾上限、非數字;小數型之 8 站略逾上限格〕之資料驅動案,另含 `retries`／`retryDelayMs` 之行為案與站數守門案)、`test/unit-budget.test.mjs`(`[unit-budget:84]`、`[unit-budget:100]`:`reserveMsOf` 之訊息與數字字串、`capMs`／`capSeat`／`canStart` 之數字字串)、`test/unit-numsetting.test.mjs`(輔助件本身 25 案:十種類、包裝物件、未知種類名含原型鏈名稱、不由主入口匯出)、`test/unit-mutation-supplement.test.mjs`(機械變異檢查之補案 46 案:各種類之訊息字面值與下界、`capMs`／`capSeat`／`canStart` 之邊界、`createContext`／`definePipeline`／`defineFetcher` 之設定轉交與訊息、逾時優先序、`withCollections` 之屬性描述等)。修前紅:對修前 `src/` 副本跑同一批測試,上列各站之「字串、小數、`Infinity`、`'0x10'`、逾上限、負數」格大量轉紅(詳見本輪修正報告之案名清單)。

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

## R15 鍵之轉換一律 wsemi `cstr`(2026-12-24)

**規則**:去重之自然鍵、主鍵與集合層之 `id`,轉字串一律用 `cstr`,不用 `String()`;值取自項目欄位者(可能為陣列)一律經 `dedup/keyText.mjs` 之 `keyText`,契約層與身分層共用同一函數,不各寫;自訂 `identityOf` 之回傳以同檔之 `unwrapOne` 取陣列之元素,再依下述〈自訂函數之回傳〉判讀。why:`String()` 把任何物件轉成 `'[object Object]'`,XML 解析所得之 `{ '#text': 'g1' }` 與 `{ '#text': 'g2' }` 得同一個鍵,第 2 筆起全被當成重複而丟掉。

`cstr` 與 `String` 之差異(實跑):**相同**者為字串、數字(含 `-0`→`'0'`、`1.5`、`1e21`、`2**53+2`、`±Infinity`)、BigInt、`Symbol`、`[]`;`cstr` 得**空字串**者為 `NaN`、布林、`Date`、一般物件、非空陣列、`URL` 實例、函數、自帶 `toString` 之物件。故字串與數字之鍵逐字不變,布林與 `Date` 不再能當鍵。

**陣列**(`keyText`、`unwrapOne`):只含一個元素且該元素為字串或數字者,取其文字(XML 解析器常把每個欄位包成陣列;與改用 `cstr` 之前之主鍵逐字相同,`url` 為陣列者同此);空陣列、多元素、元素為其他型別者視為沒有鍵(以逗號相接之文字不是任何一筆資料之識別)。

**主鍵能否入庫只有一個判準 `dedup/idProblem.mjs` 之 `idProblem`**:轉字串並 trim 後,空、超過長度上限、含 NUL 或孤立代理字元(後兩者取 wsemi `chkOrmStr`)者回原因字串(不含主鍵內容)。契約層(`normalizeItem`)與檢測層(`createSeenStore` 之 `split`)據以列入 `invalid` 並附原因、不拋錯,集合層(`assertId`)據以拋 `ContractError`。why:儲存層對整批寫入之任一筆不合格即全部拒收,一筆壞資料會使同來源其餘項目每輪都入不了庫。同理,`normalizeItem` 之文字欄位以 `toWellFormed()` 換掉孤立代理字元、`maxTextChars` 之截斷不從代理對中間切開;`extra`、`toRecord` 所加之欄位原樣保留,由使用端自負。

| 站點 | 得空字串或無法入庫之後 | 狀態 |
|---|---|---|
| `fetch/itemContract.mjs:95` 項目之 `key`(`keyText`) | 退回以網址識別;皆無者為無效項目 | 已套 |
| `fetch/itemContract.mjs:97` 陣列形式之 `url`／`link`／`href`(`keyText`) | 視為沒有網址 | 已套 |
| `fetch/itemContract.mjs:37` 項目之 `id`(`idProblem`;為空者 `charProblem`) | 列為無效項目,附原因 | 已套 |
| `dedup/createSeenStore.mjs:71` `split`(`idProblem`;為空者 `charProblem`) | 列入 `invalid`,附原因 | 已套 |
| `dedup/createSeenStore.mjs:161` `mark`(為空者 `charProblem`) | 拋 `ContractError`,訊息帶原因 | 已套 |
| `dedup/identity.mjs:30` 自訂 `identityOf` 與策略函數之回傳(`returnedKey`) | 見下表 | 已套 |
| `dedup/identity.mjs:18-21` `key`／`canonicalUrl`(`fieldText`,內用 `keyText`) | 落到下一順位;皆無者自然鍵為空,呼叫端判無效 | 已套 |
| `dedup/identity.mjs:64-65` `item.url`(陣列經 `keyText`) | 一般物件視為沒有;`URL` 實例照舊可用(經 `normalizeUrl` 轉字串) | 已套 |
| `dedup/keyOf.mjs:33,41,44,47` 四策略(`cstr`) | 皆得空字串(`str2sha` 對空字串回空字串,不會成為共用之雜湊);正規路徑於算主鍵前已擋下空鍵 | 已套;陣列亦得空字串:取元素只在契約層與身分層,策略函數收到者已為字串 |
| `dedup/openCollection.mjs:22-28` `assertId`(`idProblem`)、`:214` `get` | 拋 `ContractError` | 已套 |
| `fetch/itemContract.mjs:10` `str`(`title`、`time` 等非鍵欄位) | — | 刻意不套:`time` 為 `Date` 者現得日期文字,改 `cstr` 會變空字串 |

**主鍵不變**:字串輸入是否包成 `{ url }`,仍以 `identity.mjs` 內之前綴比對 `looksLikeUrl` 決定,不用較嚴之 `isHttpUrl`,否則少數字串之主鍵會改變而與既有資料庫對不上。`dropParams` 之預設樣式同理不改。`normalizeUrl` 去結尾斜線之規則亦同:看整串網址而不看路徑(整串以 `/` 結尾且路徑不是 `/` 者去掉一個),故 `/a/?id=1` 與 `/a?id=1` 為不同主鍵,`/s?next=/foo/` 去掉的是參數值結尾之 `/`;改成只看路徑會使這些網址之主鍵全部改變,故維持並於 README、JSDoc 寫明(2026-12-28)。

**入庫與查詢兩側須得同一主鍵(2026-12-28)**:原始項目(未經 `normalizeItem`)直接交給檢測層者,`identity.mjs` 對 `key` 之有無,判準須與契約層(`itemContract.mjs:95`)相同,否則已入庫者查不到自己。判定看**轉成文字之後**是否為空白:`key` 為 `0`、`-0`、`0n` 者是有效之鍵 `'0'`,純空白者視為沒有;不得先以 `v ?` 之真假值篩掉。`canonicalUrl` 為 `0` 者不是網址,視為沒有(入庫側不讀原始項目之 `canonicalUrl`)。兩側不同時以契約層為準(既有資料由它入庫),改查詢側。**刻意保留之差異**:原始項目自帶 `canonicalUrl` 而 `key` 無效者,檢測層依文件之順序 `key → canonicalUrl → url` 取用,契約層一律由 `url` 重算;`link`、`href` 別名只有契約層認。測試:`unit-key-convert` 之 `[identity:兩路徑同鍵]`、`[identity:查得到自己]`、`[identity:空值次序]`、`[slash:輸出]`。

**算主鍵所用之網址設定只有一份:身分定義之 `keyOpt`(2026-12-29)**:契約層(`itemContract.mjs` 之 `convertItem`)未另給之 `unwrapRules`、`normalizeUrlOpt`,逐鍵取自身分物件之內部欄位 `__keyOpt`,兩處皆未給才用預設。why:入庫之 `canonicalUrl` 由契約層算,以原網址查詢者由身分層依 `keyOpt` 算;只有後者看 `keyOpt` 時,已入庫者以原網址查不到自己,且只差應保留參數之網址在批內即被擋掉。
- 有另給者以契約層之值為準(值為物件者整包取代)。兩處皆給而內容不同、或 `unwrap: false` 者是使用端明示之差異,不改結果,由 README 與 JSDoc 告知須給同一份。
- `unwrapRules` 之空值於兩側皆視為未給(判斷集中於 `unwrapRedirectUrl`);不解轉址者給空陣列或 `unwrap: false`。
- 內容於算主鍵時才讀(R20),兩側讀到的是同一份。使用端自製之身分物件沒有 `__keyOpt`,照舊用預設。
- 四個入口之適用:`normalizeItem`、`normalizeItems`、`runListFetch` 皆經 `convertItem`;`runDetailFetch` 只經 `normalizeContent`,不算 `canonicalUrl`,不適用。
- 未給 `keyOpt` 者主鍵逐字不變。盤點:`Grep "__keyOpt" src`(2 處:`identity.mjs` 定義、`itemContract.mjs` 取用)。測試:`unit-fetch-identity` 之 `[setting:…]`。

**`normalizeUrl` 之結果只作識別,不得拿去發送請求(2026-12-28)**:去掉追蹤參數與結尾斜線後可能指到不同頁面。抓取器收到之項目與來源為原物件,抓取用 `url`。盤點:`Grep "canonicalUrl|normalizeUrl\(" src/fetch`(程式碼只在 `itemContract.mjs` 組項目時產生,`attemptFetch`、`runListFetch`、`runDetailFetch` 為 0)。測試:`unit-key-convert` 之 `[slash:抓取用原網址]`。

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

**來源記錄之欄位轉不出文字(2026-12-24)**:`opt.source` 之 `id`、`name`、`kind`、`lang` 與 `opt.fetcherId` 由 `sourceTexts` 於逐項迴圈之前轉換(`itemContract.mjs:188`;`normalizeItem` 同用),拋錯照舊外拋,該來源記為失敗並帶原因,有無項目皆同;逐項之 `try` 只涵蓋項目自己之欄位。why:在逐項之內轉者,整批項目列入 `invalid` 而來源仍為成功。**維持現狀**:找抓取器在開工之前,來源或項目之 `fetcher` 轉不出文字者,以及 `kind` 轉不出文字而未指名抓取器者,整輪拋錯(設定寫錯,同抓取器找不到之處置)。

**日誌標籤不得拋錯(2026-12-24)**:兩個抓取流程之日誌標籤一律由 `util/labelOf.mjs` 之 `labelOf(rec, keys, dflt)` 組成,依序取各欄位之文字,空值、讀取即拋錯或轉不出文字者改用下一個,全部不行者用固定字樣。欄位順序:`runListFetch` 為 `name` → `url` → `id`,固定字樣「未命名來源」;`runDetailFetch` 為 `title` → `url`,固定字樣「未命名項目」,再限長 40 字。why:標籤在逐項隔離之外組成,拋錯會使整輪失敗,其他來源或其他篇已完成之結果一併遺失。盤點:`Grep "\blabelOf\(" src`(3 處:定義 1、兩個流程各 1);`Grep "\b(sourceLabel|itemLabel)\(" src`(6 行:各流程皆為工作函數內、`onSettled`、逐項回調失敗之日誌);`src/fetch` 之日誌不得另以 `oneline(x.title …)` 等自組標籤。

**盤點指令**:`Grep "\bcstr\(" src`(9 行:`keyOf` 4、`keyText` 1、`idProblem` 1、`identity` 1、`openCollection` 2);`Grep "\bkeyText\(" src`(5 行:定義 1、`identity` 2、`itemContract` 2);`Grep "\breturnedKey\(" src`(3 行:定義 1、`identityOf` 與 `keyOf` 各 1);`Grep "\bidProblem\(" src`(4 行:定義 1、`itemContract`、`createSeenStore`、`openCollection` 各 1);`Grep "\bcharProblem\(" src`(5 行:定義 1、`idProblem` 1、`itemContract` 1、`createSeenStore` 2);`Grep "\bString\(" src`(20 行,其中註解 5;逐一確認非鍵);`Grep "toWellFormed\(" src`(2 行,皆在 `itemContract`)。

**測試**:`test/unit-key-convert.test.mjs`(`[keyText]`、`[id:…]`、`[text:…]`、`[identity:…]`、`[keyOf:…]` 等);來源記錄之欄位與日誌標籤見 `test/unit-fetch-inputs.test.mjs` 之 `[source:…]`、`[label:…]`;整批不受單一壞項目影響見 `test/unit-identity-dedup.test.mjs`(真實 LMDB)與 `test/unit-collection-write.test.mjs` 之 `[seen:主鍵無法入庫]`、`[seen:雜湊算不出]`、`[seen:keyOf 不是鍵]`;金標準 `test/unit-key-strategy.test.mjs`。

## R16 清單參數:未給為空,非陣列即拒,元素之檢查分兩種(`listOf`、`assertObjects`、`assertNoPromise`;2026-12-24)

**規則**:清單參數一律經 `util/listOf.mjs` 之 `listOf(v, name)`:`undefined`、`null` 為空清單,其餘非陣列拋 `ContractError` `invalid <名稱>: must be an array`。why:漏寫 `await` 而傳入 Promise、傳入 `Set` 時,當成空清單會「處理 0 筆而回報成功」。

**站點**(`Grep "\blistOf\(" src`,6 處:定義 1、呼叫 5):`mapLimit`(`items`)、`runListFetch`(`opt.sources`)、`runDetailFetch`(`opt.items`)、`insertNew`(`items`)、`createSeenStore` 之 `split`(`items`;`admit` 與 `peek` 共用。字串原被逐字元當成項目)。**刻意不套**:`normalizeItems` 對抓取器之回傳,非陣列即拋 `TypeError`(抓取器實作錯誤,該來源記為失敗,非靜默);`definePipeline` 之 `stages` 須為非空陣列,另有訊息。

**元素須為物件**:元素應為本套件已正規化之記錄,或即將寫入之清單,一律經同檔之 `assertObjects(list, name)`,有元素不是物件(判準為 wsemi `isobj`:類別實例與無原型物件為物件;`null`、字串、陣列、Promise、`Map`、`URL` 實例、稀疏陣列之洞皆不是)即拋 `ContractError` `invalid <清單名>[i]: must be an object`。先看完全部元素才處理任何一筆。站點(`Grep "\bassertObjects\(" src`,4 處:定義 1、呼叫 3):`openCollection.mjs:245`(`insertNew`)、`createSeenStore.mjs:68`(`split`)、`runListFetch.mjs:184`(`filter` 之回傳,清單名 `items`;有無 `seen` 皆同;不合者該來源記為失敗)。why:不是物件之元素並非某一筆資料缺欄位,而是函數寫錯(如非同步之 `map` 漏了 `Promise.all`);未給 `seen` 時若不檢查,`undefined` 會當成新增交給後段。**刻意不套**:`runListFetch` 之 `sources` 與 `runDetailFetch` 之 `items` 由「每個元素都要有抓取器」把關;抓取器回傳之陣列見下。

**抓取器回傳之陣列只擋 Promise**:`normalizeItems` 之 `rawItems` 經同檔之 `assertNoPromise(list, name)`(`itemContract.mjs:187`),有元素為 Promise 即拋 `ContractError` `invalid rawItems[i]: must not be a Promise`,該來源記為失敗;判準為 `util/muteReject.mjs` 之 `isThenable`(有可呼叫之 `then`;讀取 `then` 即拋錯者不算;不用 wsemi `ispm`,它看內部標籤,自製者會得 `false`)。其他不是物件之元素(`null`、`undefined`、字串、數字、陣列、稀疏陣列之洞等)逐項判讀,列入 `invalid` 或照常受理(`URL` 實例有 `href`),其餘項目不受影響。why:解析一筆失敗而回 `null` 是單筆資料之問題,為它使整個來源入不了庫,違反〈為何逐項判定而非整批拒絕〉;Promise 則是函數寫錯,每一筆都會如此。

**內文抓取器回傳之 `links` 同判準**:`normalizeContent`(`itemContract.mjs:255`,同以 `isThenable` 判)見任一元素為 Promise,該篇即為 `ok: false`、`reason: 'bad-return'`,訊息為固定字樣;`links` 之其他元素照常過濾。why:略去 Promise 而仍回成功者,連結靜默消失。

**遭拒收之 Promise 不得成為未處理之拒絕(2026-12-24)**:使用端漏寫 `await` 或把函數寫成非同步,而其回傳遭拒收者,拋錯之前先經 `util/muteReject.mjs` 之 `muteReject(v)` 接上空的 `catch`。why:原因已由所拋之錯誤說明,而該 Promise 其後 reject 時沒有人接,Node 預設會結束整個行程。清單由某一元素使整批拋錯者,全部元素逐一接上,不只被指出之那一個:以同檔之 `muteOnThrow(list, fn)` 包住檢查。

| 站點 | 遭拒收之值 |
|---|---|
| `listOf.mjs:19` | 清單參數 |
| `listOf.mjs:37`(`assertObjects`,`muteOnThrow`) | `insertNew`、`admit`、`peek`、`filter` 回傳之陣列,其全部元素 |
| `listOf.mjs:55`(`assertNoPromise`,`muteOnThrow`) | 抓取器回傳之陣列,其全部元素 |
| `itemContract.mjs:256` | 內文抓取器回傳之 `links`,其全部元素(不拋錯而記為 `bad-return`) |
| `runListFetch.mjs:114`、`runDetailFetch.mjs:75`(`muteOnThrow`) | `sources`、`items` 之全部元素(解析抓取器時拋錯者) |
| `runListFetch.mjs:117` | 與 `opt.seen` 之身分不同之 `opt.identity`(R21) |
| `runListFetch.mjs:126`、`runDetailFetch.mjs:82` | `strictUnhandled: false` 而沒有抓取器之元素;於開工前即接上,輪到它時可能已晚 |
| `itemContract.mjs:184` | 直接呼叫 `normalizeItems` 時之非陣列回傳 |
| `fetcherRegistry.mjs:62` | `match` 之回傳 |
| `identity.mjs:34` | `identityOf`、`keyOf` 之回傳(`returnedKey`);為陣列者對各元素,含巢狀一層 |
| `budget.mjs:128`(`muteOnThrow`) | `reserveMsOf` 所收函數之回傳 |
| `runLogger.mjs:179` | `createLogger` 之 `clock.stamp8()` 之回傳 |
| `createSeenStore.mjs:134` | `toRecord` 之回傳 |
| `createSeenStore.mjs:155,156` | `mark` 之 `x` 與 `fields`(任一不合即兩者皆接) |
| `openCollection.mjs:25` | `get`、`del`、`patch`、`replace`、`insertNew` 之主鍵 |
| `openCollection.mjs:276,302` | `patch` 之 `fields`(先於主鍵之檢查)、`replace` 之 `rec` |

盤點:`Grep "\bmuteReject\(" src` 去除定義檔後 15 處、`Grep "\bmuteOnThrow\(" src` 去除定義檔後 5 處,全在上表。**不在範圍**:記錄內個別欄位之值為 Promise 者(含抓取結果之 `text`、`links` 本身);設定期之參數(`createFetcherRegistry` 之抓取器清單、`definePipeline` 之 `stages`、`createIdentity` 之 `keyOf` 等);直接把 Promise 當單一參數傳給純函數者(`has`、`normalizeItem`、`normalizeContent`、`normalizeUrl` 等);抓取器逾時之後才回來之結果(無人查看);未被拒收而照常交給抓取器之元素。新增[使用端之值遭拒收而拋錯]之站點須一併處理。

**稀疏陣列之洞視為該位置給了 `undefined`(2026-12-29)**:走訪使用端之陣列而須看到每一個位置者,用 `Array.from(list, fn)`、`for…of` 或索引迴圈,不用 `map`、`flatMap`、`forEach`、`filter`、`every`、`some`(略過洞)。why:前置檢查以 `map` 走訪而略過洞,其後之 `for…of` 取到 `undefined`,拋出內部 `TypeError`,`strictUnhandled` 之兩種處置都沒走到;`every` 略過洞則使檢查少看一項。

| 站點 | 狀態 |
|---|---|
| `runListFetch.mjs` 之 `sources`、`runDetailFetch.mjs` 之 `items`、`definePipeline.mjs` 之 `stages`、`fetcherRegistry.mjs` 之 `fetchers`、`normalizeUrl.mjs` 之 `dropParams` | 已套 `Array.from` |
| `listOf.mjs` 之 `assertObjects`、`assertNoPromise`,`normalizeItems` 之逐項迴圈,`mapLimit` | 原已符合(索引或 `for…of`) |
| `createSeenStore.mjs`、`openCollection.mjs` 之 `insertNew`、`runListFetch.mjs` 之 `filter` 回傳 | 不適用:其前已由 `assertObjects` 拒收有洞者 |
| `defineFetcher.mjs` 之 `kinds`、`normalizeContent` 之 `links`、`muteReject.mjs` | 刻意不套:洞與 `undefined` 之結果相同(不匹配任何 `kind`、非合法連結而濾除、沒有 Promise 可接) |

盤點:`Grep "\.(map|flatMap|forEach|filter|every|some|reduce)\(" src`,對象為使用端之陣列者逐一對照上表。測試:`unit-fetch-identity` 之 `[hole:…]`。

**測試**:`test/unit-fetch-inputs.test.mjs`(`[list:…]`、`[element:…]`、`[links:…]`)、`test/unit-collection-write.test.mjs`(`[input:insertNew]`、`[seen:清單]`);未處理之拒絕以子行程驗離開碼 0 且標準錯誤為空:`test/unit-rejected-promise.test.mjs`(一支表列上表各站,新增站點即加一列)、`[seen:rejection]`、`[list:rejection]`、`[match:rejection]`、`[keyOf:rejection]`。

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

## R21 清單抓取之契約層與檢測層:身分同一份,項目之去向對得起來(2026-12-29)

**身分只認同一物件**:`runListFetch` 之 `opt.identity` 與 `opt.seen` 皆給者,`opt.identity` 須為 `seen.identity` 本身(`===`),否則於開工前(任何抓取之前)拋 `ContractError` `invalid opt.identity: must be the same object as opt.seen.identity when both are given`。只給其一,或 `seen` 為沒有 `identity` 之自製檢測器者照舊。why:批內去重依前者、入庫去重依後者,兩者不同時擋掉的不是同一批,有項目未入庫即消失;定義是否相同無從比對(可為任意函數),依[歧義取嚴]不猜。

**每一個成功之來源**,`items`(通過格式檢查與批內去重者)之數 = `filtered` + `dupCount` + `fresh` 之數 + 檢測層判為無效者。檢測層判為無效者(契約層收下,其後 `filter` 清掉了識別欄位,或主鍵無法入庫)併入該來源之 `invalid`,形狀同為 `{ reason, raw }`,排在契約層所列者之後,並計入 `stats.invalid`;`maxItems` 截去者不在 `items` 內,不計。why:不列入者憑空少了幾項,而來源仍為成功。

**同一批只印一次警告**:`runListFetch` 有可用之 `opt.log` 者由它印(帶來源名稱與原因),並以內部選項 `__quiet` 告知 `admit` 不再以檢測器自己之日誌印;沒有者由檢測器印。直接呼叫 `admit` 者不變。

**契約參數之合併**:抓取器之 `contract` 逐鍵優先於 `opt.contract`,值為 `undefined`、`null` 者視為未給(`givenOf`;R19),`0`、`false` 是有給;`contract` 本身為 `undefined`、`null` 者全用 `opt.contract`;值為物件者(`normalizeUrlOpt`)整包取代,不逐層合併。`runDetailFetch` 之 `minTextChars` 同此。

| 站點 | 狀態 |
|---|---|
| `runListFetch.mjs` 之 `seenIdentity` 檢查、`givenOf`、`admit` 之後之 `lost` | 已套 |
| `runDetailFetch.mjs` 之 `minTextChars` | 原已符合 |
| `normalizeItem`、`normalizeItems` 之 `opt` | 不適用:只有一份設定,沒有合併 |

盤點:`Grep "\.\.\.\(?[a-zA-Z.?]*contract" src`(1 處:`opt.contract`;抓取器者須經 `givenOf`)、`Grep "__quiet" src`(程式碼 2 處:`runListFetch` 給、`createSeenStore` 認)。

**測試**:`test/unit-fetch-identity.test.mjs` 之 `[both:…]`、`[invalid:…]`(含任意組合之不變式)、`[record:…]`、`[contract:…]`。
