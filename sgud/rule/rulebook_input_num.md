# 規則帳本:數值設定之判讀

本檔由 `rulebook_input.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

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
