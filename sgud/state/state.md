# 套件現況

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程寫入經驗檔).接續工作先讀本檔.

最近驗證:2027-01-01(dp2096),27 個測試檔以單一次全套執行(mocha 平行模式)1045 passing、0 failing、0 pending;機械變異檢查(改動行)76 項,74 項被殺、2 項等價(省略預設之編碼引數),鎖之鍵與持有判定另 42 項,41 項被殺、1 項補案;實裝 `wsemi` 1.9.136、`w-orm-lmdb` 1.0.132,Node 26.期望依 wsemi 1.9.127 起之行為,較舊之 wsemi 下為紅.

**dp2096(2027-01-01;晚於 1.0.98;規則帳本 R16、R23,README〈相對路徑〉〈Breaking changes〉)**
- 鎖檔、日誌根目錄、集合資料夾之相對路徑於呼叫當時定案,其後切換工作目錄者仍在原處;回傳值與訊息維持所給之寫法.
- 拒收使用端誤給之 Promise 前,改以 wsemi `pm2resolve` 接住其拒絕;只有 `then` 之物件不呼叫其 `then`.
- 同一行程以他種路徑寫法(目錄連結、硬連結、Windows 之大小寫含 `Σ` 者)取本行程持有之鎖者,改為 `ok:false`(規則帳本 R6).

**fg1950(2026-12-31;晚於 1.0.97;規則帳本 R22,README〈Breaking changes〉列改前、改後與使用端作法)**
- 正規化後之記錄器,各方法恆回傳 `undefined`,使用端之方法回傳之 Promise 不交回階段.
- `runListFetch` 印不印得出去重檢測之警告,看方法是否為補上之空操作;以 `ctx.log` 傳入而印不出者,由去重檢測以自己之日誌印,同一批恰印一次.
- 只改文件:取鎖之等待只寫次數與間隔,不寫合計.

**晚於 1.0.96(2026-12-29;規則帳本 R22)**
- 使用端之記錄器拋錯或其 Promise 被拒者不外流:管道、集合之 `close()`、`withCollections`、兩個抓取流程照常完成.

**dp1836(2026-12-29;1.0.96;規則帳本 R1、R3、R6、R15、R16、R21,README〈Breaking changes〉逐條列改前、改後與使用端作法)**
- 算主鍵所用之網址設定只有一份:契約層未另給之 `normalizeUrlOpt`、`unwrapRules` 取自身分定義之 `keyOpt`;未給 `keyOpt` 者主鍵不變.
- `runListFetch`:`opt.identity` 與 `seen.identity` 皆給者須為同一物件;檢測層判為無效者併入 `invalid` 與 `stats.invalid`,每個成功來源之各數對得起來;抓取器 `contract` 之 `undefined`、`null` 視為未給.
- 使用端陣列之空位視同 `undefined`,於開工前或定義期處置.
- `replace` 之自檢失敗只影響同一 `path`、`db` 者;`close()` 回 `{ ok, message }`,失敗者記一則警告.
- 執行鎖清除殘留之步驟只有一份重試(3 次);`normalizeUrl` 之耗時不再隨參數個數平方成長.
- `attemptFetch`、`attemptTimeoutOf` 由主入口公開.

**1.0.95 起(規則帳本 R5、R6、R9、R11、R15、R17～R20,README〈Breaking changes〉逐條列改前、改後與使用端作法)**
- 查詢側與入庫側同一主鍵:`key` 為 `0`、`0n` 是有效之鍵,純空白視為沒有;`normalizeItem`、`normalizeUrl` 之輸出不變.
- 執行鎖:建立後寫不進內容者清除自己所建之鎖檔,再拋原錯誤.
- 路徑與日誌檔名為純空白者拒收;`role`、`echo` 不再以真假值取預設.
- `deadlineMsOf` 恆回 1 以上之安全整數,`limitMin` 過大即拋;`capSeat` 無截止時回原物件.
- `ctx.signal` 與 `ctx.expired()` 恆看同一個 `signal`;`onItem` 所收物件與 `results` 相同.
- 改動行之機械變異已全部跑過,存活者皆已補案或證明等價;1.0.92 所含改動之機械變異只跑過一部分.

**1.0.92 起(規則帳本 R1、R5、R6、R9、R11～R18,README〈Breaking changes〉逐條列改前、改後與使用端作法)**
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

## 功能與狀態

| 功能 | 做到哪裡 | 規則帳本 | 測試檔 |
|---|---|---|---|
| 管道 `definePipeline`／`runPipeline`／`defineStage`／`createContext`(逐段計時、失敗隔離、停止與收尾、可巢狀、逾時之 `signal` 與未落定登記、`spec.summary`、`spec.lock`／`spec.deadlineMs`／`spec.log` 注入介面) | 完成;`signal` 於 `createContext` 時讀一次 | R9、R12、R13、R14、R17、R20 | `test/unit-pipeline.test.mjs`、`test/unit-stage-policy.test.mjs`、`test/unit-timeout-lock.test.mjs`、`test/unit-message-limit.test.mjs`、`test/unit-mutation-supplement.test.mjs` |
| 抓取器 `defineFetcher`／`createFetcherRegistry`／`runListFetch`／`runDetailFetch`、項目契約 `itemContract` | 完成;`match` 只收同步布林;清單參數非陣列、抓取器回傳陣列之元素為 Promise、`filter` 回傳陣列之元素非物件即拒;單次時限由 `attemptTimeoutOf` 決定,`attemptFetch` 照值使用,兩者皆公開;身分與 `seen` 不同者於開工前拒絕,檢測層判為無效者列入 `invalid`;`role` 給了而非兩個有效值之一即拋 | R9、R12、R15、R16、R17、R19、R21 | `test/unit-fetch-runner.test.mjs`、`test/unit-fetch-identity.test.mjs`、`test/unit-fetch-inputs.test.mjs`、`test/unit-key-convert.test.mjs`、`test/unit-collection-write.test.mjs`、`test/unit-message-limit.test.mjs`、`test/unit-rejected-promise.test.mjs`(各層共用) |
| 去重 `createSeenStore`／`createIdentity`／`keyOf`／`normalizeUrl` | 完成;主鍵策略只認自有鍵;鍵收字串、數字與只含其一之陣列;主鍵能否入庫由 `idProblem` 判;自訂 `keyOf`、`identityOf` 之回傳於身分層判讀;原始項目之主鍵與入庫時相同(原始項目自帶 `canonicalUrl` 者,以及契約層與 `keyOpt` 兩處給了不同網址設定者除外,見 R15);`normalizeUrl` 之結果只作識別 | R10、R11、R15、R16、R20 | `test/unit-identity-dedup.test.mjs`、`test/unit-key-strategy.test.mjs`、`test/unit-key-convert.test.mjs`、`test/unit-fetch-identity.test.mjs`、`test/unit-collection-write.test.mjs` |
| 集合層 `openCollection`／`withCollections` | 完成;寫入結果有失敗或無從判定即拋;`close()` 不拋,以回傳值與 `log` 告知 | R1–R4、R15、R16、R17 | `test/unit-open-collection.test.mjs`、`test/unit-collection-write.test.mjs` |
| 執行鎖預設實作 `acquireLock`／`inspectLock`(`spec.lock`) | 完成;讀不到鎖檔回 `held`(`readError`);建不出、讀不到、刪不掉殘留之鎖檔者帶 `code`,`release()` 回結果;寫不進內容者清除自己所建之鎖檔;接管競態見〈已知缺口〉 | R5、R6、R13 | `test/unit-lock.test.mjs`、`test/unit-lock-unreadable.test.mjs`、`test/unit-invalid-param-messages.test.mjs`、`test/unit-default-impl.test.mjs` |
| 截止推導 `deadlineMsOf`／`parseIsoDuration`／`DEADLINE_MARGIN_MS`／`DEADLINE_FLOOR_MS`(`spec.deadlineMs`) | 完成;`limitMin` 上限 150119987579 分,回傳至少 1 | R5、R9 | `test/unit-deadline.test.mjs`、`test/unit-default-impl.test.mjs` |
| 預算介面 `budgetOf`／`reserveOf`／`reserveMsOf`(各段消費剩餘時間) | 完成;無截止時 `capMs`、`capSeat` 皆原樣回傳;保留時間與預算封頂之數值改經集中判讀,收數字字串,訊息改 V19(2026-12-22) | R5、R9 | `test/unit-budget.test.mjs`、`test/unit-default-impl.test.mjs`、`test/unit-numeric-settings.test.mjs`、`test/unit-mutation-supplement.test.mjs` |
| 落檔日誌預設實作 `createRunLogger`／`createLogger`(`spec.log`) | 完成;`cliFail` 委派 wsemi `execCliFailDetail`;檔名各段須為單一檔名片段,路徑與檔名不得為純空白;`echo` 只有 `false` 關閉 | R5、R7、R11、R17、R18、R19 | `test/unit-run-logger.test.mjs`、`test/unit-log-name.test.mjs`、`test/unit-default-impl.test.mjs` |
| 壓行限長 `oneline`(日誌訊息用;`src/util/oneline.mjs`) | 完成;壓平、`n` 之判定與截斷皆委派 wsemi `strOneline`,本函數只補非字串之轉換與預設 200;`n` 無效則不截斷 | R7⑤、R8 | `test/unit-oneline.test.mjs`(輔助 `test/tools/`) |

匯入方式:主入口 `WDataPipeline`(預設匯出物件)含上列 11 個新名稱為屬性;亦可自深層路徑具名匯入(`src/lock/executionLock.mjs`、`src/budget/deadline.mjs`、`src/budget/budget.mjs`、`src/log/runLogger.mjs`),兩者為同一引用(R6).`attemptFetch`、`attemptTimeoutOf` 同此(`src/fetch/attemptFetch.mjs`).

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
