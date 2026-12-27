# 套件現況

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程寫入經驗檔).接續工作先讀本檔.

最近驗證:2026-12-26(配合 wsemi 1.9.128,晚於 1.0.92),以該版之編譯複本代換後執行全部 24 個測試檔,合計 931 案:期望改寫前 7 案紅,改寫後重跑該 3 檔(`unit-oneline`、`unit-fetch-inputs`、`unit-collection-write`)全部通過;`src` 只改註解;期望已依 wsemi 1.9.127 起之行為,較舊之 wsemi 下為紅.

2026-12-27(配合 w-orm-lmdb 1.0.125,`patch` 給了之欄整個取代):改寫 `unit-open-collection` 之一案與說明,以 wsemi 1.9.128 之編譯複本執行全部單元檔 931 passing、0 failing.

前次驗證:2026-12-24,當時全部 23 個測試檔逐檔各以單獨行程執行,合計 911 passing、0 failing、0 pending(未以單一行程跑全套);其後之改動(清單元素與 `links` 之檢查、`identityOf` 與 `keyOf` 之回傳、來源記錄之欄位與日誌標籤、遭拒收之 Promise)只跑受影響之 16 檔,0 failing、0 pending,整套(現有 24 檔)尚未重跑;`package.json` version 1.0.91(本輪改動晚於 1.0.91);實裝 `wsemi` 1.9.125、`w-orm-lmdb` 1.0.123,Node 26.

**1.0.91 之後之改動(未發布;規則帳本 R1、R5、R6、R9、R11～R18,README〈Breaking changes〉逐條列改前、改後與使用端作法)**
- 條件 `when`／`match` 只認布林;階段政策欄位於定義期檢查;`summary` 拋錯不改階段結果.
- 階段逾時以第二參數 `{ signal }` 通知;照 `signal` 收工者不列入,仍未落定者列入 `report.unsettled`,執行鎖保留至其落定(背景釋放不受 `onEnd` 影響).掛在外部 `signal` 上之監聽器於工作落定後移除.
- 階段失敗之分類 `rec.reason`:`timeout`、`aborted`、錯誤自帶之字串 `code`(小寫)、`error`.
- 執行鎖:建立、讀取、清除殘留與釋放遇系統錯誤先同步重試;前三者仍失敗而判為占用者帶 `code`,管道記 `error` 並填 `report.lockCode`;`release()` 回 `{ ok, message }` 不拋錯;本行程未釋放者不可再取得.
- 集合層寫入之逐筆結果全數檢查(`insertNew`、`count`、`del`、`patch`、`replace`),寫入錯誤之訊息遮罩;鍵一律經 wsemi `cstr` 轉換,只含一個字串或數字之陣列取其元素.
- 單一項目不合格(主鍵無法入庫、欄位值轉不出文字、文字含孤立代理字元)不影響同來源其餘項目:前兩者列入 `invalid` 並附原因,後者換字後照收.來源記錄自己之欄位(`id`、`name`、`kind`、`lang`)轉不出文字者,該來源記為失敗.
- 抓取器回傳之陣列只有元素為 Promise 時該來源記為失敗,其他不是物件之元素逐項判讀;`filter` 回傳之陣列,其元素須為物件,不合者該來源記為失敗(有無 `seen` 皆同);內文之 `links` 有元素為 Promise 者該篇為 `bad-return`.
- 兩個抓取流程之日誌標籤由 `labelOf` 組成,欄位轉不出文字者改用下一個或固定字樣,不使整輪失敗.
- 自訂 `keyOf`、`identityOf` 之回傳不是鍵者(Promise、物件、`true`、`NaN` 等)拋 `ContractError`,不列入 `invalid`;`false` 與 `undefined`、`null`、空字串同為沒有鍵,列入 `invalid`.
- 使用端漏寫 `await` 而遭拒收之 Promise 其後 reject 者,不成為未處理之拒絕;站點全集見 R16,以一支表列測試涵蓋.
- `admit`、`peek`、`mark` 與 `toRecord` 之輸入於寫入之前檢查,不合即拋.
- 抓取層與集合層之錯誤訊息一律由 `errText` 取得,恆不為空.
- 清單參數、日誌檔名、`dropParams` 給了而無效即拋;讀不到鎖檔視為他人持有.
- 未完:改動行之機械變異尚未全部跑過(前次只跑了一部分,其後又有改動);各項改動已逐一以「改回原寫法即轉紅」驗證.

## 功能與狀態

| 功能 | 做到哪裡 | 規則帳本 | 測試檔 |
|---|---|---|---|
| 管道 `definePipeline`／`runPipeline`／`defineStage`／`createContext`(逐段計時、失敗隔離、停止與收尾、可巢狀、逾時之 `signal` 與未落定登記、`spec.summary`、`spec.lock`／`spec.deadlineMs`／`spec.log` 注入介面) | 完成 | R9、R12、R13、R14、R17 | `test/unit-pipeline.test.mjs`、`test/unit-stage-policy.test.mjs`、`test/unit-timeout-lock.test.mjs`、`test/unit-message-limit.test.mjs` |
| 抓取器 `defineFetcher`／`createFetcherRegistry`／`runListFetch`／`runDetailFetch`、項目契約 `itemContract` | 完成;`match` 只收同步布林;清單參數非陣列、抓取器回傳陣列之元素為 Promise、`filter` 回傳陣列之元素非物件即拒;單次時限由 `attemptTimeoutOf` 決定,`attemptFetch` 照值使用 | R9、R12、R15、R16、R17 | `test/unit-fetch-runner.test.mjs`、`test/unit-fetch-inputs.test.mjs`、`test/unit-key-convert.test.mjs`、`test/unit-collection-write.test.mjs`、`test/unit-message-limit.test.mjs`、`test/unit-rejected-promise.test.mjs`(各層共用) |
| 去重 `createSeenStore`／`createIdentity`／`keyOf`／`normalizeUrl` | 完成;主鍵策略只認自有鍵;鍵收字串、數字與只含其一之陣列;主鍵能否入庫由 `idProblem` 判;自訂 `keyOf`、`identityOf` 之回傳於身分層判讀 | R10、R11、R15、R16 | `test/unit-identity-dedup.test.mjs`、`test/unit-key-strategy.test.mjs`、`test/unit-key-convert.test.mjs`、`test/unit-collection-write.test.mjs` |
| 集合層 `openCollection`／`withCollections` | 完成;寫入結果有失敗或無從判定即拋 | R1–R4、R15、R16、R17 | `test/unit-open-collection.test.mjs`、`test/unit-collection-write.test.mjs` |
| 執行鎖預設實作 `acquireLock`／`inspectLock`(`spec.lock`) | 完成;讀不到鎖檔回 `held`(`readError`);建不出、讀不到、刪不掉殘留之鎖檔者帶 `code`,`release()` 回結果;接管競態見〈已知缺口〉 | R5、R6、R13 | `test/unit-lock.test.mjs`、`test/unit-lock-unreadable.test.mjs`、`test/unit-default-impl.test.mjs` |
| 截止推導 `deadlineMsOf`／`parseIsoDuration`／`DEADLINE_MARGIN_MS`／`DEADLINE_FLOOR_MS`(`spec.deadlineMs`) | 完成(同上) | R5 | `test/unit-deadline.test.mjs`、`test/unit-default-impl.test.mjs` |
| 預算介面 `budgetOf`／`reserveOf`／`reserveMsOf`(各段消費剩餘時間) | 完成(同上);保留時間與預算封頂之數值改經集中判讀,收數字字串,訊息改 V19(2026-12-22) | R5、R9 | `test/unit-budget.test.mjs`、`test/unit-default-impl.test.mjs`、`test/unit-numeric-settings.test.mjs`、`test/unit-mutation-supplement.test.mjs` |
| 落檔日誌預設實作 `createRunLogger`／`createLogger`(`spec.log`) | 完成(同上);`cliFail` 委派 wsemi `execCliFailDetail`;檔名各段須為單一檔名片段 | R5、R7、R17、R18 | `test/unit-run-logger.test.mjs`、`test/unit-log-name.test.mjs`、`test/unit-default-impl.test.mjs` |
| 壓行限長 `oneline`(日誌訊息用;`src/util/oneline.mjs`) | 完成;壓平、`n` 之判定與截斷皆委派 wsemi `strOneline`,本函數只補非字串之轉換與預設 200;`n` 無效則不截斷 | R7⑤、R8 | `test/unit-oneline.test.mjs`(輔助 `test/tools/`) |

匯入方式:主入口 `WDataPipeline`(預設匯出物件)含上列 11 個新名稱為屬性;亦可自深層路徑具名匯入(`src/lock/executionLock.mjs`、`src/budget/deadline.mjs`、`src/budget/budget.mjs`、`src/log/runLogger.mjs`),兩者為同一引用(R6).

## 已知缺口與待辦

- 主入口不提供 ESM 具名匯出(會使 UMD `require()` 形狀變成 `{ default, … }`,見 R6);具名匯入走深層路徑.
- 預設實作引入 `fs`／`path`:UMD 建置時被視為外部模組(rollup 警告「Creating a browser bundle that depends on Node.js built-in modules」);本套件實務上已綁 LMDB(僅 Node),如需瀏覽器端載入須另議.
- 發布後待辦(非本套件):使用端改自 `w-data-pipeline/src/…` 取用執行鎖、截止、預算與日誌之預設實作,並刪除自有之同功能檔(由主控安排).
- 同一輪內,後段(`onError: 'continue'` 之後,或 `always` 段)可能與逾時而未落定之階段重疊;執行鎖只保護下一輪.由使用端以 `signal` 或分開之資料避免(R13).
- 執行鎖之接管競態:兩個行程同時接管同一把殘留或陳舊之鎖時,可能都回 `ok: true`.實測殘留之鎖存在而多個行程於數毫秒內同時起跑者,4 個行程為 45／581 次,2 個行程約 6／40 次;持鎖者正常釋放而無殘留者為 0.待跨行程鎖之共用模組完成後改用,文件已列為限制(R6).
- 孤立代理字元只在 `normalizeItem` 之文字欄位處理;`extra`、`toRecord` 所加之欄位,與略過契約層而直接交給 `admit` 之項目不處理,其中一筆含有者該批寫入失敗.`normalizeContent` 之 `text` 亦不處理,寫回時該筆失敗.
- 遭拒收之 Promise 只處理 R16 所列站點;下列實測仍會成為未處理之拒絕:設定期之參數(`createFetcherRegistry`、`definePipeline` 之 `stages`、`createIdentity` 之 `keyOf`)傳入 Promise、記錄與抓取結果內個別欄位之值為 Promise(含 `links` 本身)、直接把 Promise 當單一參數傳給純函數(`has`、`normalizeItem`、`normalizeContent`、`normalizeUrl` 等)、`match` 一律回 `true` 之抓取器收下之 Promise 元素、`mapLimit` 之元素.
- 來源或項目之 `fetcher` 轉不出文字者,以及 `kind` 轉不出文字而未指名抓取器者,於開工前找抓取器時整輪拋錯:屬設定寫錯,維持現狀(R15).
- `summary`、`when` 不受 `timeoutMs` 限制,永不完成者整輪停在該段,由使用端自負時限(R12、R14).
- 管道、抓取與日誌層輸出之外來錯誤訊息(含 `report.error`)未遮罩憑證;集合層之寫入錯誤已遮罩,讀取錯誤與主鍵未遮罩(R17).
- `test/tools/strictWsemi.mjs` 之第 3 輪替身與現行 wsemi 真 `strTruncate` 在「`str` 為有效非空字串」時逐格相同;`str` 無效時真版先驗 `str`(回 `''`)、替身先驗 `maxLen`(拋錯)——產品與測試皆不走此路徑,未改,待裁示是否對齊.
