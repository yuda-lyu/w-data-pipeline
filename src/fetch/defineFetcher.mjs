import { ContractError } from '../core/errors.mjs'
import { defNum } from '../util/numSetting.mjs'

const ROLES = new Set(['list', 'detail'])

/**
 * 宣告一個抓取器（依賴注入）。
 *
 * 【為何抓取器必須由外部注入】「怎麼抓」跟站台強綁：多數 feed 用 curl 就夠，
 * 有些站台以 TLS 指紋擋非瀏覽器用戶端（補 header 治不了），再嚴的只能上
 * 真瀏覽器（playwright 之類），且這條光譜會隨站台改版變動。套件若內建抓法，
 * 等於把最易變的部分焊死在最難改的地方。故套件只定義：接什麼、回什麼、
 * 失敗怎麼算，抓法整段由外部給。
 *
 * 【兩種角色】role:'list' 接來源回項目清單（fetch(source, ctx) → Array<rawItem>）；
 * role:'detail' 接項目回內文（fetch(item, ctx) → { ok, text, title } 或
 * { status:'success', content }）。由 role 決定套件用哪套契約檢查回傳值
 * （見 itemContract.mjs）。
 *
 * 【定義期就檢查】漏寫 fetch、role 打錯字都屬設定錯誤：靜默略過會讓某類來源
 * 從此再也不被抓，而日誌上只看得到「這輪沒新資料」——最難察覺的失效樣態。
 *
 * @param {object} spec
 * @param {string} spec.id                    抓取器識別（清單內須唯一，日誌與統計用）
 * @param {'list'|'detail'} [spec.role='list'] 角色；undefined、null 為未給，其他值（含空字串、false、0）即拋
 * @param {Function} spec.fetch               實作：list → (source, ctx, opt)；detail → (item, ctx, opt)。
 *                                            opt 為 { signal, attempt }：signal 是本次嘗試的 AbortSignal
 *                                            （逾時當下觸發，合作式取消，見 attemptFetch.mjs）；
 *                                            不處理 signal 也能運作，但逾時的工作會在背景跑完。
 * @param {string[]} [spec.kinds]             處理哪些 target.kind（list 角色比對 source.kind，
 *                                            detail 角色比對 item.kind）
 * @param {Function} [spec.match]  ((target, ctx)=>boolean) 自訂判定；kinds 未命中時才評估。須同步回傳 true 或 false，
 *                                            其他值（含 Promise）於解析時拋 ContractError；要查資料者先查好，放進目標或 ctx
 * @param {number} [spec.timeoutMs]           單次抓取硬上限（毫秒，0～2147483647 之整數，0＝不設限，不套用全域值）；未給則用執行時的全域值
 * @param {number} [spec.retries=0]           同一目標的重試次數（不含首次，非負整數）。抓取器若不處理
 *                                            signal，逾時後的重試會與前次重疊執行，請保守
 * @param {number} [spec.retryDelayMs=0]      重試間隔（毫秒，0～2147483647 之整數）
 * @param {object} [spec.contract]            覆寫此抓取器的契約參數（maxItems／maxTextChars／minTextChars…）
 * @returns {object} 正規化後的抓取器：{ id, role, kinds, match, fetch, timeoutMs, retries, retryDelayMs, contract }
 * @throws {ContractError} 缺 id／fetch、role 非 list／detail、match 非函數、kinds 非陣列，或 timeoutMs／retries／retryDelayMs
 *   給了而非有效整數（數字字串收下並轉為數字；Infinity、NaN、小數、負數、'0x10'、逾 2147483647 之計時值皆拋，訊息 invalid <名稱>: must be …，不含傳入值）時拋出
 */
export function defineFetcher(spec) {
    const id = String(spec?.id || '').trim()
    if (!id) throw new ContractError('抓取器缺少 id')

    const role = spec.role ?? 'list' // 不用 ||：''、false、0 等會靜默成為 list，該抓取器即處理錯的對象
    if (!ROLES.has(role)) throw new ContractError(`invalid fetcher[${id}].role: must be 'list' or 'detail'`)
    if (typeof spec.fetch !== 'function') throw new ContractError(`抓取器[${id}] 缺少 fetch 函數`)
    if (spec.match !== undefined && typeof spec.match !== 'function') {
        throw new ContractError(`invalid fetcher[${id}].match: must be a function`)
    }
    const kinds = spec.kinds === undefined ? [] : spec.kinds
    if (!Array.isArray(kinds)) throw new ContractError(`抓取器[${id}] 的 kinds 必須是陣列`)
    // 數值設定之判讀集中於 util/numSetting（規則帳本 R9）：定義期給了而無效即拋，才不會跑到一半才爆或靜默變成不限／永遠重試
    const timeoutMs = defNum(spec.timeoutMs, 'timeoutMs', `fetcher[${id}].timeoutMs`)
    const retries = defNum(spec.retries, 'retries', `fetcher[${id}].retries`)
    const retryDelayMs = defNum(spec.retryDelayMs, 'retryDelayMs', `fetcher[${id}].retryDelayMs`)

    return {
        __kind: 'fetcher',
        id,
        role,
        kinds: kinds.map(String),
        match: spec.match || null,
        fetch: spec.fetch,
        timeoutMs,
        /** 內部：timeoutMs 是否有給。未給時 timeoutMs 亦為 0，靠本欄與「明給 0＝不設限」區分（見 attemptFetch.mjs 之 attemptTimeoutOf） */
        __hasTimeoutMs: spec.timeoutMs !== undefined && spec.timeoutMs !== null,
        retries,
        retryDelayMs,
        // 註：不設逐抓取器 concurrency 欄位——runner 未實作該能力，宣告了等於「會說謊的文件」；
        // 併發上限由 runner 的全域 concurrency 控制，真有需求時再於 runner 內建逐抓取器 semaphore。
        contract: spec.contract || {},
    }
}

export default defineFetcher
