# 套件現況

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程寫入經驗檔).接續工作先讀本檔.

最近驗證:2026-12-22(pl1054),`npm test`(經 `quiet-run --lock`)628 passing(`--no-parallel` 全套連跑 5 次各 628;新增五檔連跑 20 次各 405 案全綠);`package.json` version 1.0.90(本輪未改版、未發布);依賴 `wsemi ^1.9.121`(主控已升).

pl1054 2026-12-22(本輪:主鍵策略查表與數值設定判讀之統一,規則帳本 R9、R10、R11):
- 主鍵策略(`keyStrategies`／`resolveKeyOf`)只認自有鍵,未知名稱拋 `ContractError`(列可用名稱、不回顯傳入值);全 `src/` 以名稱查表之站點已掃(`withCollections` 對外名稱改以 `defineProperty` 建自有鍵).
- 數值設定(逾時、重試、延遲、併發、截止、保留、陳舊期限、字數門檻)全經 `src/util/numSetting.mjs`(包內部件,不匯出):定義期欄位無效拋 `ContractError`(`invalid <名稱>: must be …`)、執行期選項無效取預設、未給取預設、`0` 維持「不限」;收十進位數字字串,不收 `'0x10'`／`Infinity`／小數(整數類)／逾上限;`opt` 須為一般物件,`null` 視同未給.
- 測試:新增 `unit-key-strategy`、`unit-numeric-settings`(26 站 × 11 類輸入)、`unit-numsetting`、`unit-invalid-param-messages`、`unit-mutation-supplement`(機械變異存活者之補案);改 `unit-budget`、`unit-deadline`.機械變異對所有變更行 447 項:初輪殺 378、存活 51、逾時 18;補案 36 項與逾時 18 項重跑全轉被殺,其餘 15 項存活者為等價(證據腳本於本輪報告附件).
- 未做:PL29(派工單明定不做);鎖與日誌之 R5 字面值未改.

## 功能與狀態

| 功能 | 做到哪裡 | 規則帳本 | 測試檔 |
|---|---|---|---|
| 管道 `definePipeline`／`runPipeline`／`defineStage`／`createContext`(逐段計時、失敗隔離、停止與收尾、可巢狀、`spec.lock`／`spec.deadlineMs`／`spec.log` 注入介面) | 完成;介面未變 | — | `test/unit-pipeline.test.mjs` |
| 抓取器 `defineFetcher`／`createFetcherRegistry`／`runListFetch`／`runDetailFetch` | 完成 | — | `test/unit-fetch-runner.test.mjs` |
| 去重 `createSeenStore`／`createIdentity`／`keyOf` | 完成;主鍵策略只認自有鍵,繼承名稱與非字串名稱拋 `ContractError`(2026-12-22) | R10 | `test/unit-identity-dedup.test.mjs`、`test/unit-key-strategy.test.mjs` |
| 集合層 `openCollection`／`withCollections` | 完成;`insertNew`／`count` 之逐筆結果檢查與若干既有行為待裁示 | R1–R4 | `test/unit-open-collection.test.mjs` |
| 執行鎖預設實作 `acquireLock`／`inspectLock`(`spec.lock`) | 完成(自執行殼移入,Gitea #39);行為與契約不變 | R5、R6 | `test/unit-lock.test.mjs`、`test/unit-default-impl.test.mjs` |
| 截止推導 `deadlineMsOf`／`parseIsoDuration`／`DEADLINE_MARGIN_MS`／`DEADLINE_FLOOR_MS`(`spec.deadlineMs`) | 完成(同上) | R5 | `test/unit-deadline.test.mjs`、`test/unit-default-impl.test.mjs` |
| 預算介面 `budgetOf`／`reserveOf`／`reserveMsOf`(各段消費剩餘時間) | 完成(同上);保留時間與預算封頂之數值改經集中判讀,收數字字串,訊息改 V19(2026-12-22) | R5、R9 | `test/unit-budget.test.mjs`、`test/unit-default-impl.test.mjs`、`test/unit-numeric-settings.test.mjs`、`test/unit-mutation-supplement.test.mjs` |
| 落檔日誌預設實作 `createRunLogger`／`createLogger`(`spec.log`) | 完成(同上);`cliFail` 委派 wsemi `execCliFailDetail` | R5、R7 | `test/unit-run-logger.test.mjs`、`test/unit-default-impl.test.mjs` |
| 壓行限長 `oneline`(日誌訊息用;`src/util/oneline.mjs`) | 完成;`n` 由本函數自行以 `iseint` count 判定,有效才轉數字交 wsemi `strTruncate`,無效回壓平整行(wsemi 第 3 輪下游先行,不再依賴 `strTruncate` 對無效 `maxLen` 之寬鬆處置);第 3 輪嚴格版替身下不拋錯 | R7⑤、R8 | `test/unit-oneline.test.mjs`(輔助 `test/tools/`) |

匯入方式:主入口 `WDataPipeline`(預設匯出物件)含上列 11 個新名稱為屬性;亦可自深層路徑具名匯入(`src/lock/executionLock.mjs`、`src/budget/deadline.mjs`、`src/budget/budget.mjs`、`src/log/runLogger.mjs`),兩者為同一引用(R6).

## 已知缺口與待辦

- 主入口不提供 ESM 具名匯出(會使 UMD `require()` 形狀變成 `{ default, … }`,見 R6);具名匯入走深層路徑.
- 預設實作引入 `fs`／`path`:UMD 建置時被視為外部模組(rollup 警告「Creating a browser bundle that depends on Node.js built-in modules」);本套件實務上已綁 LMDB(僅 Node),如需瀏覽器端載入須另議.
- 發布後待辦(非本套件):4 套件(w-knowledge-capture 及其下游 3 套件)與專案端改自 `w-data-pipeline/src/…` 取用;執行殼刪除 `core/lock.mjs`、`core/deadline.mjs`、`core/budget.mjs`、`core/ops/logger.mjs`(由主控安排).
- 集合層待裁示事項見 R1「待裁示」.
- `oneline` 對 4 種舊寬鬆無效 `n`(`'0x10'`、`'0b11'`、`new Number(5)`、`new String('5')`)由截斷改為不截斷(R8);站內呼叫端皆傳字面數字,無影響;待主控確認可接受(派工單曾假設包裝物件新舊相同,實測不同).
- wsemi 第 3 輪後本套件再驗(2026-11-19,wsemi 1.9.69):`test/unit-oneline.test.mjs` 之差分基準原仍呼叫現行 wsemi 之判斷函數,W-20(判斷函數只收原始值)使 `[unit-oneline:9]` 轉紅;已改為基準自足(`test/tools/legacyOneline.mjs` 零 wsemi import,判定語意內嵌,見 R8「改前參考須自足」),全套 222 passing.
- `test/tools/strictWsemi.mjs` 之第 3 輪替身與現行 wsemi 真 `strTruncate` 在「`str` 為有效非空字串」時逐格相同;`str` 無效時真版先驗 `str`(回 `''`)、替身先驗 `maxLen`(拋錯)——產品與測試皆不走此路徑,未改,待裁示是否對齊.
- `oneline` 的 JSDoc 稱截斷後補「…」,實際輸出為 ASCII `...`(wsemi `strTruncate`):文件字面與輸出不符,本輪輸出須逐字不變故未動文字.
