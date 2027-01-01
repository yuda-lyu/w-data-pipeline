# w-data-pipeline
A pipeline framework for data fetching, deduplication and staged processing.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-data-pipeline.svg?style=flat)](https://npmjs.org/package/w-data-pipeline) 
[![license](https://img.shields.io/npm/l/w-data-pipeline.svg?style=flat)](https://npmjs.org/package/w-data-pipeline) 
[![npm download](https://img.shields.io/npm/dt/w-data-pipeline.svg)](https://npmjs.org/package/w-data-pipeline) 
[![npm download](https://img.shields.io/npm/dm/w-data-pipeline.svg)](https://npmjs.org/package/w-data-pipeline) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-data-pipeline.svg)](https://www.jsdelivr.com/package/npm/w-data-pipeline)

## 定位
資料抓取、去重與分階段處理之管線框架

## 何時用 / 不適用
- 適用:定時執行之多段作業,需逐段計時、失敗隔離、提前停止與收尾
- 適用:跨輪去重、只處理新項目(`createSeenStore`;ORM 由呼叫端注入,介面同 w-orm-lmdb)
- 適用:作業有時間預算或須防重複執行(`budgetOf`、`acquireLock`)
- 不適用:網頁抓取之實作不內建,須於抓取器內自行呼叫,例如 w-fetch-web 或 w-playwright
- 不適用:定時觸發由外部排程提供;任務之狀態紀錄、逾時判定與告警,請用 w-sysstate
- 不適用:僅比對清單之新增、修改、刪除以驅動任務者,請用 w-data-scheduler;資料之單向同步請用 w-data-syncer

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDataPipeline.definePipeline | spec, spec.name, spec.stages, [spec.log], [spec.deps], [spec.deadlineMs], [spec.lock], [spec.onStart], [spec.onEnd], [spec.onStageEnd], [spec.onError], [spec.always], [spec.when], [spec.timeoutMs], [spec.summary] | 定義一條管道：外部給階段清單，套件給秩序。 |
| WDataPipeline.runPipeline | pipeline, [opt] | 頂層入口：執行一條管道並**一律回傳 report**（不因管道失敗而拋出）。 |
| WDataPipeline.defineStage | spec, spec.name, spec.run, [spec.onError], [spec.always], [spec.when], [spec.timeoutMs], [spec.summary] | 宣告一個管道階段：「一件事 + 它失敗時怎麼辦」。 |
| WDataPipeline.createContext | [opt], [opt.deps], [opt.log], [opt.deadlineMs], [opt.signal] | 建立管道執行脈絡：跨階段共享的資料袋、相依注入、以及時間預算。 |
| WDataPipeline.ContractError |  | 契約違反：注入物不符約定（缺欄位、型別錯、id 重複）。屬設定錯誤，不可續行。 |
| WDataPipeline.StageError |  | 階段執行失敗：包住原始錯誤並標明是哪個階段，避免堆疊追到套件內部就斷線。 |
| WDataPipeline.PipelineError |  | 子管道失敗：**巢狀管道用來把失敗往上傳的載具**。 |
| WDataPipeline.isTimeoutError |  | 是否為逾時錯誤。 |
| WDataPipeline.defineFetcher | spec, spec.id, [spec.role], spec.fetch, [spec.kinds], [spec.match], [spec.timeoutMs], [spec.retries], [spec.retryDelayMs], [spec.contract] | 宣告一個抓取器（依賴注入）。 |
| WDataPipeline.createFetcherRegistry | fetchers | 建立抓取器登錄簿。 |
| WDataPipeline.runListFetch | opt, opt.sources, opt.registry, [opt.seen], [opt.ctx], [opt.log], [opt.concurrency], [opt.timeoutMs], [opt.contract], [opt.identity], [opt.filter], [opt.toRecord], [opt.strictUnhandled], [opt.onSource] | 輪抓多個來源：解析抓取器 → 執行 → 檢查格式 → 已抓過的擋掉。 |
| WDataPipeline.runDetailFetch | opt, opt.items, opt.registry, [opt.ctx], [opt.log], [opt.concurrency], [opt.timeoutMs], [opt.minTextChars], [opt.strictUnhandled], [opt.onItem] | 逐項補抓內文（第二層抓取：項目 → 正文）。 |
| WDataPipeline.attemptFetch | fetcher, target, ctx, timeoutMs | 單一目標的抓取嘗試：依抓取器宣告之 retries／retryDelayMs 重試；逾時亦算一次失敗並可重試。 |
| WDataPipeline.attemptTimeoutOf | fetcher, globalTimeoutMs | 決定某抓取器之單次時限：抓取器有給 timeoutMs 者以其為準（明給 0＝不設限），未給才用全域值。 |
| WDataPipeline.normalizeItem | raw, [opt], [opt.identity], [opt.source], [opt.fetcherId], [opt.unwrap], [opt.unwrapRules], [opt.normalizeUrlOpt], [opt.maxTextChars] | 正規化單一原始項目（抓取器回傳資料的格式約定與檢查）。 |
| WDataPipeline.normalizeItems | rawItems, [opt] | 正規化一批原始項目：逐項檢查 → 批內去重 → 上限截斷。 |
| WDataPipeline.normalizeContent | raw, [opt] | 正規化「補抓內文」抓取器的回傳值。 |
| WDataPipeline.createSeenStore | opt, [opt.collection], [opt.lmdb], [opt.identity], [opt.keyOf], [opt.identityOf], [opt.keyOpt], [opt.log] | 建立去重檢測器：以主鍵判斷是否已抓過。 |
| WDataPipeline.createIdentity | spec, spec.keyOf, [spec.identityOf], [spec.keyOpt] | 建立身分物件：決定「哪個欄位是自然鍵」以及「怎麼算成主鍵」。 |
| WDataPipeline.openCollection | opt | 開啟一個集合（去重檢測器的儲存底座）。用完務必 close()。 |
| WDataPipeline.withCollections | opt, fn | 開啟多個集合並在結束後一律關閉（即使中途拋錯；開到一半失敗者，已開啟之集合亦全部關閉後才拋出原錯）。 |
| WDataPipeline.resolveKeyOf | keyOf | 解析 keyOf 設定為函數。 |
| WDataPipeline.normalizeUrl | url, [opt] | 正規化 URL：去 hash、去追蹤參數、去結尾之斜線。 |
| WDataPipeline.unwrapRedirectUrl | url, [rules] | 解開轉址連結，取出真實網址；無規則命中即原樣回傳。 |
| WDataPipeline.isHttpUrl | url | 是否為可抓取的 http(s) 網址（去重與抓取的最低門檻）：以 http:// 或 https:// 起首、可解析且不含控制字元（空白類者除外）。 |
| WDataPipeline.mapLimit | items, fn, [opt] | 限併發的逐項處理，單項失敗不影響其他項。 |
| WDataPipeline.oneline | s, [n] | 壓成單行並限長，供日誌顯示。 |
| WDataPipeline.normalizeLogger | log | 補齊缺漏的方法，回傳完整的 { info, warn, error, debug }。 |
| WDataPipeline.nullLogger |  | 全靜默 logger（測試用） |
| WDataPipeline.acquireLock | file, [opt], [opt.staleMs] | 取得單例執行鎖 |
| WDataPipeline.inspectLock | file, [opt], [opt.staleMs] | 查詢鎖之狀態(唯讀,不取得、不修改);acquireLock 之判準即此函數,安裝方工具亦以此查詢「是否有行程持鎖在跑」 |
| WDataPipeline.deadlineMsOf | limitMin, [opt], [opt.marginMs], [opt.floorMs] | 由排程上限推導整輪截止毫秒數:max(下限, round(上限分鐘 × 60000) − 邊際) |
| WDataPipeline.parseIsoDuration | s | 解析 ISO-8601 時距(僅 PT…H…M…S)為分鐘數 |
| WDataPipeline.budgetOf | ctx, [ctx.remainingMs], [ctx.expired] | 整輪時間預算的單一消費介面:由 ctx 之 remainingMs／expired 衍生出各段共用的封頂與守門函數。 |
| WDataPipeline.reserveOf | ctx, reserveMs | 選配段之子預算:扣掉保留給後段之時間後才是本段可用——本段之每次 AI 呼叫以「剩餘−保留」封頂,不得吃進後段之最低時間; |
| WDataPipeline.reserveMsOf | v, [where] | 保留時間之取值器(各選配段之 opt.reserveMs 與組裝者之每輪依賴 deps.reserveMs 同經此一份規則):毫秒數或 (ctx) => 毫秒數 → (ctx) => 毫秒數。 |
| WDataPipeline.createRunLogger | opt, opt.root, opt.getISO, [opt.echo] | 建立通用日誌工廠:open 與建立分離,行程層級安全網可在最早期掛上(此時尚未決定 runId、也還沒有檔案可寫)。 |
| WDataPipeline.createLogger | name, opt, opt.dir, opt.clock, [opt.echo] | 日誌工廠:建構即開檔 {dir}/{day}/{stamp}-{name}.log(管道類消費端所用)。 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-data-pipeline
```

#### Example
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-data-pipeline/blob/master/g.mjs)]
```alias
import w from 'wsemi'
import WOrm from 'w-orm-lmdb/src/WOrmLmdb.mjs' //ORM由外部注入(依賴注入), 將來可換相容WOrm實作
import WDataPipeline from './src/WDataPipeline.mjs'


let { definePipeline, runPipeline, defineFetcher, createFetcherRegistry, createSeenStore, runListFetch, runDetailFetch } = WDataPipeline


let test = async () => {
    let ms = []

    let fdDb = `./_test_pipeline_db`
    w.fsCleanFolder(fdDb)

    //pages, 模擬站台之內文頁, 實務上於defineFetcher之fetch內改用curl/原生fetch/playwright等實作抓取
    let pages = {
        'https://example.com/post/a': `文章A的內文, `.repeat(10),
        'https://example.com/post/b': `文章B的內文, `.repeat(10),
        'https://example.com/post/c': `文章C的內文, `.repeat(10),
    }

    //registry, 注入抓取器: list角色接來源回項目清單, detail角色接項目回內文, 「怎麼抓」完全由外部決定
    let registry = createFetcherRegistry([
        defineFetcher({
            id: 'sim-list',
            role: 'list',
            kinds: ['sim'],
            fetch: (src) => src.items, //模擬回傳清單
        }),
        defineFetcher({
            id: 'sim-detail',
            role: 'detail',
            match: () => true,
            fetch: (item) => ({ ok: true, text: pages[item.url] || '' }),
        }),
    ])

    //seen, 去重檢測器(LMDB): keyOf必填, 'raw'=sha1(自然鍵), 自然鍵預設取用順序 key → canonicalUrl → url
    let seen = createSeenStore({
        lmdb: { WOrm, path: fdDb, db: 'wdp', cl: 'docs' },
        keyOf: 'raw',
    })

    //pl, 管道: 外部給階段清單, 套件給秩序(逐段計時/失敗隔離/停止與收尾/時間預算)
    let pl = definePipeline({
        name: '抓取彙整',
        stages: [
            {
                name: 'collect',
                run: async (ctx) => {
                    let r = await runListFetch({
                        sources: ctx.deps.sources,
                        registry,
                        seen,
                        toRecord: (it) => ({ ...it, status: 'new' }), //入庫前補業務欄位
                    })
                    if (r.stats.fresh === 0) {
                        return { stop: true, reason: '本輪無新資料', fresh: [] } //提前收工, 後續段跳過
                    }
                    return { fresh: r.fresh, dup: r.stats.dup }
                },
            },
            {
                name: 'enrich',
                run: async (ctx) => {
                    let r = await runDetailFetch({
                        items: ctx.prev.fresh, //上一段回傳值
                        registry,
                        minTextChars: 10, //空殼頁防護
                    })
                    return { okCount: r.stats.ok, chars: r.stats.chars }
                },
            },
            {
                name: 'patrol',
                always: true, //收尾巡檢: 已停止/已中止仍執行
                run: async () => ({ count: await seen.count() }),
            },
        ],
    })

    //rounds, 三輪來源數據: 第1輪含批內重複(utm變體), 第2輪僅1篇為新, 第3輪全為已抓過
    let rounds = [
        [
            { url: 'https://example.com/post/a', title: '文章A' },
            { url: 'https://example.com/post/a?utm_source=news', title: '文章A(utm變體)' }, //batch內判重
            { url: 'https://example.com/post/b', title: '文章B' },
        ],
        [
            { url: 'https://example.com/post/b', title: '文章B' }, //已抓過
            { url: 'https://example.com/post/c', title: '文章C' }, //新
        ],
        [
            { url: 'https://example.com/post/a', title: '文章A' },
            { url: 'https://example.com/post/b', title: '文章B' },
            { url: 'https://example.com/post/c', title: '文章C' },
        ],
    ]
    for (let i = 0; i < rounds.length; i++) {
        let sources = [{ id: 'blog', name: '模擬部落格', kind: 'sim', items: rounds[i] }]
        let report = await runPipeline(pl, { deps: { sources } }) //頂層入口一律回傳report, 檢查report.ok即可
        let sts = report.stages
        ms.push({ [`round${i + 1}`]: `ok[${report.ok}], stopped[${report.stopped}], ` + sts.map((s) => `${s.name}[${s.status}]`).join(', ') })
        let fresh = sts[0].result?.fresh || []
        ms.push({ [`round${i + 1} 新增`]: fresh.map((it) => it.title).join(', ') || '(無)' })
        ms.push({ [`round${i + 1} 巡檢`]: `庫內共${sts[2].result.count}筆` })
    }

    //has, 鬆散查詢與正式項目走同一身分定義: 帶utm的網址查得到自己
    let b = await seen.has('https://example.com/post/a?utm_source=x')
    ms.push({ 'has utm變體': b })

    //clear
    await seen.close()
    w.fsDeleteFolder(fdDb)

    console.log('ms', ms)
    return ms
}
await test()
    .catch((err) => {
        console.log(err)
    })
// => ms [
//   {
//     round1: 'ok[true], stopped[false], collect[ok], enrich[ok], patrol[ok]'
//   },
//   { 'round1 新增': '文章A, 文章B' },
//   { 'round1 巡檢': '庫內共2筆' },
//   {
//     round2: 'ok[true], stopped[false], collect[ok], enrich[ok], patrol[ok]'
//   },
//   { 'round2 新增': '文章C' },
//   { 'round2 巡檢': '庫內共3筆' },
//   {
//     round3: 'ok[true], stopped[true], collect[ok], enrich[skip], patrol[ok]'
//   },
//   { 'round3 新增': '(無)' },
//   { 'round3 巡檢': '庫內共3筆' },
//   { 'has utm變體': true }
// ]
```

## 用法
兩段管線:先取清單並做批內去重,再取標題(跨輪去重與內文抓取見上方 Example):

```alias
import WDataPipeline from 'w-data-pipeline'

let { definePipeline, runPipeline, defineFetcher, createFetcherRegistry, runListFetch } = WDataPipeline

//「怎麼抓」由呼叫端以抓取器提供, 此處以記憶體清單代替網路抓取
let registry = createFetcherRegistry([
    defineFetcher({ id: 'sim-list', role: 'list', kinds: ['sim'], fetch: (src) => src.items }),
])

let pl = definePipeline({
    name: '抓取彙整',
    stages: [
        {
            name: 'collect',
            run: async (ctx) => (await runListFetch({ sources: ctx.deps.sources, registry })).fresh,
        },
        {
            name: 'titles',
            run: async (ctx) => ctx.prev.map((v) => v.title),
        },
    ],
})

let sources = [{
    id: 'blog',
    name: '模擬部落格',
    kind: 'sim',
    items: [
        { url: 'https://example.com/post/a', title: '文章A' },
        { url: 'https://example.com/post/a?utm_source=news', title: '文章A(utm變體)' },
        { url: 'https://example.com/post/b', title: '文章B' },
    ],
}]
let report = await runPipeline(pl, { deps: { sources } })
console.log(report.ok, report.stages.map((s) => `${s.name}[${s.status}]`).join(', '))
// => true collect[ok], titles[ok]
console.log(report.stages[1].result)
// => [ '文章A', '文章B' ]
```

抓取一般用 `runListFetch`、`runDetailFetch`.須自行安排逐項流程者(例如抓取前後另有預約、改狀態或換抓取器之步驟)直接用 `attemptFetch`,時限、重試與逾時之 `signal` 通知與兩個流程相同;回傳值須自行以 `normalizeItems` 或 `normalizeContent` 檢查:

```alias
import WDataPipeline from 'w-data-pipeline'

let { defineFetcher, attemptFetch, attemptTimeoutOf, normalizeContent } = WDataPipeline

let fetcher = defineFetcher({ id: 'sim-detail', role: 'detail', kinds: ['sim'], retries: 1, fetch: async (item) => ({ ok: true, text: `${item.title}之內文` }) })
let item = { url: 'https://example.com/post/a', title: '文章A' }

//attemptTimeoutOf: 抓取器有給 timeoutMs 者用其值, 未給才用第二參數(毫秒)
let raw = await attemptFetch(fetcher, item, {}, attemptTimeoutOf(fetcher, 30000))
let r = normalizeContent(raw, { fetcherId: fetcher.id })
console.log(r.ok, r.text)
// => true 文章A之內文
```

## 階段之條件、取消與逾時
```alias
let pl = definePipeline({
    name: '抓取彙整',
    lock: () => acquireLock('./data/run.lock', { staleMs: 65 * 60000 }),
    stages: [
        {
            name: 'collect',
            timeoutMs: 60000, //逾時即不再等待; 工作是否真的停下由 run 回應 signal 決定
            when: (ctx) => ctx.deps.sources.length > 0, //回 true 才跑, 回 false 記為 skip
            run: async (ctx, { signal }) => {
                let rs = []
                for (let src of ctx.deps.sources) {
                    signal.throwIfAborted() //逾時或外部中止後不再處理下一筆
                    rs.push(await (await fetch(src.url, { signal })).text()) //進行中之請求一併取消
                }
                return rs
            },
        },
    ],
})
let report = await runPipeline(pl, { deps: { sources } })
console.log(report.unsettled)
// => [] 有逾時而仍在執行之階段時為其名稱, 例如 [ 'collect' ]
```

- **`when`**：可為非同步；只認 `true`（照跑）與 `false`（記為 `skip`，原因「條件未成立」）。回傳其他值（含漏寫 `return` 而得之 `undefined`）或拋錯，視為該階段失敗，照 `onError` 處理，`always` 段照跑，`runPipeline` 仍回傳 report。`when` 不受 `timeoutMs` 限制，也不計入該階段之 `ms`；會查資料庫或網路者須自帶時限。
- **抓取器之 `match`** 只認同步之 `true`／`false`；回傳其他值（含 Promise）時 `resolve` 拋 `ContractError`。需先查資料才能判斷者，查好後放進目標或 `ctx`。
- **`onError`、`always`、`when`、`summary`** 於定義期檢查，`defineStage` 與 `definePipeline` 同一套規則：未給（`undefined`、`null`）取預設，給了而無效即拋 `ContractError`。`summary` 可為非同步，會等它完成，不受 `timeoutMs` 限制，會查資料庫或網路者須自帶時限；執行時拋錯只記 warn，不影響階段之成敗。
- **`run` 之第二參數 `{ signal }`**：每個階段各有一個 `AbortSignal`。一般段於本階段逾時或外部中止（`ctx.signal`）時中止；`always` 段只於本階段自己逾時時中止，要知道外部是否已中止者讀 `ctx.signal`（收尾段多在外部中止之後才執行，合併會使它一開始就被取消）。以子管道作為階段者，父層逾時會使其後續之非 `always` 段以「已中止」略過。自行包裝 `run` 者須把第二參數一併轉交。`runPipeline` 之 `signal` 請給真正之 `AbortSignal`：自製之 `{ aborted }` 物件只用來判斷要不要開始下一段，執行中之階段收不到中止通知，子管道內之階段也收不到父層之逾時通知。
- **逾時之階段仍可能在執行**：逾時只是不再等待。返回時尚未結束者列於 `report.unsettled`（子管道內者為 `子管道名/階段名`），`runPipeline` 不等待它們；收到 `signal` 即結束者（如把它交給 `fetch` 或 `timers/promises`）不列入。有列入者時，執行鎖會保留至其全部結束才於背景釋放，其間再次執行會得到 `lockSkipped: true`，以免兩輪同時寫入。不理會 `signal` 又無自帶時限而永不結束者，會使同一行程之後續各輪一直略過，直到行程重啟；他行程則於持鎖行程結束或逾其宣告之 `staleMs` 後接管。
- **不保證**：同一輪內之後段（`onError: 'continue'` 之後，或 `always` 段）可能與逾時之階段同時執行，會寫同一份資料者以 `signal` 或分開之資料避免。
- **失敗之原因**（`report.stages[].reason`）：逾時為 `timeout`；拋出 `AbortError` 者（如 `signal.throwIfAborted()`、被取消之 `fetch`）為 `aborted`；錯誤自帶非空字串 `code` 者為其小寫；其餘為 `error`。
- **父管道時間用盡後**，仍會執行之 `always` 子管道視為剩餘時間 0：其一般段以「逾時間預算」略過，`always` 段照跑。
- `runPipeline` 傳入單一階段（`defineStage` 之產出）時直接執行其 `run` 並回傳結果，失敗照樣拋出，不套用 `when`、`timeoutMs`、`onError`。

## 數值設定與主鍵策略之判讀
逾時、重試、延遲、併發、截止、保留與字數／筆數上限，全套件以同一規則判讀（內部件 `src/util/numSetting.mjs`，不由主入口匯出；各站不自寫判斷）：

| 設定 | 有效值 |
|---|---|
| `timeoutMs`、`retryDelayMs` | 0～2147483647 之整數毫秒（`timeoutMs: 0` ＝ 不設限） |
| `retries` | 0 以上之整數（0 ＝ 不重試）；套件不另設上限 |
| `concurrency`、`mapLimit` 之 `limit` | 1 以上之整數（預設 1） |
| `deadlineMs` | 0 以上之安全整數毫秒（0 ＝ 不設限） |
| `staleMs` | 1 以上之整數毫秒（預設 3600000） |
| `maxTextChars`、`maxItems`、`minTextChars` | 0 以上之整數（`minTextChars` 預設 1） |
| `marginMs`、`reserveMs`、`floorMs` | 非負數（`floorMs` 為正數，且不逾 9007199254740991）；`reserveOf` 之保留、`deadlineMsOf` 之邊際與下限 |

- 接受十進位數字字串（如 `'1000'`，轉為數字），不接受 `'0x10'`、`Infinity`、`NaN`、小數（整數類）、負數、包裝物件、逾上限者；`undefined`／`null` 視同未給，用預設。
- **定義期欄位**（`defineFetcher`、`defineStage`、`definePipeline` 之 `timeoutMs`、`retries`、`retryDelayMs`、`deadlineMs`）給了而無效，立即拋 `ContractError`，訊息為 `invalid <名稱>: must be <種類描述>`（不含傳入之值）。
- **執行期選項**（`runListFetch`／`runDetailFetch`／`mapLimit`／`createContext`／`normalizeItem(s)`／`normalizeContent`／`deadlineMsOf`／`reserveOf` 之選項）給了而無效，視同未給、用預設，於開工前判一次，不拋錯。`acquireLock`、`inspectLock` 例外：`staleMs` 決定何時接管他人之鎖，故其 `opt` 與 `staleMs` 給了而無效即拋錯。
- 抓取器之 `timeoutMs` 明給 `0` 為不設限，不套用 `runListFetch`／`runDetailFetch` 之 `timeoutMs`；未給者才套用。
- 清單參數（`runListFetch` 之 `sources`、`runDetailFetch` 之 `items`、`mapLimit` 之 `items`、集合層 `insertNew` 與去重檢測器 `admit`、`peek` 之 `items`）未給視為空清單，給了而非陣列（例如漏寫 `await` 而傳入 Promise）即拋 `ContractError`；`insertNew`、`admit`、`peek` 之元素與 `toRecord` 之回傳須為物件，不合者同樣拋錯，一筆都不寫。`filter` 回傳之陣列，其元素亦須為物件（類別實例可；`null`、字串、陣列、`Map`、`URL` 實例、Promise 皆不可），不合者該來源記為失敗（`reason: 'throw'`），其他來源不受影響。陣列之空位（如 `[a, , b]`）視為該位置給了 `undefined`：`sources`、`items` 依 `strictUnhandled` 於開工前拋錯或記為失敗，`definePipeline` 之 `stages`、`createFetcherRegistry` 之清單與 `dropParams` 拋 `ContractError`。
- `runListFetch` 每一個成功之來源，`items`（通過格式檢查與批內去重者）之數恰為 `filtered`、`dupCount`、`fresh` 之數與去重檢測器判為無效者之和。`invalid` 與 `stats.invalid` 含兩種：抓取器回傳而不符格式者（列在前），以及去重檢測器無法識別或主鍵無法入庫者（列在後，例如 `filter` 清掉了 `key` 與 `url`）；同一批只印一次警告。`maxItems` 截去之項目不計入任何一欄。
- 抓取器之 `contract`（`maxItems`、`maxTextChars`、`unwrap`、`unwrapRules`、`normalizeUrlOpt`、`minTextChars`）逐鍵優先於 `runListFetch` 之 `contract` 與 `runDetailFetch` 之 `minTextChars`；其值為 `undefined`、`null` 者視為未給，`0` 與 `false` 是有給。`normalizeUrlOpt` 為整包取代，不與另一份逐鍵合併。
- 抓取器回傳之陣列，只有元素為 Promise（有可呼叫之 `then`；例如非同步之 `map` 漏了 `Promise.all`）時該來源記為失敗（`reason: 'throw'`）；其他不是物件之元素逐項判讀，`null`、字串、陣列等列入該來源之 `invalid`，其餘項目照收。內文抓取器回傳之 `links` 有元素為 Promise 者，該篇為 `ok: false`、`reason: 'bad-return'`。
- 漏寫 `await` 或 `Promise.all` 而遭拒收之 Promise，其後失敗者不會另外成為未處理之拒絕而結束行程。涵蓋：上列清單參數本身；與 `seen` 一併給 `runListFetch` 之 `identity`；`sources`、`items` 與抓取器、`filter` 回傳之陣列之元素（`mapLimit` 之元素一律照常交給工作函數，不在內）；內文抓取器回傳之 `links` 之元素；`match`、`toRecord`、`keyOf`、`identityOf` 之回傳（後兩者回傳陣列者，含其元素）；`reserveMsOf` 所收函數與 `createLogger` 之 `clock.stamp8()` 之回傳；`mark` 之兩個參數；`patch` 之 `id` 與 `fields`；`replace` 之記錄；`get`、`del` 之 `id`。不涵蓋：記錄內個別欄位之值（如項目之 `title`、來源之 `name`、抓取結果之 `text`，以及 `links` 本身即為 Promise 者）；設定期之參數（`createFetcherRegistry` 之抓取器清單、`definePipeline` 之 `stages`、`createIdentity` 之 `keyOf` 等）；直接把 Promise 當單一參數傳給純函數者（`has`、`normalizeItem`、`normalizeContent`、`normalizeUrl` 等）；抓取器逾時之後才回來之結果。
- 主鍵策略 `keyOf` 只認 `'raw'`、`'asis'`、`'normalized'`、`'unwrapped'` 或自訂函數；其餘（含 `'toString'`、`'constructor'`、`'__proto__'` 等繼承名稱，以及非字串）一律拋 `ContractError`，訊息列出可用策略名，不回顯所給之值。四種策略對同一輸入算出之主鍵與先前版本逐字相同。
- 自訂之 `keyOf` 須同步回傳字串或有限數字（以其文字為主鍵）；回傳 `undefined`、`null`、`false` 或空字串者，該筆視為沒有主鍵而列入 `invalid`。回傳其他值（Promise、物件、陣列、`true`、函數、`NaN`、`Infinity`）是函數寫錯，不是資料之問題，拋 `ContractError`：`invalid return value of keyOf: must be a string or a finite number`；於 `runListFetch` 內為該來源失敗（`reason: 'throw'`）。自訂之 `identityOf` 同此規則（訊息為 `invalid return value of identityOf: …`），另收只含一個字串或數字之陣列；某一筆沒有自然鍵時回傳空字串、`undefined`、`null` 或 `false` 皆可，故 `(it) => typeof it.extra?.guid === 'string' && it.extra.guid` 之寫法可用。經 `runListFetch`、`normalizeItems` 時，`identityOf` 收到的是正規化後之項目，只有 `key`、`url`、`title`、`extra` 等欄位；抓取器之自訂欄位須放進 `extra`，直接寫 `it.guid` 取不到值，每一筆都會視為沒有主鍵。
- 主鍵與自然鍵只收字串與數字（含 BigInt），以及只含一個字串或數字之陣列（取其元素；XML 解析器常把每個欄位包成陣列），`url` 為陣列者同此規則。物件（如 `{ '#text': 'g1' }`）、布林、`Date`、空陣列、多元素陣列與元素為其他型別之陣列視為沒有 `key`，改以網址識別；兩者皆無者為無效項目。請先取出文字再放進 `key`。`key` 為 `0` 者是有效之鍵 `'0'`，純空白者視為沒有；未經 `normalizeItem` 之原始項目直接交給去重檢測器（`has`、`peek`、`admit`、`mark`）者，此判定相同，與入庫時之主鍵一致。
- 單一項目不合格不影響同一來源之其餘項目：主鍵無法入庫者（超過 1000 bytes、含 NUL 或不成對之代理字元）列入 `invalid` 並附原因，雜湊類策略因自然鍵含不成對之代理字元而算不出主鍵者原因相同；欄位之值無法轉為文字者（例如部分 XML 解析器產出之無原型物件）亦只有該項列入 `invalid`，原因為「項目欄位無法轉為文字」（單獨呼叫 `normalizeItem` 則拋原錯誤）；來源記錄本身之 `id`、`name`、`kind`、`lang` 無法轉為文字者屬來源設定寫錯，該來源記為失敗並帶原因；例外：來源或項目之 `fetcher`，以及須用來找抓取器之 `kind`，無法轉為文字者於開工前即整輪拋錯；`runListFetch`、`runDetailFetch` 之日誌標籤遇無法轉為文字之欄位時改用下一個欄位或固定字樣，不影響結果；`normalizeItem`（`runListFetch` 對每一項皆用它）之文字欄位含不成對之代理字元者（emoji 被從中切斷所致）換成 U+FFFD 而照收，`maxTextChars` 亦不從 emoji 中間截斷，故長度可能比上限少 1。`extra`、`toRecord` 所加之欄位，以及直接交給 `admit` 之記錄不轉換，須自行確保可入庫。直接呼叫集合層之函數者，主鍵無法入庫時拋 `ContractError`。
- `normalizeUrl` 剝除之查詢參數由 `dropParams`（正規式，或正規式之陣列）決定，任一命中參數名即剝除，空陣列為不剝除，給了而非正規式即拋 `ContractError`。**預設樣式以前綴比對**（`utm_`、`fbclid`、`gclid`、`ref`、`source`），故 `refid`、`reference`、`sourceId` 等也會被剝除，只差這些參數之網址會得到同一個主鍵；須保留者自給 `dropParams`，去重檢測器經 `keyOpt.normalizeUrlOpt.dropParams` 傳入。預設樣式不會更動，以免既有資料庫之主鍵改變。
- 算主鍵所用之網址設定（`normalizeUrlOpt`、`unwrapRules`）寫在 `createSeenStore` 或 `createIdentity` 之 `keyOpt` 一處即可：`normalizeItem`、`normalizeItems` 之選項與 `runListFetch` 之 `contract`（含抓取器之 `contract`）未給之鍵，逐鍵取自身分定義之 `keyOpt`，兩處皆未給才用預設，故入庫之項目以原網址查詢（`seen.has(url)`）查得到。兩處皆給而內容不同，或 `contract` 給 `unwrap: false` 者，入庫項目之 `canonicalUrl` 依 `contract`，以原網址查詢者依 `keyOpt`，會是不同之主鍵，須由使用端給同一份。`runDetailFetch` 不算主鍵，與此無關。
- `runListFetch` 之 `identity` 只在沒有 `seen` 時須給；兩者皆給者，`identity` 須為 `seen.identity` 本身（同一物件），否則於開工前拋 `ContractError`：批內去重與入庫去重若用不同之身分定義，擋掉的不是同一批。
- `normalizeUrl` 去結尾斜線時看整串網址，不看路徑：去 hash 與追蹤參數之後，整串以 `/` 結尾且路徑不是 `/` 者去掉一個。故 `/a/` 得 `/a`；`/a/?id=1` 不變，與 `/a?id=1` 為不同之主鍵；`/s?next=/foo/` 得 `/s?next=/foo`，去掉的是參數值結尾之 `/`。此規則同樣不會更動。結果只作識別，可能與原網址指到不同頁面，抓取一律用項目之 `url`（抓取器收到的即為原網址），不用 `canonicalUrl`。
- 無效參數之錯誤訊息為英文 `invalid <名稱>: must be <種類描述>`，不含傳入之路徑、網址或資料內容；僅「鎖與日誌之既有訊息字面」（見〈執行鎖之預設實作〉與〈日誌之預設實作〉）維持不變。

## Compatibility
`openCollection({ WOrm, path, db, cl })` takes the ORM constructor from the caller (dependency injection). The injected ORM must follow the w-orm-lmdb interface: `select`, `selectByPk`, `insert`, `save`, `del`, `close`, where `save` and `del` report a single-record failure as `{ ok: 0, err }` instead of rejecting. `insert` must support the option `returnList: true` and resolve to an array as long as its input, one `{ ok, nInserted }` per record in the same order; any other shape makes `insertNew` throw, because it cannot tell which records are new.

When a write rejects as a whole, the storage layer may already have written some of the records (a failure half-way is not rolled back), and this package cannot tell which. Those records count as duplicates in the next round and will not show up in `fresh` again, so select the work of later stages by a status field in the record, not only by `fresh`.

`patch(id, fields)` passes the given fields to `save`. Each given field replaces the stored field as a whole, whatever it holds (a scalar, an array or an object); fields that are not given, or given as `undefined`, stay. To change one key of an object field, read the record with `get` and give the whole field, for example `patch(id, { conf: { ...rec.conf, size: 14 } })`. This is what `save` of the injected ORM does: up to w-orm-lmdb 1.0.124, a given object or array was merged into the stored one instead.

`replace` additionally requires **w-orm-lmdb >= 1.0.41**: it overwrites the whole record in one write transaction with `save(data, { merge: false })`. Older versions and other backends ignore that option and silently keep the keys that the new record does not give, which would leave stale keys behind. So the first `replace` per WOrm constructor runs a one-time self-check on an isolated probe collection `__wdp_probe__` under the same `path` and `db` (the probe record is removed on a best-effort basis and an empty folder remains there; no record of your collection is touched). If the supplied WOrm does not honor `merge: false` (top-level keys, arrays and nested objects are all checked), `replace` throws a `ContractError` mentioning `w-orm-lmdb >= 1.0.41` before writing anything. If the self-check itself cannot finish (for example the probe collection cannot be opened or read back), `replace` throws a plain `Error` and the next call tries again. A self-check that cannot finish only concerns the `path` and `db` it ran on: when several collections call `replace` at the same time, those at another `path` or `db` run their own check instead of failing with it. `patch`, `del` and `insertNew` do not need `merge: false`. Because of that probe collection, `__wdp_probe__` is a reserved `cl` name and `openCollection` rejects it.

The self-check assumes that support for `merge: false` is a property of the WOrm constructor, the same for every `cl`, `path` and `db`. A factory that routes to different backends or versions depending on those arguments is not supported.

`close()` of a collection never rejects, because it is often called in a `finally` block. It resolves to `{ ok: true, message: '' }`, or to `{ ok: false, message }` when the storage layer could not close; the message gives the `cl` and the kind of error, without the folder path. Pass `log` to `openCollection`, `withCollections` or `createSeenStore` to have that message logged as a warning as well. `close()` of a seen store returns the same result for the collection that it opened itself, and `{ ok: true, message: '' }` for a collection that was given to it, which it does not close.

## 預設實作（可選）
`definePipeline` 對執行鎖（`spec.lock`）、截止（`spec.deadlineMs`）與日誌（`spec.log`）只約定介面，外部仍可注入自有實作；套件另提供下列**可選之預設實作**（自執行殼移入，行為與契約不變），不用也不影響既有行為。皆可由主入口物件取得，或自深層路徑具名匯入（兩者為同一份實作）：

```alias
import WDataPipeline from 'w-data-pipeline/src/WDataPipeline.mjs'
let { acquireLock, inspectLock, deadlineMsOf, parseIsoDuration, budgetOf, reserveOf, reserveMsOf, createRunLogger, createLogger } = WDataPipeline

//或自深層路徑具名匯入
import { acquireLock, inspectLock } from 'w-data-pipeline/src/lock/executionLock.mjs'
import { deadlineMsOf, parseIsoDuration, DEADLINE_MARGIN_MS, DEADLINE_FLOOR_MS } from 'w-data-pipeline/src/budget/deadline.mjs'
import { budgetOf, reserveOf, reserveMsOf } from 'w-data-pipeline/src/budget/budget.mjs'
import { createRunLogger, createLogger } from 'w-data-pipeline/src/log/runLogger.mjs'
```

`createLogger` 的 `cliFail` 委派 `wsemi` 的 `execCliFailDetail`（需 `wsemi >= 1.9.39`）；`clock` 為鴨子型別，只呼叫其 `stamp8()` 與 `iso8`，不 import 任何時鐘實作（可傳 `wsemi` 的 `genClockTZ` 產物）。本套件不依賴 w-dispatch-ai。

### 執行鎖之預設實作
`acquireLock(file, { staleMs })` 回傳 `{ ok, message, release }`，與 `spec.lock` 介面相容，可直接交給 `definePipeline`：

```alias
let pl = definePipeline({
    name: '抓取彙整',
    stages: [ /* ... */ ],
    lock: () => acquireLock('./data/run.lock', { staleMs: 65 * 60000 }), //staleMs: 本次宣告之陳舊期限(毫秒，預設 3600000)
})
let report = await runPipeline(pl)
if (report.lockSkipped) {
    console.log(report.stopReason)
    // => 另一個執行中（pid 1234，已執行 12s，陳舊期限 65 分（持鎖者宣告））
}
```

- **取得與釋放**：以 `'wx'`（`O_CREAT|O_EXCL`）原子建立鎖檔；已存在時以 `inspectLock` 判定，可接管者（`corrupt`／`dead`／`stale`）刪除後再建立一次，判定當下已無鎖檔（`none`）者不刪檔而直接再建立一次（至多兩回合，不迴圈；兩個行程同時接管同一把殘留或陳舊之鎖時可能都取得，見已知限制②）；父目錄不存在自動建立。鎖檔被其他程式短暫占用而建不出來、讀不到，或刪不掉可接管之鎖檔時，每一步皆同步重試至多 3 次、每次等 25 毫秒（清除殘留之重新判定與刪除合為一步，共用這 3 次）；一次取鎖至多四步，等候期間本行程不處理其他事；重試刪除之前重新判定，不會刪到等待期間他行程新建之鎖。建立後寫不進內容（如磁碟已滿）者拋出原系統錯誤，並清除本次所建之鎖檔（核對路徑上仍是同一檔才刪；被占用者同步重試至多 5 次、每次等 40 毫秒），下一次取鎖不會被它擋住。`file` 為空字串、純空白、含純空白之段或含 NUL 者拋「需要 file」之錯誤。
- **`release()`**：只在鎖檔 nonce 仍為自己時才刪檔，被接管後晚到的 `release` 不會刪掉接管者的鎖。回傳 `{ ok, message }` 而不拋錯：已刪除、鎖檔已不存在或已非自己之鎖者 `ok` 為 `true`；被占用者同步重試至多 5 次、每次等 40 毫秒仍刪不掉，或遇其他系統錯誤者 `ok` 為 `false`，`message` 為「鎖檔未能刪除（系統錯誤碼 X，&lt;file&gt;）」，此時占用解除後本行程可接管該殘留之鎖，他行程則須等本行程結束或逾 `staleMs`。重複呼叫者第 2 次起不動檔案。`definePipeline` 收到 `ok: false` 或 `release` 拋錯時記 warn「釋放執行鎖失敗」，不影響該輪之結果；自訂鎖之 `release` 不回傳者視為成功。
- **陳舊期限由持鎖者宣告**：鎖檔記 `{ pid, at, staleMs, nonce }`，他人判定一律以持鎖者宣告之 `staleMs` 為準（長時執行宣告數百分鐘、每小時輪次宣告 65 分共用一把鎖時，輪次不會於 65 分後接管仍在跑的長時執行）；鎖檔無宣告值或宣告值不合理（非正整數、逾 7 天）時退回取鎖者之 `opt.staleMs`；`opt.staleMs` 須為正整數毫秒（數字字串亦收），未給取 3600000，給了而無效（`Infinity`、`'0x10'`、小數、逾 4294967295 等）即拋 `invalid opt.staleMs: must be a positive integer (milliseconds)`，`opt` 不是一般物件則拋 `invalid opt: must be a readable object`，皆不動鎖檔。持鎖行程是否存活以 wsemi `isPidAlive` 判定（只有 `ESRCH` 判死，無法判定者視為存活，不搶鎖）。
- **同一行程也互斥**：同一行程內第二次取同一把鎖回 `ok:false`，訊息為「本行程已持有此鎖（&lt;file&gt;）：同一行程內不可重複取得」，不看鎖檔是否還在，也不看路徑寫法（相對路徑、經目錄連結、Windows 之大小寫皆視為同一把）：逾期而被他行程接管並釋放後，原取得者之工作可能仍在執行，故未呼叫 `release` 之前仍不可再取得；此時人工刪除鎖檔無效，須重啟該行程；鎖檔 pid 為本行程但 nonce 不在行程內登記表者視為前一個同 pid 行程之殘留（可接管）。登記表為**模組級單一份**，故同一行程內取用同一把鎖者須用同一份本模組（主入口與深層路徑匯入者即為同一份；兩份實作各有自己的登記表，混用會互判殘留而接管）。
- **`inspectLock(file, { staleMs })`**（唯讀，不取得、不修改）：回 `{ state, pid, at, ageMs, staleMs, staleMsFrom:'holder'|'caller', alive, clockSkew, self }`，`state` 為 `none`（無鎖檔）、`corrupt`（壞檔或逾 2 秒寬限仍空）、`dead`（持鎖行程不存在，或為本行程 pid 之前世殘留）、`stale`（行程存活但逾陳舊期限）、`held`（行程存活且未逾期，含建立中之空檔；鎖檔在而重試後仍讀不到者亦為 `held`，`pid`、`at` 為 `null`，另帶系統錯誤碼 `readError`）、`self`（本行程現持有）。時鐘回撥（鎖時刻在未來）時 `ageMs` 以 0 計並標 `clockSkew`。
- **訊息契約**：被占用時 `message` 前綴為「另一個執行中（pid X，已執行 Ns，陳舊期限 N 分（持鎖者宣告））」；讀不到、建不出或刪不掉殘留之鎖檔時為「另一個執行中（無法讀取鎖檔，系統錯誤碼 X）」「另一個執行中（無法建立鎖檔，系統錯誤碼 X）」「另一個執行中（無法刪除殘留之鎖檔，系統錯誤碼 X）」，結果另帶 `code`（系統錯誤碼；一般占用者無此欄）；`definePipeline` 以 `管道[name] 略過本輪：…` 轉印之（一般占用記為 warn，帶 `code` 者記為 error，且 `report.lockCode` 為該碼，其他情形為空字串），巡檢據字樣比對，不可改字。
- **已知限制**：①pid 重用：持鎖者崩潰而其 pid 被其他長命行程取得時，存活探測誤判為仍在跑，最壞阻擋至持鎖者宣告之期限（被擋之輪次於日誌記「略過本輪」）；②兩個行程同時接管同一把殘留或陳舊之鎖時，後刪者可能刪到先取得者剛建立之鎖而兩者皆取得（殘留之鎖存在而多個行程於數毫秒內同時起跑時，實測 4 個行程為 581 次中 45 次，2 個行程約 40 次中 6 次；前一持鎖者正常釋放而無殘留者為 0。前次異常中止後，請避免多個行程同時起跑）；③休眠喚醒後牆鐘前跳，存活之持鎖者可能被判陳舊；④鎖只涵蓋管線各段，`runPipeline` 回傳前即釋放（有逾時而未結束之階段者，保留至其結束），其後之執行摘要與收尾鉤子不在鎖內，`inspectLock` 回 `none` 不代表該行程已不再使用資料庫；⑤鎖檔在而讀不到、建不出來，或判為殘留而刪不掉（被占用、無權限）時一律視為被占用，長期如此者後續各輪皆略過，須依訊息內之系統錯誤碼人工排除；以 `report.lockCode` 是否非空字串即可與「另一輪正在跑」區分並告警。

### 截止由排程上限推導
排程器之執行上限（如 Windows 工作排程器 `ExecutionTimeLimit`）是外部硬上限，撞到即被強制終止。整輪截止＝上限減安全邊際，上限與截止各專案只該有一份換算：

```alias
let limitMin = parseIsoDuration('PT20M') //ISO-8601 時距(只認 PT…H…M…S)，回分鐘數: PT1H30M → 90、PT90S → 1.5，寫錯即拋錯
let pl = definePipeline({ name: '抓取彙整', stages: [ /* ... */ ], deadlineMs: deadlineMsOf(limitMin) }) //20 分鐘 → 840000 毫秒
```

- `deadlineMsOf(limitMin, { marginMs, floorMs })` ＝ `max(floorMs, round(limitMin × 60000) − marginMs)`，一律取整（下游對非整數各自靜默失效）。`DEADLINE_MARGIN_MS` ＝ 360000（6 分，吸收排程端啟動延遲、子程序強殺保險與單次外部呼叫超出其逾時之量），`DEADLINE_FLOOR_MS` ＝ 600000（上限很短時寧可讓排程上限去截斷，不讓每段都因預算為負而不開工）；`limitMin` 須為非負數（數字字串亦收），否則拋 `invalid limitMin: must be a non-negative number (minutes)`；逾 150119987579（換算成毫秒後超出安全整數）者拋 `invalid limitMin: must be at most 150119987579 (minutes)`；`opt` 非物件視為 `{}`，無效之 `marginMs`（非負數）／`floorMs`（正數，且不逾安全整數）用預設（數字字串亦收）。回傳至少為 1，不會是 0（`deadlineMs` 之 0 為不設限）。
- `parseIsoDuration` 時、分、秒三段皆認（只抓 `PT(\d+)M` 會把 `PT1H30M` 解成 30 分而讓截止靜默走偏）。

### 各段只經 budgetOf(ctx) 消費剩餘時間
截止由 `ctx` 持有（`remainingMs()`／`expired()`）。各段若各寫一份「ctx 有沒有這函數、回值是不是 true」之防禦判斷，寫法必然分歧，且取值時機易錯（工作流開工時取一次剩餘時間，序列後段席位拿到的是數十分鐘前的值）。故預算只有一個擁有者：各段呼叫 `budgetOf(ctx)`，不直接讀 `ctx.remainingMs`／`ctx.expired`。

```alias
run: async (ctx) => {
    let budget = budgetOf(ctx) //容錯 ctx 為 null／缺 remainingMs／缺 expired，皆不拋
    for (let it of items) {
        if (budget.shouldStop()) break //即 expired()
        await work(it, { timeoutMs: budget.capMs(60000) }) //以剩餘時間封頂，下限 1ms；無截止原樣回傳
    }
}
```

- `budgetOf(ctx)` 回 `{ expired, remainingMs, shouldStop, capMs, capSeat }`：`remainingMs()` 無截止回 `Infinity`、負值夾 0、非有限值視為無截止；`capMs(ms)` 以剩餘封頂（下限 1，`ms` 為正數或數字字串才是請求，非正數與無效值視為無要求；無截止原樣回傳 `ms`）。
- **`capSeat(seat)` 為何用 getter**：回傳席位物件之淺拷貝，並把 `budgetMs` 定義為 getter（可列舉）。工作流（如 w-dispatch-ai）於各席位**開工當下**才展開席位規格（`{...seat}`），getter 在那一刻求值，序列後段席位自然拿到當時之剩餘時間；若在工作流開工時就算成數字，後段席位拿到的是數十分鐘前的值，截止切不到它。無截止（含 `createContext` 未設 `deadlineMs` 者）或 `seat` 非物件時回傳原物件，不是複本。本函數只對席位物件做鴨子型別之淺拷貝，不 import w-dispatch-ai。
- `reserveOf(ctx, reserveMs)`（`reserveMs` 為非負數，數字字串亦收，未給、0 或無效視為 0）：選配段之子預算，`remainingMs()` ＝ 整輪剩餘 − 保留（不得吃進後段之最低時間），`canStart(minMs)` ＝ 未逾期且剩餘 ≥ `minMs`（`minMs` 為正數或數字字串，無效視為 0），`shouldStop(minMs)` ＝ `!canStart`。
- `reserveMsOf(v, where)`：保留時間之正規化——未給為 `() => 0`；非負數（數字字串亦收）→ 常數函數；函數 → 包一層檢查回傳（回傳須為非負數，否則呼叫時拋）；其餘拋錯，訊息為 `invalid <where>: must be a non-negative number (milliseconds)`，帶 `where` 出處而不回顯傳入值。

### 日誌之預設實作
```alias
let clock = genClockTZ('Asia/Taipei') //wsemi；本套件只呼叫 clock.stamp8() 與 clock.iso8
let lg = createLogger('run', { dir: './log', clock }) //建構即開檔 ./log/{day}/{stamp}-run.log；echo:false 可關 stdout
let pl = definePipeline({ name: '抓取彙整', stages: [ /* ... */ ], log: lg }) //具 info／warn／error 即可作 spec.log
// 日誌行: [2026-11-01T12:00:00+08:00] INFO  步驟1 collect 完成：…（0.3s）
```

- **格式即契約**：排程執行沒有 console，日誌是唯一的事後診斷來源，消費端之巡檢依此格式（檔名 `{day}/{stamp}-{name}.log`、行首 `[ISO 時間] 等級 訊息`、等級字面 `INFO `／`WARN `／`ERROR` 補成五字元對齊）解析逐輪統計——改動格式須連動其解析端。
- **每次執行獨立成檔**：排程與手動執行會交錯發生，混在同一檔內時，事後要看「某一次執行到底怎麼了」得先從時間戳挑行，而長步驟跨越數分鐘、兩次執行的行必然互相穿插；一次一檔可精準讀取該次完整歷程，「列出最近 N 次執行」也變成 `ls`。
- **open 與建立分離**：`createRunLogger({ root, getISO, echo })` 建立後須 `open(runId, day?, name?)` 才落檔（`{root}/{day||runId前8碼}/{runId}[-{name}].log`）；行程層級安全網（`uncaughtException`／`unhandledRejection`）須在最早期掛上，那時尚未決定 runId、也沒有檔案可寫，故 open 之前的訊息仍輸出 stdout 而不拋錯，open 之後才落檔。`createLogger(name, { dir, clock, echo })` 於建構期即知 stamp 與 name，故包一層立即 open；兩者共用同一份 write，另附 `now`（本次 stamp）、`elapsed()`（自建構以來秒數，一位小數）、`cliFail(r)`（`錯誤` ＋ 嘗試次數 ＋ stderr 前 300 字，委派 wsemi `execCliFailDetail`）。
- **檔名須為單一片段**：`open` 之 `runId`、`day`、`name` 與 `createLogger` 之 `name` 不得含路徑分隔、冒號等檔名禁用字元，亦不得為純空白、`..` 或 Windows 保留名，否則拋 `invalid <名稱>: must be …` 且不建立任何資料夾；否則日誌會寫到日期夾之外，或於 Windows 寫進替代資料流而檔案大小為 0。
- **寫檔失敗吞掉**：日誌是診斷手段而非業務目的，因磁碟滿或權限問題中斷整條管線是本末倒置。
- **同時輸出 stdout**：手動執行時可即時觀察進度，排程執行時無人接收、無副作用。兩個函數之 `echo` 皆只有 `false` 關閉，未給與其他值（含 `null`、`0`、空字串）皆為預設之 `true`。
- **根目錄**：`root`、`dir` 為空字串、純空白、含純空白之段或含 NUL 者，於建立時拋既有訊息（「需要 root」「需要 { dir, clock }」），不建資料夾。
- **兩套方法名**：`log`／`logWarn`／`logError` 與 `info`／`warn`／`error`（同一函數）；`withTag(tag)` 回帶前綴之子記錄器（六個方法），前綴一致才能事後以 grep 逐步驟抽取。

### 相對路徑
`acquireLock` 之 `file`、`createRunLogger` 之 `root`、`createLogger` 之 `dir`、`openCollection` 之 `path` 可給相對路徑，以呼叫當時之工作目錄為準。其後以 `process.chdir` 切換工作目錄者，`release()`、各行日誌與 `replace` 之首次自檢仍在原處，不會動到新工作目錄下之同名項目。

- 回傳之路徑（`open` 之回傳、`file`）與訊息內之路徑維持所給之寫法，切換工作目錄後以該相對路徑開檔者須自行換算，或一開始就給絕對路徑。
- `openCollection` 之 `path` 照所給之寫法交給注入之 WOrm；帶協定之連線字串（如 `mongodb://…`）不是資料夾，恆不轉換。

## Breaking changes
Relative paths after the working directory changes, the same lock under another spelling, and query objects. Applies to the release after 1.0.98. Without `process.chdir`, relative paths work as before.

| Item | Before | Now | What to do |
|---|---|---|---|
| `release()` of a lock whose `file` is a relative path, called after `process.chdir` (a pipeline with `lock` releases in the same way) | It looked for the file under the new working directory. The lock file stayed while `ok` was `true` | The lock file made by `acquireLock` is deleted | Nothing |
| `root` of `createRunLogger` or `dir` of `createLogger` is a relative path and the working directory changes later | The next lines, or the file opened later, were written under the new working directory | They stay in the folder given when the logger was created | Nothing |
| First `replace` of a collection whose `path` is a relative path, called after `process.chdir` | The self-check opened a database under the new working directory | The self-check uses the folder of the collection | Delete the folder `__wdp_probe__` that was left there, if any |
| `acquireLock` in a process that already holds the lock, with another spelling of the path: through a linked folder or a hard link, or (on Windows) with other letter case where the name has letters such as `Σ` | `ok` was `true` and the lock file was replaced, so both callers ran | `ok` is `false`, as for the same spelling; `inspectLock` reports `self` | Nothing |
| An object that has a `then` method but is not a promise (a query object of an ORM, for example), given or returned where it is not accepted | Its `then` was called, which runs the query of many ORMs | Its `then` is not called. The error is the same | Nothing |

Return values of a logger. Applies to the release after 1.0.97.

| Item | Before | Now | What to do |
|---|---|---|---|
| The return value of `info`, `warn`, `error` and `debug` of `ctx.log` and of the logger from `normalizeLogger` | What your method returned. If that was a promise that is rejected, a stage that awaited it failed | Always `undefined` | To wait until a log is written, wait on your own logger, for example with a method of its own that returns the promise |
| `log` of `runListFetch` that was already normalized and has neither `warn` nor `info` (`ctx.log` of a pipeline without `log`, `normalizeLogger({})`, `nullLogger()`), when the seen store cannot identify an item | The warning was written nowhere | The seen store writes it to its own `log`, as when `log` is not given | Nothing |

Errors of a logger. Applies to the release after 1.0.96.

| Item | Before | Now | What to do |
|---|---|---|---|
| A `log` whose method throws, or returns a promise that is rejected (given to a pipeline, a collection, a seen store, `runListFetch`, `runDetailFetch` or `normalizeLogger`) | The error ended the work in progress: the run failed, `close()` was rejected and the other collections stayed open, or the error replaced the original one | The error is dropped and the work goes on; that call returns `undefined` | If the log must not be lost, handle the error inside your logger |

URL settings of keys, items that the seen store cannot identify, and holes in arrays. Applies to the release after 1.0.95. Without `keyOpt`, all keys are the same as before.

| Item | Before | Now | What to do |
|---|---|---|---|
| `keyOpt` (`normalizeUrlOpt`, `unwrapRules`) of `createSeenStore` or `createIdentity`, when the same setting is not given in `contract` of `runListFetch` or in the options of `normalizeItem` and `normalizeItems` | Used only when looking up by URL. Items were stored with a key made by the default rules, so `seen.has(url)` did not find them, and URLs that differ only in a parameter to be kept were dropped as duplicates | Used in both places. The keys of stored items change where the setting makes a difference | New database: nothing. Existing database: the records stored before are not recognized, so they are fetched and stored once more under the new key. To keep the old keys, give the defaults in `contract`: `{ normalizeUrlOpt: {}, unwrapRules: DEFAULT_UNWRAP_RULES }`; looking up by URL then does not find them, as before. If both settings were already given and equal, nothing |
| `unwrapRules: null` in `keyOpt`, or as the second argument of `unwrapRedirectUrl` | Redirect links were not unwrapped | Counts as not given: `DEFAULT_UNWRAP_RULES` is used, as in `normalizeItem` | Give `[]` to turn unwrapping off |
| `identity` and `seen` of `runListFetch` both given, and `identity` is not `seen.identity` | Accepted. Duplicates within a batch were judged by one definition and stored items by the other, so items could be dropped without being stored | `ContractError` before anything is fetched: `invalid opt.identity: must be the same object as opt.seen.identity when both are given` | Leave `identity` out, or give `seen.identity` |
| Items that pass the format check but that the seen store cannot identify, for example because `filter` removed `key` and `url` | Missing from `fresh`, `dupCount` and `invalid`; only the log of the seen store gave their number | Listed at the end of `invalid` of that source and counted in `stats.invalid`; the warning is written once, to the log of `runListFetch` | Expect a higher `stats.invalid` if you compare it with a limit |
| A hole in an array (`[a, , b]`) given as `sources`, `items`, `stages` or the list of fetchers | An internal `TypeError` | Treated as `undefined` at that position: `ContractError` before the start, or a failed entry when `strictUnhandled` is `false` | Nothing |
| A hole in `dropParams` | Ignored | `ContractError`, as for `undefined` in that place | Remove the hole |
| `contract` of a fetcher with a key whose value is `undefined` or `null` | Replaced the value of `contract` of `runListFetch`, for example it removed `maxItems` | Counts as not given | Give `0` for no limit |
| `replace` on several collections at the same time, when the self-check cannot finish in one folder | All of them failed | Only those with the same `path` and `db` fail | Nothing |
| Waiting for a leftover lock file that can neither be read nor deleted reliably | Up to 12 retries in one step | At most 3 retries in one step, as in the others. When a lock is taken over is unchanged | Nothing |
| `close()` of a collection or of a seen store | Resolved to `undefined`, and a failure left no trace | Resolves to `{ ok, message }`; a failure is also logged when `log` is given | Nothing |

Zero and blank keys, blank paths, and options that were read as falsy. Applies to the release after 1.0.94. `normalizeItem`, `normalizeItems` and `normalizeUrl` give the same results as before.

| Item | Before | Now | What to do |
|---|---|---|---|
| Raw item with `key: 0` or `0n` (not passed through `normalizeItem`) given to `has`, `peek`, `admit`, `mark`, `idOf` of the seen store, or to `of` of an identity | The key was skipped and `canonicalUrl` or `url` was used, or there was no key at all | The key is `'0'`, the same key that `normalizeItem` and `runListFetch` store. Raw items with `key: 0` and different URLs are therefore one and the same item | Nothing if the items were stored through `runListFetch` or `normalizeItem`. Records that were stored by giving such raw items directly to `admit` or `mark` have a key made from the URL and will not be found by it; look them up by their URL |
| Raw item whose `key` or `canonicalUrl` is only white space | No key: `invalid` in `admit` and `peek`, `false` from `has`, an error from `mark` | The field counts as not given and the next one is used, as in `normalizeItem` | Nothing |
| `role` of `defineFetcher` given as `''`, `false`, `0` or `NaN` | Silently became `'list'` | `ContractError`; `undefined` and `null` still mean `'list'` | Give `'list'` or `'detail'`, or leave it out |
| `echo` of `createRunLogger` given as `null`, `0`, `''` or `NaN` | Turned the output to stdout off | Only `false` turns it off, as in `createLogger` | Give `false` |
| Lock file path, `root` and `dir` of the loggers that are only white space or contain a segment of only white space; `runId`, `day` and `name` of a log file that are only white space | Depending on the kind of white space: a file or folder with a blank name was created, or (loggers) no log was written and nothing was reported. A file name of ordinary spaces was already rejected | Always rejected, before anything is created: with the existing message for a missing path, or `invalid <name>: must be a non-blank string` for the parts of the file name | Give a real path |
| `limitMin` of `deadlineMsOf` above 150119987579 (minutes) | `Infinity` or an inexact number | An error: `invalid limitMin: must be at most 150119987579 (minutes)` | Give the real limit; leave `deadlineMs` out for no limit |
| `floorMs` of `deadlineMsOf` above 9007199254740991, or below 0.5 | The value itself, or `0`, which means no limit | The default 600000, or `1` | Nothing |
| `capSeat` of `budgetOf(ctx)` when `ctx` has no deadline | A copy with a `budgetMs` getter that returned `Infinity` or the original value | The given object itself, without an added `budgetMs` | Do not change the returned object if the original must stay as it is |
| `signal` of `createContext` | `expired()` read `opt.signal` at each call, so replacing it later changed `expired()` but not `ctx.signal` | Read once when the context is created | Give the signal when the context is created |
| Lock file that was created but could not be written (a full disk, for example) | An empty lock file stayed, and the next attempts within 2 seconds got `ok: false` | The file is removed and the original error is thrown, as before | Nothing |
| Object given to `onItem` of `runDetailFetch` when checking the result threw | Had no `fetcherId` | `fetcherId: ''`, the same content as in `results` | Nothing |

`patch` of a collection. Applies with `w-orm-lmdb` 1.0.125 or later.

| Item | Before | Now | What to do |
|---|---|---|---|
| `patch(id, fields)` with an object or an array in `fields` | The object or array was merged into the stored one | It replaces the stored one as a whole; fields that are not given still stay | To change a part of a field, read it with `get`, change it and give the whole field back |

Texts of messages and logs. Applies to the release after 1.0.92, with `wsemi` 1.9.128.

| Item | Before | Now | What to do |
|---|---|---|---|
| Message for an error that has no message of its own and several entries in `errors` (an `AggregateError`, as for a failed connection), in the results and logs of `runListFetch` and `runDetailFetch`, in the errors of the collection functions, and in the reasons of failed stages and locks | The message of the first entry; for stages and locks, `AggregateError` or no text | The messages of all entries, joined with `; ` | Do not compare the whole text |
| A text cut to a length limit inside a character of two code units (an emoji, for example) | Half of the character was kept | The whole character is left out, so the text is one code unit shorter | Nothing |
Conditions, timeouts, write failures and input checks. Applies to the release after 1.0.91.

| Item | Before | Now | What to do |
|---|---|---|---|
| `when` of a stage or pipeline | Read as truthy or falsy and not awaited, so an async `when` always ran the stage; an error thrown by it made `runPipeline` reject, without a report and without the `always` stages | Awaited; only `true` and `false` are accepted. Any other value, or an error, fails that stage (`onError` applies, `always` stages run, the report is returned) | Return an explicit `true` or `false`. Code that caught errors of `when` around `runPipeline` should check `report.ok` |
| `match` of a fetcher | Read as truthy or falsy, so an async `match` was always selected | Only a synchronous `true` or `false`; anything else makes `resolve` throw `ContractError` | Look up the data first and put it in the target or in `ctx` |
| Stage timeout and the execution lock | The lock was released as soon as the pipeline returned, while the timed-out stage could still be writing | The lock is kept until every timed-out stage has settled; later rounds are skipped meanwhile (`lockSkipped: true`). `report.unsettled` lists those stages | Use the `signal` passed as the second argument of `run`, or give the work its own time limit. Work that ends as soon as it is aborted (a `fetch` given the `signal`, for example) is not listed and does not hold the lock. The `signal` of an `always` stage only reflects its own timeout; read `ctx.signal` for an external abort |
| A sub-pipeline after its parent has timed it out | Its remaining stages went on running | Its remaining stages that are not `always` are skipped with the reason `已中止`; its `always` stages run | Mark what must run in any case as `always` inside the sub-pipeline |
| `report.stages[].reason` of a failed stage | The lowercased `code` of the error, so an aborted `fetch` gave `20` and an error with a numeric `code` gave that number | `timeout`, `aborted` for an `AbortError`, the lowercased `code` when it is a non-empty string, otherwise `error` | Compare with `aborted` instead of `20` or `abort_err` |
| Error thrown by `summary` | The finished stage was recorded as failed | Logged as a warning; the stage stays `ok` | Nothing |
| `onError`, `always`, `when`, `summary` of `definePipeline` and `defineStage` | A wrong value silently became the default, was read as truthy, or failed at run time | `ContractError` at definition time; `always` only accepts a boolean. `null` means not given | Fix the setting |
| Write failures in `insertNew`, `admit`, `mark` and `runListFetch` | A record that failed to be written was counted as a duplicate | They throw; the error carries `added` (records confirmed as new) and `failed` (`[{ id, err }]`). In `runListFetch` that source is `ok: false` and its `fresh` still holds the records that were added | Process `error.added`: those records count as duplicates next time. The ORM's `insert` must support `returnList: true` and report every record |
| `del`, `patch`, `replace`, `insertNew`, `get` and `count` with invalid input or an undecidable result | `del(undefined)` deleted the key `'undefined'`; `patch(id, 'ab')` wrote `{ 0: 'a', 1: 'b' }`; `replace(null)` and `insertNew([null])` surfaced a native `TypeError`; `count` returned 0 when `select` did not return an array | All throw before anything is written (`count` throws after reading). `del` trims the id and checks it like the other functions. `get` still resolves to `null` for a missing or empty id | Pass valid values. Use `raw.del` for a record whose stored key has leading or trailing blanks |
| Whole-batch errors of `insertNew`, `patch`, `replace` and `del` | The original error | A new `Error` whose message carries `cl` and `id` (or the number of records); the original error is in `cause`, and its own non-empty string `code` is copied. Credentials in connection strings are masked in all of them | Decide by `error.cause` or `error.code` |
| `isHttpUrl` and the item contract | Only the prefix was compared, so `'http://'` or `'http://a.com:99999'` passed and failed later when fetched | A URL that cannot be parsed or that contains control characters is an invalid item. Primary keys are unchanged | Nothing |
| Objects as `key` or `id` | An object without its own `toString` became `'[object Object]'`, so different records got the same key and all but the first were dropped as duplicates; one with its own `toString` used the result as the key | Treated as no key: an item falls back to its URL, or is invalid when it has none; the collection functions reject such an id. Booleans, `Date`, `NaN`, and arrays other than one string or number are no longer keys either. Keys made from strings, numbers and an array holding a single string or number (`['g1']`) are unchanged | Convert to a string first (for example `key: node['#text']` or `key: String(value)`); do so with the same conversion as before to keep matching the keys already stored |
| Return value of a custom `keyOf` or `identityOf` that is not a key (a promise, an object, `true`, an array, `NaN`, `Infinity`) | Converted with `String()`, so an async function gave every record the key `'[object Promise]'` and all but the first were dropped as duplicates; `NaN` from `keyOf` listed every record in `invalid` | `ContractError`: `invalid return value of keyOf: must be a string or a finite number` (or `… of identityOf: …`). In `runListFetch` that source is `ok: false`. `undefined`, `null` and an empty string still mean that the record has no key, and so does `false` (from `identityOf` it used to become the key `'false'` for every such record); `0` from `keyOf` is now a key (`'0'`). `identityOf` may also return an array holding a single string or number | Return a string synchronously. From `keyOf`, return `key[0]` instead of `key` for an array holding one string |
| A promise among the elements of the array returned by a fetcher, or given to `normalizeItems` | Listed in `invalid` while the source was reported as successful; if it rejected later, the process ended | `ContractError` (`invalid rawItems[1]: must not be a Promise`); that source is `ok: false` and the other sources go on. Any object with a callable `then` counts as a promise. Other elements that are not objects (`null`, a string, an array) are still listed in `invalid` one by one, and the other items are kept | Use `Promise.all` with an async `map` |
| A promise among the `links` returned by a content fetcher | The link was dropped and the content was reported as successful | That content is `ok: false` with `reason: 'bad-return'`; the other contents go on | Use `Promise.all` with an async `map` |
| Elements of the array returned by `filter` of `runListFetch` that are not objects (`null`, a string, an array, a promise, a `Map`, a `URL` instance) | Put in `fresh` as they were when no `seen` was given | `ContractError` (`invalid items[1]: must be an object`); that source is `ok: false` and the other sources go on | Return records from the array that `filter` received, and use `Promise.all` with an async `map` |
| One item that cannot be stored (id too long, id with NUL or a lone surrogate, text cut inside an emoji) | The write of the whole source failed, and none of its items was stored | Only the item with such an id is listed in `invalid`; `normalizeItem` replaces the broken character in the text fields of an item with U+FFFD (not in `extra`, nor in fields added by `toRecord`). The collection functions throw `ContractError` for such an id | Check `invalid` in the results of `runListFetch`, `normalizeItems`, `admit` and `peek` |
| One item with a field that cannot be converted to text (an object without a prototype, as some XML parsers return) | `normalizeItems` threw a `TypeError`, and the whole source failed | Only that item is listed in `invalid`, with the reason `項目欄位無法轉為文字`. `normalizeItem` called directly still throws. When the field belongs to the source record (`id`, `name`, `kind`, `lang`), that source fails with the reason in `message` (a `name` of this kind used to make the whole `runListFetch` reject). A `fetcher`, or a `kind` that is needed to find the fetcher, still makes the whole call reject. In `runDetailFetch`, a `title` or `url` of this kind used to make the whole call reject and lose the other contents; it now only changes the label in the log | Check `invalid` as above, and `ok` of each source |
| Reason of an item whose key contains a lone surrogate, with a hashing strategy (`raw`, `normalized`, `unwrapped`) | `無法由 identity 取得自然鍵` or `無法取得自然鍵（…）`, as if it had no key | `id 無法入庫（string contains lone surrogate）`, the same as with `asis`; `mark` throws with this text | Nothing |
| `admit`, `peek` and `mark` with something other than objects | A string was read as a list of single characters; a `toRecord` that returned nothing (or a promise) stored a record holding only its id; string `fields` were written as `{ 0: 'a', 1: 'b' }` | `ContractError` before anything is written, for the list, its elements, the return value of `toRecord`, and `x` and `fields` of `mark` | Await promises, convert a `Set` with `Array.from`, and return the record from `toRecord`. Use `has` to look up a single URL or key. A rejected promise given as the list, in the list, as `x` or `fields`, or returned by `toRecord` does not end the process as an unhandled rejection; the `ContractError` is the only error |
| `runId`, `day` and `name` of the run logger | `'../../x'` wrote outside the day folder, and `'job:1'` wrote to an alternate data stream on Windows, leaving a file of 0 bytes | Each must be a single file name segment, otherwise it throws `invalid <name>: must be ...` and creates nothing. `runId` must be a string | Replace such characters before calling |
| An always-run sub-pipeline after the parent's time budget is used up | It ran without a limit (`remainingMs()` was `Infinity`) | It has 0 ms left: its normal stages are skipped and its `always` stages run | Mark what must run at the end as `always` inside the sub-pipeline as well |
| `sources`, `items` (`runListFetch`, `runDetailFetch`, `mapLimit`) given as something other than an array | Processed as an empty list and reported as successful | `ContractError`; `undefined` and `null` still mean an empty list. A rejected promise given as the list, or as an element of `sources` or `items`, does not end the process as an unhandled rejection | Await the promise, or convert a `Set` with `Array.from` |
| `timeoutMs: 0` of a fetcher | The global `timeoutMs` was applied | No limit, as documented | Leave it out to use the global value |
| `dropParams` of `normalizeUrl` | A string silently turned off the whole normalization; an expression with the `g` or `y` flag skipped some parameters | `ContractError` unless it is a `RegExp` or an array of them; flags no longer matter. The default is unchanged | Pass a `RegExp` |
| A lock file that exists but cannot be read (`EBUSY`, `EPERM`, `EACCES`, `EMFILE` and so on) | `inspectLock` returned `corrupt`, and `acquireLock` deleted the lock of a run that was still working | Retried briefly, then `held` with `readError`; `acquireLock` returns `ok: false` with the system error code in its message and in `code`. The pipeline logs that round as an error instead of a warning and sets `report.lockCode` | If every round is skipped with a non-empty `report.lockCode`, fix the permission or the program holding the file |
| A lock file that cannot be created (`EBUSY`, `EPERM`, `EACCES`) | `acquireLock` threw, and the pipeline reported a failed lock | Retried briefly; if the file exists, `ok: false` with `code` as above. It still throws when the file does not exist (a folder that cannot be written to) | Nothing |
| A leftover lock file (`corrupt`, `dead` or `stale`) that cannot be deleted (`EBUSY`, `EPERM`, `EACCES`) | `acquireLock` threw, and the pipeline reported a failed lock | Retried briefly, then `ok: false` with `code`; the pipeline skips that round and sets `report.lockCode` as above. Other errors are still thrown | As for a lock file that cannot be read |
| `release()` of `acquireLock` | Returned nothing, and an undeleted lock file went unnoticed | Returns `{ ok, message }` and never throws; `ok: false` when the lock file could not be deleted after brief retries. The pipeline then logs a warning and no longer reports the lock as released. A custom lock may return the same shape; returning nothing still means success | Check `ok` when you call `release()` yourself |
| `acquireLock` in a process whose own lock was taken over as stale and then released by another process | Succeeded, while the first run in the same process could still be working | `ok: false` until the first holder calls `release()` | Deleting the lock file does not help; restart the process if the first run never ends |

Stricter, single-source reading of numeric settings, own-key-only key strategies and value-free error messages:

- `keyOf` strategy lookup: names inherited from `Object.prototype` (`'toString'`, `'valueOf'`, `'constructor'`, `'__proto__'`, ...) used to resolve to a built-in function and made every key identical, silently de-duplicating a whole batch; they now throw `ContractError` like any unknown name, and so does a non-string `keyOf` (arrays, wrapper objects, symbols, numbers, booleans; these used to be coerced with `String()`). The message lists the available strategy names and no longer echoes the given value. The keys computed by `raw`, `asis`, `normalized` and `unwrapped` are byte-identical to before.
- Numeric settings are read in one place (`src/util/numSetting.mjs`). Decimal numeric strings such as `'1000'` are now accepted and converted; `'0x10'`, `Infinity`, `NaN`, wrapper objects and values over the limit are rejected. For definition-time fields (`timeoutMs`, `retries`, `retryDelayMs`, `deadlineMs` of `defineFetcher`, `defineStage`, `definePipeline`) an invalid value now throws `ContractError` (before: `retries` and `retryDelayMs` silently accepted `Infinity`, `1.5` and `'0x10'`; `definePipeline.deadlineMs` silently treated negatives and strings as "no limit"; `defineFetcher.timeoutMs` and `defineStage.timeoutMs` rejected strings and `null`, and now accept a numeric string and treat `null` as not given). For run-time options (`concurrency`, `timeoutMs`, `limit`, `deadlineMs` of `createContext`, `maxTextChars`, `maxItems`, `minTextChars`, `marginMs`, `floorMs`, `reserveMs`) an invalid value falls back to the default, checked once before any work starts. `staleMs` of `acquireLock` and `inspectLock` decides when the lock of another run is taken over, so an invalid value (`0`, a negative number, a fraction, `Infinity`, `'0x10'`, `'2h'`, more than 4294967295) now throws `invalid opt.staleMs: must be a positive integer (milliseconds)` before the lock file is touched, and an `opt` that is not a plain object (an array, a `Map`, a class instance) throws `invalid opt: must be a readable object`; before, both used the default of one hour. `deadlineMsOf(limitMin)` now accepts a numeric string and its error message became `invalid limitMin: must be a non-negative number (minutes)`. `retries` is capped only by the integer range (0 to 4294967295; `'1e9'` is a valid count).
- Error messages for invalid parameters no longer echo the given value (paths, URLs, data) and follow `invalid <name>: must be <kind>`: `defineFetcher` `role`, `defineStage` `onError`, the numeric fields above, `parseIsoDuration`, `createLogger` `clock` (a clock without `stamp8` used to surface an internal `TypeError`), `openCollection` `path`/`db`/`cl`, the reason of an invalid item URL, and the `strictUnhandled` error of `runListFetch`/`runDetailFetch`. `mapLimit(items, fn, null)` no longer throws a `TypeError`. The messages bound by the lock and log contract (`inspectLock`/`acquireLock`/`createRunLogger`/`createLogger` literals, the lock-busy messages) are unchanged.
- `openCollection`: `db` and `cl` must now be single path segments, and `path`, `db`, `cl` non-blank strings without NUL. `withCollections` keeps a collection named `'__proto__'`.
- Execution lock: process liveness is decided by wsemi `isPidAlive`: only `ESRCH` means dead, any other error (including the former `EACCES`) means alive, so an undecidable check no longer lets another run take over a live lock.
- `opt` argument shape (spec V4): for `createRunLogger`, `createLogger` and `deadlineMsOf`, an `opt` that is not a plain object (array, class instance, `Map`, an object with an inherited key) is now treated as not given instead of having its properties read; plain objects and `Object.create(null)` objects work as before. The contract messages are unchanged. `opt === null` no longer surfaces an internal `TypeError` from `createContext`, `runPipeline`, `createSeenStore`, `openCollection`, `normalizeItem`, `normalizeItems`, `normalizeContent`, `runListFetch`, `runDetailFetch` and `normalizeUrl`; it is treated as not given (other `opt` values behave as before).
- `reserveMsOf(v, where)` now accepts a numeric string (`'900000'`), and its error messages became `invalid <where>: must be a non-negative number (milliseconds)` (and `invalid <where> function result: …` for a function that returns an invalid value); the given value is no longer echoed. `'0x10'`, `Infinity`, `NaN`, negatives and non-numeric strings still throw. `budgetOf(ctx).capMs(ms)`, the `budgetMs` of `capSeat(seat)` and `reserveOf(...).canStart(minMs)` accept numeric strings too; non-positive and invalid values still mean "no request" (or 0), and `capMs` still returns `ms` untouched when there is no deadline. Tests of consuming packages that pin the old `reserveMsOf` message text (or treat `'900000'` as invalid) must be updated.

Collection write failures are no longer silent (requires w-orm-lmdb >= 1.0.41 for `replace`):

- `patch(id, fields)`: a single-record failure (`ok` other than `1`, i.e. `ok: 0` in w-orm-lmdb) now throws an `Error` whose message carries `cl`, `id` and the storage layer's `err` text. The collection layer adds no record content to the message, but `err` is passed through (with credentials in connection strings masked) and an encoder error can quote the offending value. Previously the result was dropped and the call looked successful.
- `replace(rec)`: now a single-transaction overwrite (`save` with `merge: false`) instead of `del` then `insert`. A failed write leaves the original record in place, and there is no gap in which another writer can slip in. A single-record failure throws like `patch`; a supplied WOrm without `merge: false` support throws `ContractError`.
- `del(id)`: resolves to whether a record was really deleted (`true`), and to `false` when the id does not exist (it used to always resolve `true`). A single-record failure, or a rejection such as a closed collection, now throws instead of resolving `false`. The boolean is the storage layer's `nDeleted`: with w-orm-lmdb 1.0.41, several concurrent deleters of the same id can each get `true`, so do not use it to decide who deleted the record. The id is trimmed and checked like in `get`, `patch` and `replace`; use `raw.del` for a stored key with leading or trailing blanks.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-data-pipeline/global.html).
