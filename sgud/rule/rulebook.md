# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

## 分冊索引

2026-12-26 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增規則時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、集合層之寫入與 find、破壞性變更紀錄 | R1～R4、〈破壞性變更紀錄〉 |
| `rulebook_runner.md` | 執行鎖、截止、預算、`HELD` 登記表、相依邊界、逾時未落定、階段政策、日誌檔名 | R5～R7、R13、R14、R18、R22、R23 |
| `rulebook_input.md` | 傳給 wsemi 之值、查表之鍵、無效參數訊息(含路徑之純空白)、布林、外來錯誤、選項是否給了、設定只讀一次 | R8、R10～R12、R17、R19、R20 |
| `rulebook_input_num.md` | 數值設定之判讀集中於一處(`src/util/numSetting.mjs`) | R9 |
| `rulebook_input_key.md` | 鍵之轉換(含兩側同鍵、網址設定、`normalizeUrl` 之規則)、清單參數(含稀疏陣列之洞)、清單抓取之契約層與檢測層 | R15、R16、R21 |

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
| `close` → `wo.close` | 不拋錯(常寫在 `finally`);失敗者回 `{ ok:false, message }` 並記一則 warn(有給 `opt.log` 者),成功者回 `{ ok:true, message:'' }`。訊息只有集合名與錯誤類別、代碼,不含原訊息(常有資料夾路徑)。`withCollections` 轉交 `log`;`createSeenStore` 自行開啟者以 `opt.lmdb.log`、未給則 `opt.log`,其 `close` 回傳集合之結果,外部傳入者不代關而回 `ok:true` | 已套(2026-12-29;原為吞錯而沒有紀錄) |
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

**規則**:`merge:false` 為 w-orm-lmdb >= 1.0.41 之選項.WOrm 由呼叫端傳入,若為舊版或他後端,選項會被忽略而依預設之 `save` 合併,舊鍵殘留且無任何錯誤.故 `replace` 在對真實集合寫入**之前**,須對該 WOrm 建構函數做一次性自檢(同 path/db 之隔離探針集合,不碰真實集合之任何記錄):先存 `{id,keep,drop,arr:[1,2,3],nest:{a:1,b:1}}`,再以 `{merge:false}` 存 `{id,keep,arr:[9],nest:{a:2}}`,讀回須恰為後者(頂層刪鍵、陣列整筆替換、巢狀物件刪鍵三者皆驗),否則判為不支援.不支援者拋 `ContractError`,訊息含「w-orm-lmdb >= 1.0.41」,真實集合不被改動.判定結果以 WOrm 建構函數為鍵快取(WeakMap).**判定分兩種**:讀回記錄存在且 id 相符而內容不符 → 確定不支援(終態、快取);查無探針記錄或 id 不符、種入/覆寫 `ok` 非 1、探針實例建不起來 → 無法判定(一般 `Error`、不快取、下次重試).`__wdp_probe__` 為保留 cl 名,`openCollection` 拒收.

**判定可共用,自檢之失敗不可(2026-12-29)**:「支援」「不支援」是建構函數之性質,各集合共用;自檢未完成(打不開、讀不回)是該處 `path`／`db` 之問題。同時進行之其他集合等到他處之失敗者,改以自己之位置重做(`assertMergeFalse` 之迴圈),同位置者共用該次失敗而拋錯。why:原共用進行中之 Promise,一個打不開之資料夾會使同時 `replace` 之健康集合全部寫不進。上限:任一時刻至多一個自檢,同一批呼叫之自檢次數不逾相異之位置數。測試:`unit-collection-write` 之 `[probe:一處失敗]`(五個集合)、`[probe:全部失敗]`、`[probe:只差 db]`、`[probe:判定共用]`。

**前提(已文件化,不在支援範圍者)**:支援度視為 WOrm 建構函數之性質,對任何 cl/path/db 一致;會依 cl/path/db 分派到不同後端或版本之工廠,探針結果不能代表業務集合(外審 sol 以此提出,屬設計前提而非可由程式補救;改法需要適配器提供能力宣告或對目標實例原子 replace 原語).

**取捨**:①覆寫後讀回比對鍵集合 —— 偵測時資料已被誤合併,無法滿足「資料不被誤改」,且儲存值為編碼往返結果,鍵集合比對易誤報,故不採為唯一手段;②開集合時自檢 —— `openCollection` 為同步函數無法 await,且不用 `replace` 者不應受牽連,故改為首次 `replace` 時惰性自檢;③探針放同集合(保留 id)—— 會讓真實集合在自檢期間(或行程中斷後)出現非業務記錄,污染 `select`/`count`,故放隔離之探針集合(代價:同 path/db 下多一個空的 `__wdp_probe__` 資料夾;w-orm-lmdb 每個 cl 是獨立 LMDB 環境資料夾 `${url}/${db}/${cl}`).

**測試**補充:`unit-open-collection.test.mjs` 另含:巢狀物件仍往內合併之替身判不支援、自檢讀回異常屬無法判定(一般 Error、不快取、恢復後成功)、保留名拒收、同 id 多個 replace 併行(含首次自檢同時進行)之最終值恰為其中一筆完整記錄.變異驗證(`tmp/mutate.mjs`,13 個變異)全數轉紅.

**測試**:同上 R1 測試檔之 R3 區塊(不支援 merge 之替身 WOrm 呼叫 replace 必拋錯、資料不被誤改).

## R4 集合層 find 之說明與 w-orm 系列條件白名單一致(透傳,不另檢核)

**規則**:`src/dedup/openCollection.mjs` 之 `select(find)`、`count(find)` 把 find 原樣交注入之 WOrm,說明須與系列條件白名單一致(dspec〈一之三〉): 欄位等值 `{欄:純量}`、`$eq $ne $gt $gte $lt $lte`(值為純量)、`$in $nin`(值為純量陣列)、文件層 `$and $or`;不給 find(未給、`undefined`、`{}`)為全部;傳了值卻不是條件物件或使用白名單外運算子(`$regex $not $exists` 等)由 WOrm 整批 reject.本層為透傳出口,**不另檢核、不改寫 find**,故不得再稱「mingo 語法」.

**why**:各 w-orm-* 後端已把關白名單(第 33 項批 1),集合層若仍寫「mingo 語法」會讓開發者誤以為 `$regex`、`$not` 等可用;改寫 find 或另設檢核會與後端漂移(方案 §5.2:透傳出口只更新註解).

**盤點指令**:`Grep "mingo|find" src/dedup/openCollection.mjs`(不得有「mingo」;`select`、`count` 各一處說明).

**站點全集與判準**(2026-10-19):`select` 之 JSDoc(已套)、`count` 之 JSDoc(已套);`wo.select(find)` 透傳 2 處(`select`、`count`):刻意不檢核(白名單由 WOrm 把關).

**測試**:無新增(僅註解變更,行為不變);`npm test` 104 案全綠為不變證據.

## 破壞性變更紀錄

- **2027-01-01(晚於 1.0.98;README〈Breaking changes〉;未切換工作目錄者不變)**:
  - **相對路徑**(R23):`release()`、日誌之各行與 `open`、`replace` 之首次自檢,由執行當時之工作目錄改為以取鎖、建立、開啟當時者為準。
  - **遭拒收之值**(R16):只有 `then` 之物件(如 ORM 之查詢物件)不再呼叫其 `then`;所拋之錯誤不變。
- **2026-12-29(晚於 1.0.95;改前、改後與使用端作法逐條列於 README〈Breaking changes〉;未給 `keyOpt` 者主鍵逐字不變)**:
  - **網址設定**(R15):`keyOpt` 之 `normalizeUrlOpt`、`unwrapRules` 而契約層未另給者,入庫之主鍵由依預設改為依 `keyOpt`;既有資料庫之舊記錄以新主鍵對不上,會再入庫一次。`unwrapRules` 給 `null` 等空值者由不解轉址改為用預設規則。
  - **清單抓取**(R21):`opt.identity` 與 `opt.seen.identity` 不是同一物件者由照常執行改為開工前拋 `ContractError`;檢測層判為無效者併入 `invalid` 與 `stats.invalid`(原不在任何一欄);抓取器之 `contract` 之 `undefined`、`null` 由蓋掉全域值改為視為未給。
  - **稀疏陣列之洞**(R16):由內部 `TypeError`(`dropParams` 為略過)改為視同 `undefined`。
  - **集合層**(R1、R3):`close()` 由無回傳改為回 `{ ok, message }`;`replace` 之自檢失敗只影響同一 `path`、`db` 者。
  - **執行鎖**(R6):清除殘留之步驟由最多重試 12 次改為 3 次,接管之條件不變。
- **2026-12-28(晚於 1.0.94;改前、改後與使用端作法逐條列於 README〈Breaking changes〉;`normalizeItem(s)`、`normalizeUrl` 之輸出不變)**:
  - **查詢側之主鍵**(R15):未經 `normalizeItem` 之原始項目直接交給 `has`／`peek`／`admit`／`mark`／`idOf` 者,`key` 為 `0`、`-0`、`0n` 時由「略過而取網址,或沒有鍵」改為 `'0'`;`key`、`canonicalUrl` 為純空白時由「沒有鍵」改為取下一順位。因此曾以此種原始項目直接 `admit`／`mark`(主鍵由網址算得)之既有記錄,同一原始項目不再對得上。
  - **選項**(R19):`defineFetcher` 之 `role` 為空字串、`false`、`0`、`NaN` 者由靜默成為 `'list'` 改為拋 `ContractError`;`createRunLogger` 之 `echo` 為 `null`、`0`、空字串、`NaN` 者由關閉改為開啟。
  - **路徑與檔名**(R11):`inspectLock`／`acquireLock` 之 `file`、`createRunLogger` 之 `root`、`createLogger` 之 `dir`、日誌檔名各段為純空白(路徑含純空白之段者亦同)一律改為拋錯,且不建出任何檔案。改前依空白之種類而異:全形與不換行空白建出空白名之檔案或資料夾;鎖檔給半形空白亦建出;`root`、`dir` 給半形空白者不拋錯也不寫日誌;檔名各段給半形空白者原即拒收。路徑之訊息字面不變;檔名各段為純空白者訊息為 `invalid <名稱>: must be a non-blank string`。
  - **截止與預算**(R5、R9):`deadlineMsOf` 之 `limitMin` 逾 150119987579 者由 `Infinity` 或不精確之值改為拋錯,`floorMs` 逾安全整數者改用預設,回傳至少為 1;`capSeat` 對 `createContext` 未設截止之脈絡由回傳帶 `budgetMs` 之複本改為回傳原物件。
  - **設定只讀一次**(R20):`createContext` 建立後改動 `opt.signal`,不再影響 `expired()`;`createIdentity` 之 `describe()` 同理。
  - **執行鎖**(R6):鎖檔建立後寫不進內容者,清除本次所建之檔後拋原錯誤(原留下空檔,2 秒內再取得「鎖檔建立中」)。
  - **`onItem`**(R17):項目拋錯時所收物件多 `fetcherId: ''`,與 `results` 相同。
- **訊息與日誌之文字(晚於 1.0.92;wsemi 1.9.127 起)**:自身訊息為空而 `errors` 有多項者由第一項改為各項以 `; ` 相連(R17);限長之文字切點落在代理對中間者整對不取(R8)。`src` 之行為未改,皆由 wsemi 帶入。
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
  - **不改(主控裁定 2026-12-29)**:各站逐來源／逐項之營運標籤(供使用端辨識來源);`mapLimit` 與上列 10 個 `opt === null` 站之 `opt` 為類別實例、陣列等者仍被讀取其屬性(只收斂了 `null`,見 R11)。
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
