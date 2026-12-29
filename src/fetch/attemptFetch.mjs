import pmTimeout from 'wsemi/src/pmTimeout.mjs'
import delay from 'wsemi/src/delay.mjs'
import { isTimeoutError } from '../core/errors.mjs'

/**
 * 決定某抓取器之單次時限：抓取器有給 timeoutMs 者以其為準（明給 0＝不設限），未給才用全域值。
 * runListFetch、runDetailFetch 與自行走抓取流程者共用；attemptFetch 只收決定好之結果。
 *
 * @param {object} fetcher defineFetcher 之產出
 * @param {number} globalTimeoutMs 全域之單次上限（0 代表不設限）
 * @returns {number} 單次時限毫秒數（0 代表不設限）
 */
export function attemptTimeoutOf(fetcher, globalTimeoutMs) {
    // 不可用 || 取值：明給 0 者會落到全域值。`> 0` 供展開後改寫 timeoutMs 之抓取器物件（其旗標為原值）
    return fetcher.timeoutMs > 0 || fetcher.__hasTimeoutMs ? fetcher.timeoutMs : globalTimeoutMs
}

/**
 * 單一目標的抓取嘗試：依抓取器宣告之 retries／retryDelayMs 重試；逾時亦算一次失敗並可重試。
 *
 * 【何時直接用它】一般用 runListFetch／runDetailFetch 即可，兩者內部即以本函數抓取。
 * 須自行安排逐項流程者（例如抓取前後另有預約、改狀態或換抓取器之步驟）直接呼叫，
 * 時限、重試與取消通知即與兩個流程相同，不必自寫；格式檢查另以 normalizeItems／normalizeContent 做。
 *
 * 【取消是合作式的，不是強制的】JS 無法中止已啟動的 Promise：逾時只代表「不再等待」，
 * 抓取工作（尤其子進程）仍會跑到自然結束。本函數每次嘗試建立一個 AbortController，
 * 以第三參數 { signal, attempt } 交給抓取函數——有接 signal 的實作（原生 fetch、
 * 可中止的子進程包裝）會在逾時當下被通知收工；沒接的實作則繼續跑，此時若
 * retries > 0，下一次嘗試會與前一次重疊執行，對同一站台等於瞬間雙倍請求，
 * 子進程的回收也是呼叫端責任。故：抓取器若不處理 signal，retries 請保守（預設 0 即是）。
 *
 * @param {object} fetcher defineFetcher 之產出
 * @param {*} target list 角色為 source，detail 角色為 item
 * @param {object} ctx 管道脈絡（原樣轉交）
 * @param {number} timeoutMs 單次嘗試上限（毫秒，0 代表不設限）；照值使用，不看抓取器自身之宣告（由呼叫端以 attemptTimeoutOf 決定）
 * @returns {Promise<*>} 抓取函數的原始回傳值（格式檢查由呼叫端的契約層負責）
 * @throws {*} 每次嘗試皆失敗時拋出最後一次之錯誤；逾時者以 isTimeoutError 判別
 * @example
 * let fetcher = registry.resolve('detail', item, ctx)
 * let raw = await attemptFetch(fetcher, item, ctx, attemptTimeoutOf(fetcher, 30000))
 * let r = normalizeContent(raw, { fetcherId: fetcher.id })
 */
export async function attemptFetch(fetcher, target, ctx, timeoutMs) {
    let last
    for (let i = 0; i <= fetcher.retries; i++) {
        const ac = new AbortController()
        try {
            // timeoutMs 為 0 代表「未設上限」（見 defineFetcher）；pmTimeout 的 0 是
            // 「下一輪事件迴圈即逾時」——語意正好相反，故必須先擋，不可直接把 0 交進去
            const pm = Promise.resolve(fetcher.fetch(target, ctx, { signal: ac.signal, attempt: i }))
            return await (timeoutMs > 0 ? pmTimeout(pm, timeoutMs, { label: `抓取器[${fetcher.id}]` }) : pm)
        }
        catch (e) {
            // 逾時當下通知該次嘗試收工（合作式取消，見上方說明）；
            // 一般失敗時 promise 已 settle，abort 為無作用之空操作，無害
            if (isTimeoutError(e)) ac.abort()
            last = e
            if (i < fetcher.retries && fetcher.retryDelayMs > 0) {
                await delay(fetcher.retryDelayMs) // retryDelayMs 已由 defineFetcher 於定義期驗為 0～2147483647 之整數(規則帳本 R9)
            }
        }
    }
    throw last
}

export default attemptFetch
