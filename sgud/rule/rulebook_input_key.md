# 規則帳本:鍵之轉換與清單參數

本檔由 `rulebook_input.md` 於 2026-12-30 續拆(只搬移,標題與內容不變),索引見 `rulebook.md`.內文之「本檔」「上節」「下表」等為拆分前之說法.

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

**遭拒收之 Promise 不得成為未處理之拒絕(2026-12-24)**:使用端漏寫 `await` 或把函數寫成非同步,而其回傳遭拒收者,拋錯之前先經 `util/muteReject.mjs` 之 `muteReject(v)` 接住其拒絕(2027-01-01 起以 wsemi `pm2resolve` 執行而不等待;只有 `then` 之物件,如 ORM 之查詢物件,不呼叫其 `then`:呼叫即執行該查詢)。why:原因已由所拋之錯誤說明,而該 Promise 其後 reject 時沒有人接,Node 預設會結束整個行程。清單由某一元素使整批拋錯者,全部元素逐一接上,不只被指出之那一個:以同檔之 `muteOnThrow(list, fn)` 包住檢查。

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

## R21 清單抓取之契約層與檢測層:身分同一份,項目之去向對得起來(2026-12-29)

**身分只認同一物件**:`runListFetch` 之 `opt.identity` 與 `opt.seen` 皆給者,`opt.identity` 須為 `seen.identity` 本身(`===`),否則於開工前(任何抓取之前)拋 `ContractError` `invalid opt.identity: must be the same object as opt.seen.identity when both are given`。只給其一,或 `seen` 為沒有 `identity` 之自製檢測器者照舊。why:批內去重依前者、入庫去重依後者,兩者不同時擋掉的不是同一批,有項目未入庫即消失;定義是否相同無從比對(可為任意函數),依[歧義取嚴]不猜。

**每一個成功之來源**,`items`(通過格式檢查與批內去重者)之數 = `filtered` + `dupCount` + `fresh` 之數 + 檢測層判為無效者。檢測層判為無效者(契約層收下,其後 `filter` 清掉了識別欄位,或主鍵無法入庫)併入該來源之 `invalid`,形狀同為 `{ reason, raw }`,排在契約層所列者之後,並計入 `stats.invalid`;`maxItems` 截去者不在 `items` 內,不計。why:不列入者憑空少了幾項,而來源仍為成功。

**同一批只印一次警告**:`runListFetch` 之 `opt.log` 印得出警告者(以 R22 規則 3 判;有 `warn`,或只有 `info`)由它印(帶來源名稱與原因),並以內部選項 `__quiet` 告知 `admit` 不再以檢測器自己之日誌印;沒有者由檢測器印。直接呼叫 `admit` 者不變。

**契約參數之合併**:抓取器之 `contract` 逐鍵優先於 `opt.contract`,值為 `undefined`、`null` 者視為未給(`givenOf`;R19),`0`、`false` 是有給;`contract` 本身為 `undefined`、`null` 者全用 `opt.contract`;值為物件者(`normalizeUrlOpt`)整包取代,不逐層合併。`runDetailFetch` 之 `minTextChars` 同此。

| 站點 | 狀態 |
|---|---|
| `runListFetch.mjs` 之 `seenIdentity` 檢查、`givenOf`、`admit` 之後之 `lost` | 已套 |
| `runDetailFetch.mjs` 之 `minTextChars` | 原已符合 |
| `normalizeItem`、`normalizeItems` 之 `opt` | 不適用:只有一份設定,沒有合併 |

盤點:`Grep "\.\.\.\(?[a-zA-Z.?]*contract" src`(1 處:`opt.contract`;抓取器者須經 `givenOf`)、`Grep "__quiet" src`(程式碼 2 處:`runListFetch` 給、`createSeenStore` 認)。

**測試**:`test/unit-fetch-identity.test.mjs` 之 `[both:…]`、`[invalid:…]`(含任意組合之不變式)、`[record:…]`、`[contract:…]`。
