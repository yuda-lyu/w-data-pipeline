import { mapLimit } from '../util/mapLimit.mjs'
import { assertObjects, listOf } from '../util/listOf.mjs'
import { muteOnThrow, muteReject } from '../util/muteReject.mjs'
import { isTimeoutError, ContractError } from '../core/errors.mjs'
import { normalizeLogger, isSilent } from '../util/logger.mjs'
import { oneline } from '../util/oneline.mjs'
import { errText } from '../util/errText.mjs'
import { labelOf } from '../util/labelOf.mjs'
import { readNum } from '../util/numSetting.mjs'
import { normalizeItems } from './itemContract.mjs'
import { attemptFetch, attemptTimeoutOf } from './attemptFetch.mjs'

/** 來源之日誌標籤 */
const sourceLabel = (src) => labelOf(src, ['name', 'url', 'id'], '未命名來源')

/** 抓取器之契約參數中有給之鍵：undefined、null 視為未給，才不會蓋掉 opt.contract 之值（與 runDetailFetch 之 minTextChars 同一規則） */
const givenOf = (contract) => Object.fromEntries(Object.entries(contract || {}).filter(([, v]) => v !== undefined && v !== null))

/**
 * 來源於抓取之後拋錯（格式檢查、filter、去重占位）之結果物件；onSource 與回傳之 results 取同一份內容。
 *
 * 【added 只取自去重占位】占位寫入有部分筆失敗時，其餘筆已寫入，下一輪會判為重複；
 *   這一輪不交出，這些項目就永遠不會再出現。故來源記為失敗，但已確認新增者照樣放行。
 *   其他錯誤（如 filter 內自行寫入他集合而失敗）自帶之 added 與本來源無關，不採用。
 */
function thrownResult(src, r, added = []) {
    return {
        source: src,
        fetcherId: '',
        ok: false,
        reason: 'throw',
        message: oneline(errText(r.error), 300),
        error: r.error,
        items: [],
        fresh: added,
        dupCount: 0,
        invalid: [],
        filtered: 0,
        ms: r.ms,
    }
}

/**
 * 輪抓多個來源：解析抓取器 → 執行 → 檢查格式 → 已抓過的擋掉。
 *
 * 【這一段就是「抓取器 + 檢測器」的接點】抓回來的項目在此立刻過一次去重檢測，
 * 只有沒抓過的才放行給下游（補抓內文、AI 處理）。放行門檻放在這裡而不是更下游，
 * 是因為越下游的每一步都越貴（補抓內文要數十秒、AI 呼叫要數分鐘且燒額度）。
 *
 * 【單一來源失敗不影響其他來源】每個來源各自 try／各自計時，失敗只記錄；
 * 同時每個來源的成敗與統計都回傳給呼叫端，讓「連續失敗即停用」這類品質配重
 * 由呼叫端自行決定——那是業務政策，不同專案不同，不該由套件內建。
 *
 * @param {object} opt
 * @param {Array} opt.sources          來源記錄（至少含 kind 或 fetcher；id／name／lang 選填）；未給（undefined、null）視為空清單，
 *                                     給了而非陣列（如漏寫 await 之 Promise）即拋 ContractError
 * @param {object} opt.registry        createFetcherRegistry 之產出
 * @param {object} [opt.seen]          createSeenStore 之產出；給了才會做「已抓過就不放行」
 * @param {object} [opt.ctx]           傳給抓取函數的第二參數（管道脈絡）
 * @param {object} [opt.log]
 * @param {number} [opt.concurrency=1] 併發來源數（正整數，對同一站台請保守；數字字串亦收；給了而無效者視同未給＝1，於開工前判一次）
 * @param {number} [opt.timeoutMs]     全域單次抓取上限（毫秒，0～2147483647 之整數，0＝不設限；抓取器自身宣告者優先；
 *                                     數字字串亦收；給了而無效者視同未給，於開工前判一次）
 * @param {object} [opt.contract]      契約參數：maxItems／maxTextChars／unwrap／unwrapRules／normalizeUrlOpt。
 *                                     抓取器自身之 contract 逐鍵優先（其值為 undefined、null 者視為未給），值為物件者整包取代、不逐層合併；
 *                                     兩處皆未給之 unwrapRules、normalizeUrlOpt 取自身分定義之 keyOpt（見 normalizeItem）
 * @param {object} [opt.identity]      身分定義；未給則沿用 seen.identity。契約層與檢測層共用同一份，兩邊才會算出同一組主鍵：
 *                                     與 opt.seen 皆給者須為 seen.identity 本身，否則拋 ContractError
 * @param {Function} [opt.filter]  ((items, meta)=>Array|Promise)
 *        業務過濾接縫：格式檢查之後、去重占位（admit）之前。收整批已正規化項目與
 *        meta { source, fetcher, ctx }，回傳「要保留的陣列」，元素皆須為物件（不論有沒有給 seen）。
 *        【為何必須在 admit 之前】admit 即占位寫入；被政策（黑名單、日期窗）拒絕的
 *        項目一旦占了位，之後政策放寬時它們永遠進不來（已被判 dup）。
 *        toRecord 是「轉換」不是「否決」，故另設此接縫，不把業務政策塞進抓取器。
 * @param {Function} [opt.toRecord]  ((item, meta)=>object) 入庫前的記錄轉換（補 status／collectedAt 等業務欄位）；
 *                                     meta 帶 { id, source, fetcher }
 * @param {boolean} [opt.strictUnhandled=true] 有來源無抓取器可處理時，於開工前整批拋
 *        ContractError（訊息只列來源之索引與已註冊之抓取器，不含來源名稱與網址；false 則將該來源記為失敗並續跑其他來源）
 * @param {Function} [opt.onSource]  ((r)=>void)   每個來源結束時的回調（供呼叫端更新來源統計）
 * @returns {Promise<{results:Array, stats:object, fresh:Array}>} results 為逐來源結果；
 *     stats 為總計（sources／ok／failed／items／filtered／fresh／dup／invalid）；
 *     fresh 為本輪實際入庫的新記錄（已含主鍵 id），可直接接下游。
 *     成功之來源，items（通過格式檢查與批內去重者）之數恰為 filtered＋dupCount＋fresh＋檢測層判為無效者之和。
 *     invalid 為 [{ reason, raw }]：先列不符格式者（raw 為抓取器回傳之原始項目），再列檢測層無法識別或主鍵無法入庫者
 *     （如 filter 清掉了識別欄位；raw 為交給檢測層之項目），stats.invalid 含兩者。
 *     maxItems 截去之項目不在 items 內，亦不計入任何一欄。
 *     占位寫入失敗之來源為 ok:false、reason:'throw'；其中已確認新增者仍在 fresh（取自該錯誤之 added）。
 *     整批寫入失敗而無從得知哪幾筆已寫入者不在 fresh，下一輪會判為重複，後續處理須以記錄之狀態欄取件
 * @throws {ContractError} sources 非陣列、identity 與 seen.identity 不是同一物件，或（strictUnhandled 未設為 false 時）有來源無抓取器可處理時拋出，
 *     皆於開工前（陣列之空位視為 undefined 之來源）
 */
export async function runListFetch(opt = {}) {
    if (opt === null) opt = {} // null 視同未給(規格 V4;原洩內部 TypeError)
    const { registry, seen, ctx } = opt
    const log = normalizeLogger(opt.log)
    // 本函數印得出警告者，檢測器不再以自己之日誌印同一批；印不出者留給檢測器印。
    // 看正規化後之方法是否為補上之空操作，不看 opt.log 有無該方法：ctx.log 為已正規化者，方法恆在而可能印不出東西
    const canWarn = !isSilent(log.warn)
    const sources = listOf(opt.sources, 'opt.sources')
    // 數值選項之判讀集中於 util/numSetting（規則帳本 R9）：開工前判一次，給了而無效者視同未給（K3）
    const globalLimit = readNum(opt.concurrency, 'concurrency')
    const globalTimeoutMs = readNum(opt.timeoutMs, 'timeoutMs')
    // 契約層的批內去重與檢測層的入庫判定必須同一份身分定義，
    // 各自算會讓兩邊擋掉的不是同一批（見 dedup/identity.mjs）；兩者皆給而不同者於下方拒收
    const seenIdentity = seen?.identity || null
    const identity = opt.identity || seenIdentity

    // ── 抓取器解析前置（不進 mapLimit）──
    // 解析失敗屬設定錯誤（來源加了新 kind 卻忘了註冊、指名了不存在的抓取器），
    // 不會自行恢復。若留在 worker 內拋，會被 mapLimit 攤平成單來源失敗、runner 照樣
    // 正常返回——strictUnhandled 名不符實（先前版本即是如此），且日誌只顯示
    // 「這輪沒新資料」，最難歸因。故開工前一次解析完：設定錯誤整批 fail loud，
    // 網路／429／逾時等 operational 失敗才進逐來源隔離。
    // 註：registry.resolve 對「指名但未註冊」自行拋 ContractError，在此處同樣直接外拋。
    const resolved = muteOnThrow(sources, () => {
        // 無從得知使用端要以哪一份為準，且定義是否相同無法比對（可為任意函數），故只認同一物件
        if (seenIdentity && identity !== seenIdentity) {
            muteReject(identity)
            throw new ContractError('invalid opt.identity: must be the same object as opt.seen.identity when both are given')
        }
        const rs = Array.from(sources, (src) => ({ src, fetcher: registry.resolve('list', src, ctx) })) // 不用 map：稀疏陣列之洞會留到之後才拋內部錯誤
        const at = rs.flatMap((x, i) => (x.fetcher ? [] : [i]))
        if (at.length && opt.strictUnhandled !== false) {
            // 只列索引，不列來源名稱／網址：那是資料，不進錯誤訊息（V20）
            throw new ContractError(`invalid opt.sources: every source must be handled by a registered fetcher (unhandled index: ${at.join(', ')}; registered: ${registry.label()})`)
        }
        for (const x of rs) if (!x.fetcher) muteReject(x.src) // strictUnhandled:false 者記為失敗而不處理；在此就掛，輪到它時可能已晚
        return rs
    })

    // 占位寫入部分失敗之來源（resolved 之元素）→ 已確認新增之記錄；於拋出處記下，不從最終之錯誤推斷
    const placed = new Map()

    const results = await mapLimit(resolved, async (entry) => {
        const { src, fetcher } = entry
        const label = sourceLabel(src)

        // strictUnhandled:false 才會走到這裡：記為失敗但不阻斷其他來源
        if (!fetcher) {
            const msg = `來源[${label}] 無可用抓取器（kind=${src?.kind || '未指定'}）`
            return { source: src, fetcherId: '', ok: false, reason: 'no-fetcher', message: msg, items: [], fresh: [], dupCount: 0, invalid: [], filtered: 0 }
        }

        let raw
        try {
            raw = await attemptFetch(fetcher, src, ctx, attemptTimeoutOf(fetcher, globalTimeoutMs))
        }
        catch (e) {
            return {
                source: src,
                fetcherId: fetcher.id,
                ok: false,
                reason: isTimeoutError(e) ? 'timeout' : 'fetch-error',
                message: oneline(errText(e), 300),
                error: e,
                items: [],
                fresh: [],
                dupCount: 0,
                invalid: [],
                filtered: 0,
            }
        }

        // 格式檢查：回傳非陣列屬抓取器實作錯誤，此處讓它拋出（不當成「沒抓到」）
        const { items, invalid, dupInBatch } = normalizeItems(raw, {
            ...(opt.contract || {}),
            ...givenOf(fetcher.contract),
            identity,
            source: src,
            fetcherId: fetcher.id,
        })
        if (invalid.length) {
            log.warn(`來源[${label}] 有 ${invalid.length} 項不符格式而略過：${oneline(invalid.map((x) => x.reason).join('；'), 200)}`)
        }

        // 業務過濾接縫（見參數說明；必須在 admit 之前）
        let kept = items
        let filtered = 0
        if (typeof opt.filter === 'function') {
            kept = await opt.filter(items, { source: src, fetcher, ctx })
            if (!Array.isArray(kept)) {
                // 回傳非陣列屬呼叫端實作錯誤，不可當成「全數過濾」靜默吞掉
                throw new TypeError(`filter 必須回傳陣列（要保留的項目），實得 ${kept === null ? 'null' : typeof kept}`)
            }
            assertObjects(kept, 'items')
            filtered = items.length - kept.length
            if (filtered > 0) log.info(`來源[${label}] 業務過濾剔除 ${filtered} 項`)
        }

        // 去重檢測：沒抓過才放行
        let fresh = kept
        let dupCount = 0
        if (seen) {
            try {
                const r = await seen.admit(kept, { toRecord: opt.toRecord, meta: { source: src, fetcher }, __quiet: canWarn })
                fresh = r.fresh
                dupCount = r.dup
                // 契約層收下而檢測層識別不出者（如 filter 清掉了 key 與 url）：不列入就憑空少了幾項，來源仍為成功
                const lost = Array.isArray(r.invalid) ? r.invalid : [] // 自製之檢測器可能不回傳此欄
                for (const x of lost) invalid.push({ reason: x.reason, raw: x.item })
                if (lost.length) {
                    log.warn(`來源[${label}] 有 ${lost.length} 項無法識別而未放行：${oneline(lost.map((x) => x.reason).join('；'), 200)}`)
                }
            }
            catch (e) {
                if (Array.isArray(e?.added)) placed.set(entry, e.added)
                throw e
            }
        }

        return {
            source: src,
            fetcherId: fetcher.id,
            ok: true,
            reason: '',
            message: '',
            items,
            filtered,
            fresh,
            dupCount,
            dupInBatch,
            invalid,
        }
    }, {
        limit: globalLimit,
        // 【async 且被 mapLimit await】onSource 的實務用途是把來源統計寫回資料庫
        //（lastFetchAt／okCount／failCount／cursor），全是非同步 I/O。
        // 不等它完成就回傳，呼叫端接著關閉集合時會與這些寫入競態。
        onSettled: async (r, entry) => {
            const src = entry?.src
            const label = sourceLabel(src)
            if (!r.ok) {
                log.warn(`來源[${label}] 抓取失敗：${oneline(errText(r.error), 200)}`)
            }
            else {
                const v = r.value
                if (v.ok) log.info(`來源[${label}] 取得 ${v.items.length} 項，新增 ${v.fresh.length} 篇${v.dupCount ? `（已抓過 ${v.dupCount}）` : ''}`)
                else log.warn(`來源[${label}] 抓取失敗（${v.reason}）：${oneline(v.message, 200)}`)
            }
            if (typeof opt.onSource === 'function') {
                // 拋錯不在此吞掉——由 mapLimit 記入 settledError，於下方統一以 error 呈報。
                // 這是持久化失敗，靜默等於「統計悄悄沒更新」，事後完全查不出來
                await opt.onSource(r.ok ? { ...r.value, ms: r.ms } : thrownResult(src, r, placed.get(entry)))
            }
        },
    })

    // 回調失敗須明確呈報：它代表來源統計沒寫進去，下一輪的排序與淘汰判定都會依據舊值
    for (const r of results) {
        if (!Object.hasOwn(r, 'settledError')) continue // 看有無此鍵而不看值：回調可能拋出 undefined、''、0
        log.error(`來源[${sourceLabel(r.item?.src)}] 的 onSource 回調失敗（統計未寫回）：${oneline(errText(r.settledError), 200)}`)
    }

    // mapLimit 已吸收例外；此處把兩種形狀（回傳值／拋出）攤平成同一種結果
    const flat = results.map((r, i) => (r.ok ? { ...r.value, ms: r.ms } : thrownResult(resolved[i].src, r, placed.get(resolved[i]))))

    const stats = {
        sources: flat.length,
        ok: flat.filter((x) => x.ok).length,
        failed: flat.filter((x) => !x.ok).length,
        items: flat.reduce((a, x) => a + x.items.length, 0),
        filtered: flat.reduce((a, x) => a + (x.filtered || 0), 0),
        fresh: flat.reduce((a, x) => a + x.fresh.length, 0),
        dup: flat.reduce((a, x) => a + (x.dupCount || 0), 0),
        invalid: flat.reduce((a, x) => a + x.invalid.length, 0),
    }
    return { results: flat, stats, fresh: flat.flatMap((x) => x.fresh) }
}

export default runListFetch
