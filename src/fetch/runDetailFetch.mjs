import { mapLimit } from '../util/mapLimit.mjs'
import { listOf } from '../util/listOf.mjs'
import { muteOnThrow, muteReject } from '../util/muteReject.mjs'
import { isTimeoutError, ContractError } from '../core/errors.mjs'
import { normalizeLogger } from '../util/logger.mjs'
import { oneline } from '../util/oneline.mjs'
import { errText } from '../util/errText.mjs'
import { labelOf } from '../util/labelOf.mjs'
import { readNum } from '../util/numSetting.mjs'
import { normalizeContent } from './itemContract.mjs'
import { attemptFetch, attemptTimeoutOf } from './attemptFetch.mjs'

/** 項目之日誌標籤（限 40 字） */
const itemLabel = (item) => oneline(labelOf(item, ['title', 'url'], '未命名項目'), 40)

/** 項目於抓取之後拋錯（格式檢查）之結果物件；onItem 與回傳之 results 取同一份內容 */
function thrownResult(item, r) {
    return {
        item,
        fetcherId: '',
        ok: false,
        reason: 'throw',
        message: oneline(errText(r.error), 300),
        error: r.error,
        text: '',
        title: '',
        links: [],
        contentLength: 0,
        ms: r.ms,
    }
}

/**
 * 逐項補抓內文（第二層抓取：項目 → 正文）。
 *
 * 【為何與列表抓取分開】兩者的失敗語意完全不同：來源抓不到＝這輪沒進料
 * （下輪再抓即可）；單篇抓不到＝這一篇可能永遠抓不到（付費牆、死連結），
 * 需要重試計數與放棄門檻，否則死連結會每輪被重抓、永久佔用當輪的抓取配額。
 * 套件負責「抓與計時與格式檢查」，重試計數與放棄門檻屬業務政策，
 * 回傳結果讓呼叫端決定；抓不到正文時的退路（改用 feed 內嵌全文、換抓取器）
 * 亦由呼叫端接，套件只負責回報失敗原因。
 *
 * 【兩種產物】detail 結果可能是正文（text），也可能是連結清單（links，
 * 彙整型貼文的一對多轉錄，見 itemContract 之 normalizeContent）。
 * 轉錄成新文件、改母文件狀態屬業務政策，由呼叫端拿 links 自行處理
 * （通常是餵回 seen.admit）。
 *
 * @param {object} opt
 * @param {Array} opt.items            要補抓的項目（至少含 url；kind／fetcher 可指定抓取器）；未給（undefined、null）視為空清單，
 *                                     給了而非陣列（如漏寫 await 之 Promise）即拋 ContractError
 * @param {object} opt.registry        createFetcherRegistry 之產出
 * @param {object} [opt.ctx]
 * @param {object} [opt.log]
 * @param {number} [opt.concurrency=1] 併發（正整數，對同一站台請保守；數字字串亦收；給了而無效者視同未給＝1，於開工前判一次）
 * @param {number} [opt.timeoutMs]     全域單次上限（毫秒，0～2147483647 之整數，0＝不設限；抓取器自身宣告者優先；
 *                                     數字字串亦收；給了而無效者視同未給，於開工前判一次）
 * @param {number} [opt.minTextChars]  正文低於此字數即判失敗（空殼頁防護；非負整數，給了而無效者視同未給＝1）
 * @param {boolean} [opt.strictUnhandled=true] 有項目無抓取器可處理時，於開工前整批拋
 *        ContractError（訊息只列項目之索引與已註冊之抓取器，不含標題與網址；false 則將該項記為失敗並續跑其他項）
 * @param {Function} [opt.onItem]  ((r)=>void)     每項結束時回調（供呼叫端寫回 status／fetchTries）；r 之鍵與值同 results 中該項
 * @returns {Promise<{results:Array, stats:object}>}
 * @throws {ContractError} items 非陣列，或（strictUnhandled 未設為 false 時）有項目無抓取器可處理時拋出，皆於開工前（陣列之空位視為 undefined 之項目）
 */
export async function runDetailFetch(opt = {}) {
    if (opt === null) opt = {} // null 視同未給(規格 V4;原洩內部 TypeError)
    const log = normalizeLogger(opt.log)
    const { registry, ctx } = opt
    const items = listOf(opt.items, 'opt.items')
    // 數值選項之判讀集中於 util/numSetting（規則帳本 R9）：開工前判一次，給了而無效者視同未給（K3）
    const globalLimit = readNum(opt.concurrency, 'concurrency')
    const globalTimeoutMs = readNum(opt.timeoutMs, 'timeoutMs')

    // 抓取器解析前置：設定錯誤（kind 沒對到、指名不存在）不進 mapLimit，
    // 於開工前整批 fail loud——理由同 runListFetch（攤平會讓 strictUnhandled 名不符實）
    const resolved = muteOnThrow(items, () => {
        const rs = Array.from(items, (item) => ({ item, fetcher: registry.resolve('detail', item, ctx) })) // 不用 map：理由同 runListFetch
        const at = rs.flatMap((x, i) => (x.fetcher ? [] : [i]))
        if (at.length && opt.strictUnhandled !== false) {
            // 只列索引，不列標題／網址：那是資料，不進錯誤訊息（V20）
            throw new ContractError(`invalid opt.items: every item must be handled by a registered detail fetcher (unhandled index: ${at.join(', ')}; registered: ${registry.label()})`)
        }
        for (const x of rs) if (!x.fetcher) muteReject(x.item) // strictUnhandled:false 者記為失敗而不處理；在此就掛，輪到它時可能已晚
        return rs
    })

    const settled = await mapLimit(resolved, async ({ item, fetcher }) => {
        const label = itemLabel(item)

        if (!fetcher) {
            const msg = `項目[${label}] 無可用內文抓取器（kind=${item?.kind || '未指定'}）`
            return { item, fetcherId: '', ok: false, reason: 'no-fetcher', message: msg, text: '', title: '', links: [], contentLength: 0 }
        }

        let raw
        try {
            raw = await attemptFetch(fetcher, item, ctx, attemptTimeoutOf(fetcher, globalTimeoutMs))
        }
        catch (e) {
            return {
                item,
                fetcherId: fetcher.id,
                ok: false,
                reason: isTimeoutError(e) ? 'timeout' : 'fetch-error',
                message: oneline(errText(e), 300),
                error: e,
                text: '',
                title: '',
                links: [],
                contentLength: 0,
            }
        }

        const c = normalizeContent(raw, {
            fetcherId: fetcher.id,
            minTextChars: fetcher.contract?.minTextChars ?? opt.minTextChars,
        })
        return { item, fetcherId: fetcher.id, ...c }
    }, {
        limit: globalLimit,
        // 【async 且被 mapLimit await】onItem 的實務用途是把該篇結果寫回資料庫
        //（status／fetchTries／text），全是非同步 I/O。不等它完成就回傳，
        // 呼叫端接著關閉集合時會與這些寫入競態。
        onSettled: async (r, entry) => {
            const item = entry?.item
            const label = itemLabel(item)
            const v = r.ok ? r.value : null
            if (!r.ok) log.warn(`內文[${label}] 失敗：${oneline(errText(r.error), 200)}`)
            else if (v.ok && v.links.length) log.info(`內文[${label}] 成功（連結 ${v.links.length} 條，${v.fetcherId}）`)
            else if (v.ok) log.info(`內文[${label}] 成功（${v.contentLength} 字，${v.fetcherId}）`)
            else log.warn(`內文[${label}] 失敗（${v.reason}：${oneline(v.message, 120)}）`)
            if (typeof opt.onItem === 'function') {
                // 拋錯由 mapLimit 記入 settledError，於下方統一呈報，不在此靜默吞掉
                await opt.onItem(r.ok ? { ...v, ms: r.ms } : thrownResult(item, r))
            }
        },
    })

    // 回調失敗須明確呈報：它代表 fetchTries／status 沒寫回，該篇下一輪會被重抓且重試計數不前進
    for (const r of settled) {
        if (!Object.hasOwn(r, 'settledError')) continue // 看有無此鍵而不看值：回調可能拋出 undefined、''、0
        log.error(`內文[${itemLabel(r.item?.item)}] 的 onItem 回調失敗（狀態未寫回）：${oneline(errText(r.settledError), 200)}`)
    }

    const results = settled.map((r, i) => (r.ok
        ? { ...r.value, ms: r.ms }
        : thrownResult(resolved[i].item, r)))

    const stats = {
        total: results.length,
        ok: results.filter((x) => x.ok).length,
        failed: results.filter((x) => !x.ok).length,
        chars: results.reduce((a, x) => a + (x.contentLength || 0), 0),
        links: results.reduce((a, x) => a + (x.links?.length || 0), 0),
    }
    return { results, stats }
}

export default runDetailFetch
