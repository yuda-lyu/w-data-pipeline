import chkPath from 'wsemi/src/chkPath.mjs'
import cstr from 'wsemi/src/cstr.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import maskDiagErr from 'wsemi/src/maskDiagErr.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import { ContractError } from '../core/errors.mjs'
import { errText } from '../util/errText.mjs'
import { assertObjects, listOf } from '../util/listOf.mjs'
import { normalizeLogger } from '../util/logger.mjs'
import { muteReject } from '../util/muteReject.mjs'
import { idProblem } from './idProblem.mjs'

/** 帶協定之連線字串（協定名兩字以上，單一字母者為 Windows 磁碟代號） */
const HAS_SCHEME = /^[A-Za-z][A-Za-z\d+.-]+:\/\//

/** replace 所需之 WOrm 最低相容需求（save 之 option.merge:false 整筆覆寫） */
const MERGE_FALSE_NEED = 'w-orm-lmdb >= 1.0.41'

/** 自檢用探針集合名（保留名，openCollection 拒收）：置於與業務集合相同之 path／db 下，僅暫存自檢記錄、用畢盡力清除，與業務集合隔離 */
const PROBE_CL = '__wdp_probe__'

/** 主鍵檢查：無法入庫者（判準見 idProblem.mjs，與契約層、檢測層同一份）拋錯；回傳轉字串並 trim 後之主鍵 */
function assertId(id, where) {
    const why = idProblem(id)
    if (why !== '') {
        muteReject(id)
        throw new ContractError(`${where}：${why}`)
    }
    return cstr(id).trim()
}

/**
 * WOrm 寫入函數之單筆結果為何算失敗；成功回空字串（fail-closed）。
 *
 * w-orm-lmdb 對單筆失敗不 reject，而以 { ok:0, err } 回報並註明「由呼叫端逐筆檢查」；
 * 本層即是該呼叫端。w-orm 系列規定 ok 僅有 1（成功）與 0（該筆失敗）兩值，故只認 ok === 1；
 * 結果缺漏或 ok 為其他任何值一律視為失敗——無法確認成功就不當成功。
 * err 為儲存層之文字，遮罩連線字串等憑證後轉出；本層不會把記錄內容放進訊息，
 * 但儲存層之編碼錯誤可能引述有問題的欄位值，本層無從過濾。
 */
function failReason(item) {
    if (!isobj(item)) return '逐筆結果缺漏'
    if (item.ok === 1) return ''
    return item.err ? maskDiagText(errText(item.err)) : 'ok 非 1'
}

/** 單筆寫入（patch／replace／del）之結果檢查：失敗即拋錯，訊息帶 cl、id 與原因；成功回該筆結果 */
function assertSaved(item, op, cl, id) {
    const why = failReason(item)
    if (why !== '') throw new Error(`${op} 寫入失敗（cl=${cl}，id=${id}）：${why}`)
    return item
}

/**
 * 執行一次寫入；整批失敗（reject 或同步拋錯，如已 close、連線中斷）者包成帶定位資訊之錯誤再拋。
 *
 * 訊息、cause、code 皆取自遮罩後之原錯（不含憑證者即為原物件）。code 只在原錯自帶非空字串時帶出，
 * 不轉型、不從 cause 取：呼叫端以 code 分流，猜出來的 code 比沒有更糟。
 */
async function write(op, at, fn) {
    try {
        return await fn()
    }
    catch (e) {
        const cause = maskDiagErr(e)
        const err = new Error(`${op} 寫入失敗（${at}）：${errText(cause)}`, { cause })
        if (isestr(cause?.code)) err.code = cause.code
        throw err
    }
}

/**
 * 實測注入之 WOrm 是否支援 save 之 option.merge:false（整筆覆寫）。
 *
 * 【為何要實測】merge 為 w-orm-lmdb >= 1.0.41 才有之選項。舊版或他後端會忽略它而保留未給之鍵，
 * 舊鍵殘留且無任何錯誤，replace 因而靜默降級為 patch。WOrm 由呼叫端注入，本層無法由版本號判斷，
 * 只能看行為：在隔離之探針集合先存 {keep,drop,arr:[1,2,3],nest:{a:1,b:1}}，再以 merge:false 存
 * {keep,arr:[9],nest:{a:2}}，讀回須恰為後者（drop 消失、陣列整筆替換、巢狀物件之 b 消失）。
 * 探針只動自己的暫存記錄，不碰業務集合任何一筆。
 *
 * 【判定分兩種，處置不同】讀回之記錄存在且 id 相符，而內容不符 → 確定為「不支援」（回 false，終態）；
 * 讀不到探針或 id 不符 → 無法判定（拋錯，視為自檢未完成，不快取、下次重試）。
 *
 * 【前提：支援度是 WOrm 建構函數之性質】同一建構函數對任何 path／db／cl 行為一致。探針用固定之
 * path／db 與保留 cl 名；若傳入的是會依 cl／path／db 分派到不同後端（或不同版本）的工廠，
 * 探針結果不能代表業務集合，不在支援範圍。
 *
 * 【清理為盡力而為，刻意不套 R1】探針記錄清不掉或關閉失敗只會殘留在保留集合（不影響業務集合，
 * 下次自檢用新 id），故不因清理失敗而推翻已得之判定；reject 的主錯誤也不被清理錯誤掩蓋。
 */
async function probeMergeFalse(WOrm, path, db) {
    const pw = WOrm({ url: path, db, cl: PROBE_CL, autoGenPk: false })
    const id = `probe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    try {
        assertSaved((await pw.save([{ id, keep: 1, drop: 1, arr: [1, 2, 3], nest: { a: 1, b: 1 } }]))?.[0], '自檢種入', PROBE_CL, id)
        assertSaved((await pw.save([{ id, keep: 2, arr: [9], nest: { a: 2 } }], { merge: false }))?.[0], '自檢覆寫', PROBE_CL, id)
        const got = await pw.selectByPk(id)
        if (!got || got.id !== id) throw new Error('自檢讀回異常（查無探針記錄或 id 不符），無法判定')
        return Object.keys(got).sort().join() === 'arr,id,keep,nest' && got.keep === 2 &&
            JSON.stringify(got.arr) === '[9]' && JSON.stringify(got.nest) === '{"a":2}'
    }
    finally {
        try {
            await pw.del({ id })
        }
        catch { /* 暫存記錄清不掉不影響判定；下次自檢用新 id，不互相干擾 */ }
        try {
            await pw.close()
        }
        catch { /* 關閉失敗不影響判定 */ }
    }
}

/** WOrm 建構函數 → { loc, db, verdict:Promise<boolean> }（支援度為建構函數之性質，每個建構函數只須判定一次；loc（定案之位置）、db 為自檢所在之位置） */
const mergeFalseVerdicts = new WeakMap()

/**
 * 確認 WOrm 支援 merge:false，否則拋錯（fail-closed，且發生於對業務集合寫入之前，資料不被誤改）。
 * 判定為「不支援」屬終態並快取；自檢本身失敗或無法判定（見 probeMergeFalse）不快取，下次呼叫重試，同樣拋錯。
 *
 * 【判定可共用，自檢之失敗不可】支援與否是建構函數之性質，在何處得出皆同；自檢打不開、讀不回則是該處 path／db 之問題。
 *   同時進行之其他集合等到的若是他處之失敗，改以自己之位置重做，否則一個壞掉之資料夾會使健康之集合一起寫不進。
 *   任一時刻至多一個自檢；同一批呼叫中每個位置至多失敗一次（失敗者即拋錯離開），故次數不逾相異之位置數。
 *
 * loc 為資料夾定案之位置，比較是否同一處用它：相對路徑於工作目錄切換後字面相同而位置不同。
 * urlOf 取交給 WOrm 之字串，於每次自檢開始時才呼叫：等候他處之自檢期間工作目錄可能又已切換。
 */
async function assertMergeFalse(WOrm, urlOf, loc, db) {
    for (;;) {
        let probe = mergeFalseVerdicts.get(WOrm)
        if (!probe) {
            probe = { loc, db, verdict: probeMergeFalse(WOrm, urlOf(), db) }
            mergeFalseVerdicts.set(WOrm, probe)
        }
        let supported
        try {
            supported = await probe.verdict
        }
        catch (err) {
            if (mergeFalseVerdicts.get(WOrm) === probe) mergeFalseVerdicts.delete(WOrm) // 先醒者可能已換上自己之自檢，不可誤刪
            if (probe.loc !== loc || probe.db !== db) continue
            throw new Error(`replace 無法確認 WOrm 是否支援 merge:false（自檢失敗：${errText(maskDiagErr(err))}）；replace 需要 ${MERGE_FALSE_NEED}，未確認前不寫入`)
        }
        if (!supported) throw new ContractError(`replace 需要支援 save 之 merge:false（整筆覆寫）的 WOrm（${MERGE_FALSE_NEED}）；注入之 WOrm 未依該選項整筆覆寫，舊鍵會殘留，故拒絕寫入`)
        return
    }
}

/**
 * 開啟一個集合（去重檢測器的儲存底座）。用完務必 close()。
 *
 * 【WOrm 由外部注入（依賴注入）】本檔不 import 任何 ORM——建構函數由呼叫端以
 * opt.WOrm 傳入，套件本體因此零儲存層相依，將來可換成相容實作。注入之 WOrm 須為
 * w-orm-lmdb 1.0.20+ 之介面：WOrm({url, db, cl, autoGenPk}) 回傳
 * { select, selectByPk, insert, save, del, close }，且須具備：
 * ①selectByPk 主鍵直讀（O(1)，不經全表掃描）；
 * ②insert 之原子條件寫入（以 lmdb-js 之 ifNoExists 於同一寫交易內完成
 * 「檢查未存在」與「寫入」，無競態空窗——併發插入同一 id 僅一次成功）；
 * ③insert 之 returnList:true：回傳與輸入等長、保序之逐筆結果陣列 [{ ok, nInserted, err }]（形狀不合即拋錯，不猜測哪幾筆已寫入）；④autoGenPk:false 拒收無 id 記錄；
 * ⑤close() 後各函數立即 reject（若 close 後靜默回「查無資料」，去重會 fail-open
 * 把每筆都判為新資料而整批重送下游）；⑥insert／save／del 以逐筆結果 { ok, err } 回報單筆失敗而不 reject
 * （本層逐筆檢查，ok:0 即拋錯）；⑦若要用 replace：save 須支援 option.merge:false
 * （同一寫交易內整筆覆寫），即 **w-orm-lmdb >= 1.0.41**（相容需求，見 replace 說明；
 * 舊版或他後端會忽略該選項而靜默保留未給之鍵，故 replace 首次呼叫時自檢，不支援即拒絕寫入）。
 * 注入時建議走 'w-orm-lmdb/src/WOrmLmdb.mjs'（原生 ESM）而非套件主入口
 * （主入口是 UMD bundle，以 CJS 互通載入，多繞一層互通層）。
 *
 * 【主鍵設計是整個去重的命脈】w-orm-lmdb 固定以記錄的 id 欄位作為 LMDB key，
 * 且預設（autoGenPk:true）在 id 不是非空字串時自動產生隨機值——隨機 id 代表
 * 每次寫入都是新 key，去重會靜默失效。故本層做兩道防線：①開庫時一律
 * autoGenPk:false，讓 ORM 本身拒收無 id 之記錄；②assertId 先擋，給出可讀的
 * 錯誤訊息並額外檢查 key 長度上限。
 *
 * 【path／db／cl 三者皆必填】w-orm-lmdb 對缺漏值有預設（db 缺 → 'worm'、cl 缺 → 'test'），
 * 而落錯庫的後果是開到一個空 collection：去重全部落空且沒有任何錯誤訊息，
 * 只看得到「這輪新增特別多」。故此處一律拒收空值，寧可啟動即失敗。cl 另不可為保留名
 * `__wdp_probe__`（replace 自檢探針集合專用）。
 *
 * 【close 不可省】close() 釋放 LMDB env 的檔案鎖。未關閉時 Windows 下該資料夾會被
 * 行程持有，後續刪除靜默失敗，且存活行程仍讀得到舊映射（「刪了、重建了」的假象）。
 *
 * @param {{WOrm:Function, path:string, db:string, cl:string, log:object}} opt WOrm 為注入之 ORM 建構函數
 *     （如 w-orm-lmdb 之 WOrm，見上方「WOrm 由外部注入」）；log 選填，關閉失敗時記一則 warn
 * @returns {object} 集合物件：{ cl, raw, select, get, insertNew, patch, replace, del, count, close }
 */
export function openCollection(opt = {}) {
    if (opt === null) opt = {} // null 視同未給(規格 V4;原洩內部 TypeError)
    const { WOrm, path, db, cl } = opt
    const log = normalizeLogger(opt.log)
    if (typeof WOrm !== 'function') throw new ContractError(`openCollection 的 WOrm（ORM 建構函數）必填，請注入 w-orm-lmdb 之 WOrm 或相容實作`)
    // path／db／cl 之判定集中取 wsemi chkPath(非空白字串；db／cl 另須為單一路徑段)，訊息為 V19 之 `invalid <name>: must be …`，不回顯傳入值
    // （省略 db 會落到套件預設的 'worm'、省略 cl 落到 'test'，等同開到空庫，故一律拒收）
    for (const [v, name, segment] of [[path, 'opt.path', false], [db, 'opt.db', true], [cl, 'opt.cl', true]]) {
        const msg = chkPath(v, name, { nonBlank: true, segment })
        if (msg !== '') throw new ContractError(msg)
    }
    if (cl === PROBE_CL) throw new ContractError(`openCollection 的 cl 不可為保留名 ${PROBE_CL}（replace 自檢探針集合專用，共用會讓探針記錄混入業務集合）`)
    // 資料夾於開啟當下定案：replace 之自檢在首次呼叫時才另開一次，其間工作目錄可能已切換，兩者須為同一處。
    // 帶協定之連線字串（他後端）不是資料夾，不轉換
    const locate = () => (HAS_SCHEME.test(path) ? path : fsGetAbsPath(path))
    const loc = locate()
    // autoGenPk:false —— 主鍵一律由呼叫端自備（見上方「主鍵設計」）
    const wo = WOrm({ url: path, db, cl, autoGenPk: false })

    return {
        cl,
        raw: wo,

        /**
         * 條件查詢；find 僅支援 w-orm 系列條件白名單，由注入之 WOrm 檢核：欄位等值 {欄:純量}（多欄為 AND）、
         * $eq $ne $gt $gte $lt $lte（值為純量）、$in $nin（值為純量陣列）、文件層 $and $or（值為條件物件之非空陣列）。
         * 不給 find（未給、undefined 或 {}）則回全部；傳了值卻不是條件物件，或使用白名單外之運算子（如 $regex $not $exists），
         * 由 WOrm 整批 reject（須為已實作系列白名單之 WOrm；舊版 WOrm 可能仍接受而不在此保證內）
         */
        select: (find) => wo.select(find),

        /**
     * 主鍵直讀（O(1)，不經 select 的全表掃描）；不存在回 null，未給或空字串亦查無而回 null。
     * 物件等無法當鍵者拋 ContractError（不以 '[object Object]' 查詢）。
     */
        async get(id) {
            const key = typeof id === 'string' || id === undefined || id === null ? cstr(id).trim() : assertId(id, `get(${cl})`)
            return (await wo.selectByPk(key)) || null
        },

        /**
     * 批次插入去重：回傳實際新增者。
     *
     * 走 LMDB key 路徑（nInserted===1 即為新項目），O(k) 操作，不隨資料量成長而變慢；
     * 「檢查未存在」與「寫入」由 LMDB 於同一寫交易內原子完成（ifNoExists），無競態空窗。
     *
     * 【returnList:true 是這裡的關鍵】聚合計數只回答「有幾筆是新的」，而下游要的是
     *   「是哪幾筆」——fresh 清單決定後續要對誰花錢（補抓內文、送 AI、推播）。
     *   在 1.0.20 提供 returnList 之前，只能逐筆呼叫 insert([單筆]) 以 nInserted===1 反推，
     *   代價是 N 次呼叫，完全用不到 insert 內部「以 Promise.all 一次送出、由 LMDB 合併批次
     *   寫交易」的優化。改為整批送之後，一輪數百筆從 N 次呼叫降為 1 次。
     *
     * 【回傳陣列與輸入等長保序】故可用索引映射回原記錄；形狀不合（非陣列、長度不符）者無從判定
     *   哪幾筆已寫入，一律拋錯。
     *
     * 【寫入失敗不算重複】每筆須 ok 為 1 且 nInserted 為 1（新增）或 0（已存在）；有任一筆不合即拋錯，
     *   否則失敗者會被計為重複而靜默遺失。此時其餘筆已寫入，下一輪會判為重複，故錯誤帶
     *   added（已確認新增之記錄）與 failed（[{ id, err }]），呼叫端須先處理 added。
     *
     * 【整批失敗時不知道哪幾筆已寫入】儲存層於處理中途整批失敗者，先前已處理之筆不回滾；
     *   此時（與形狀不合時）之錯誤不帶 added，已寫入者下一輪會判為重複而不再出現於 fresh。
     *   故後續處理須以記錄之狀態欄取件，不可只靠 fresh。
     *
     * 輸入於寫入之前全部檢查完：未給視為空；非陣列、元素非物件、主鍵無法入庫（缺 id、過長、含 NUL 或孤立代理字元）者拋 ContractError，一筆都不寫。
     */
        async insertNew(items) {
            const list = listOf(items, 'items')
            assertObjects(list, 'items')
            const recs = list.map((it) => ({ ...it, id: assertId(it.id, `insertNew(${cl})`) }))
            const n = recs.length
            if (n === 0) return { added: [], addCount: 0, dupCount: 0 }
            const rs = await write('insertNew', `cl=${cl}，${n} 筆`, () => wo.insert(recs, { returnList: true }))
            if (!Array.isArray(rs) || rs.length !== n) {
                throw new Error(`insertNew 寫入結果無從判定（cl=${cl}，${n} 筆）：WOrm 須回傳與輸入等長之逐筆陣列`)
            }
            const added = []
            const failed = []
            recs.forEach((rec, k) => {
                const r = rs[k]
                const why = failReason(r) || (r.nInserted === 1 || r.nInserted === 0 ? '' : 'nInserted 非 0 或 1')
                if (why !== '') failed.push({ id: rec.id, err: why })
                else if (r.nInserted === 1) added.push(rec)
            })
            if (failed.length > 0) {
                const err = new Error(`insertNew 寫入失敗（cl=${cl}，${n} 筆中 ${failed.length} 筆，首筆 id=${failed[0].id}）：${failed[0].err}`)
                throw Object.assign(err, { added, failed })
            }
            return { added, addCount: added.length, dupCount: n - added.length }
        },

        /**
     * 局部更新：給了之欄整個取代（不分純量、陣列、物件，不往內合併），未給之欄（含值為 undefined 者）保留。id 不存在則插入。
     * 只要改物件欄之部分鍵者，先以 get 讀出再給整欄；要刪除既有之欄者用 replace。
     * 此為 WOrm 之 save 之行為：w-orm-lmdb 1.0.124（含）以前，物件與陣列欄會與庫內之值往內合併。
     * fields 須為物件（{} 可），否則拋 ContractError：字串、陣列展開後會寫入 '0'、'1' 等怪欄位，
     * 未給則於 id 不存在時建出空記錄。
     * 寫入失敗（逐筆結果 ok 非 1，或整批 reject）拋錯，訊息帶 cl、id 與遮罩後之儲存層訊息（本層不放記錄內容）。
     */
        async patch(id, fields) {
            const ok = isobj(fields)
            if (!ok) muteReject(fields) // 先於主鍵之檢查：兩者皆不合時由主鍵拋錯，fields 亦不再有人等待
            const key = assertId(id, `patch(${cl})`)
            if (!ok) throw new ContractError('invalid fields: must be an object')
            const r = await write('patch', `cl=${cl}，id=${key}`, () => wo.save([{ ...fields, id: key }]))
            assertSaved(r?.[0], 'patch', cl, key)
        },

        /**
     * 整筆取代（含刪鍵與陣列欄位）：於 WOrm 之同一寫交易內以 save 的 merge:false 覆寫，
     * 舊記錄不在新記錄內之鍵不保留、陣列整筆替換。id 不存在則插入。
     *
     * 【不經刪除】舊作法「先 del 再 insert」是兩次獨立寫入：兩步之間失敗則原記錄消失，
     * 兩步之間他者插入同 id 則本次寫入無聲遺失。單一交易覆寫兩種空窗皆不存在，
     * 寫入失敗時原記錄仍在。
     *
     * 【相容需求：WOrm 須為 w-orm-lmdb >= 1.0.41】merge:false 為該版才有之選項，舊版或他後端
     * 會忽略它而保留未給之鍵（舊鍵殘留且不報錯）。故首次 replace 時對注入之 WOrm 做一次性自檢
     * （見 probeMergeFalse，每個 WOrm 建構函數只做一次，於探針集合進行，不碰本集合）；不支援者
     * 在寫入之前拋 ContractError，資料不被誤改。自檢以「支援度為建構函數之性質」為前提
     * （見 probeMergeFalse），會依 cl／path／db 分派到不同後端之工廠不在支援範圍。
     *
     * rec 須為物件，否則於自檢之前拋 ContractError。
     * 寫入失敗（逐筆結果 ok 非 1，或整批 reject）拋錯，訊息帶 cl、id 與遮罩後之儲存層訊息（本層不放記錄內容）。
     */
        async replace(rec) {
            if (!isobj(rec)) {
                muteReject(rec)
                throw new ContractError('invalid rec: must be an object')
            }
            const id = assertId(rec.id, `replace(${cl})`)
            await assertMergeFalse(WOrm, () => (locate() === loc ? path : loc), loc, db) // 原字串仍指同一處者照交原字串
            const r = await write('replace', `cl=${cl}，id=${id}`, () => wo.save([{ ...rec, id }], { merge: false }))
            assertSaved(r?.[0], 'replace', cl, id)
        },

        /**
     * 刪除一筆。回傳是否真的刪掉了：存在而刪除回 true，id 不存在回 false。
     * 單筆失敗（逐筆結果 ok 非 1）、整批 reject（如已 close）、nDeleted 非 1 亦非 0（無從得知有沒有刪掉）一律拋錯，不當成 false。
     *
     * 【限制】true／false 取自儲存層之 nDeleted。w-orm-lmdb 1.0.41 之 del 先讀存在再刪，非同一交易，
     * 故多個刪除者併發刪同一 id 時可能不只一個回 true（資料庫其實只有一筆可刪）；不可用此回傳值
     * 當成「我是唯一刪除者」之判據。
     *
     * id 之檢查同 patch／replace／insertNew（trim，拒空、過長、含 NUL 或孤立代理字元），無效者於刪除前拋 ContractError。
     * 以 raw 寫入而鍵前後帶空白之記錄不在此範圍，要刪者用 raw.del。
     */
        async del(id) {
            const key = assertId(id, `del(${cl})`)
            const r = await write('del', `cl=${cl}，id=${key}`, () => wo.del({ id: key }))
            const { nDeleted } = assertSaved(r?.[0], 'del', cl, key)
            if (nDeleted !== 1 && nDeleted !== 0) throw new Error(`del 寫入結果無從判定（cl=${cl}，id=${key}）：nDeleted 非 0 或 1`)
            return nDeleted === 1
        },

        /** 條件計數；find 規則同 select（系列條件白名單），不給 find 則計全部。讀取結果非陣列者拋錯，不當成 0 筆 */
        async count(find) {
            const rs = await wo.select(find)
            if (!Array.isArray(rs)) throw new Error(`count 讀取結果無從判定（cl=${cl}）：WOrm.select 須回傳陣列`)
            return rs.length
        },

        /**
     * 關閉集合。失敗亦不拋錯：已寫入之資料不受影響，且關閉常寫在 finally，拋錯會蓋掉原錯誤；
     * 但檔案鎖可能未釋放（見上方「close 不可省」），故以回傳值與一則 warn（有給 opt.log 者）告知。
     * 訊息只有集合名與錯誤類別、代碼，不含儲存層之原訊息：其中常有資料夾路徑。
     * @returns {Promise<{ok:boolean, message:string}>} 成功為 { ok:true, message:'' }
     */
        async close() {
            try {
                await wo.close()
                return { ok: true, message: '' }
            }
            catch (e) {
                const { errType, errCode } = getDiagBriefErr(e, { codes: ['lmdb'] })
                const message = `集合未能正常關閉（cl=${cl}，${errType}${errCode ? ` ${errCode}` : ''}）`
                log.warn(message)
                return { ok: false, message }
            }
        },
    }
}

/**
 * 開啟多個集合並在結束後一律關閉（即使中途拋錯；開到一半失敗者，已開啟之集合亦全部關閉後才拋出原錯）。
 * @param {{WOrm:Function, path:string, db:string, cls:Record<string,string>, log:object}} opt cls：對外名稱 → 實際集合名；
 *     log 選填，某集合關閉失敗時記一則 warn（不影響回傳值，其餘集合照常關閉）
 * @param {Function} fn  ((cols)=>Promise)
 * @returns {Promise<any>} fn 的回傳值
 */
export async function withCollections(opt, fn) {
    const cols = {}
    const opened = []
    try {
        for (const n of Object.keys(opt.cls || {})) {
            const col = openCollection({ WOrm: opt.WOrm, path: opt.path, db: opt.db, cl: opt.cls[n], log: opt.log })
            opened.push(col)
            // 對外名稱來自呼叫端:以 defineProperty 建自有鍵，'__proto__' 等名稱不會被當成改原型之賦值而遺失
            Object.defineProperty(cols, n, { value: col, enumerable: true, writable: true, configurable: true })
        }
        return await fn(cols)
    }
    finally {
        for (const col of opened) await col.close()
    }
}

export default { openCollection, withCollections }
