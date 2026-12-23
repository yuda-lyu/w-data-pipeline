// numSetting.mjs — 數值設定(逾時、重試、延遲、併發、截止、保留)之判讀:全套件只有這一份,各站不自寫 Number.isFinite／Number.isInteger／Math.max(0, Number(x)||0)
//
// 【為何集中】各站各自判讀時嚴格度不一:retries:Infinity 永遠重試、timeoutMs:3e9 於定義期放行而執行期失效、
//   -5 與 '1000' 靜默變成不限、1.5 令來源逐筆失敗並重試、'0x10' 被當成 16、concurrency:Infinity 全開並行。
//   判讀統一取 wsemi 之 iseint／isenum(接受十進位數字字串並轉為數字;不收 '0x10'、Infinity、NaN、包裝物件、BigInt;整數類不收小數、
//   計時類不收逾 2147483647 者——逾者 Node 改以 1 毫秒觸發,反而立即逾時)。
// 【兩種處置,由站點之性質決定,不由值決定】
//   ①定義期欄位(defineFetcher／defineStage／definePipeline 等建構時給定者):給了而無效 → 立即拋錯(defNum),設定寫錯不可續行;
//   ②執行期選項(傳給 runListFetch、runDetailFetch、mapLimit 等之 opt):給了而無效 → 視同未給、用預設(readNum),於開工前判一次(規格 K3)。
//   兩者皆:未給(undefined／null)＝預設(V5);0 之意義由各站定義(逾時、重試等為「不限／不重試」),不在此改寫。
// 【不收進本件者】內部算術(剩餘時間封頂、已耗時、由已驗證之值推導之數)與讀取外部檔案內容之判定(鎖檔 pid、at)——它們不是「設定」。
// 【不是公開函數】不由 WDataPipeline.mjs 匯出;包內以此名引用。

import iseint from 'wsemi/src/iseint.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import { ContractError } from '../core/errors.mjs'

/**
 * 數值設定之種類表(Map,不用物件字面值:種類名雖由程式內寫死,仍不留原型鏈查找之形狀)。
 *   int:true 走 iseint(use、min),否則走 isenum(use);dflt 為該種類之預設;desc 為拋錯訊息之種類描述(固定詞彙,不含傳入值)
 */
const KINDS = new Map([
    ['timeoutMs', { int: true, use: 'timer', dflt: 0, desc: 'an integer from 0 to 2147483647 (milliseconds, 0 means no limit)' }],
    ['retryDelayMs', { int: true, use: 'timer', dflt: 0, desc: 'an integer from 0 to 2147483647 (milliseconds)' }],
    ['retries', { int: true, use: 'count', dflt: 0, desc: 'a non-negative integer (0 means no retry)' }],
    ['concurrency', { int: true, use: 'count', min: 1, dflt: 1, desc: 'a positive integer' }],
    ['deadlineMs', { int: true, use: 'safe', min: 0, dflt: 0, desc: 'a non-negative integer (milliseconds, 0 means no limit)' }],
    ['staleMs', { int: true, use: 'count', min: 1, dflt: 3600000, desc: 'a positive integer (milliseconds)' }],
    ['count', { int: true, use: 'count', dflt: 0, desc: 'a non-negative integer' }],
    ['ms', { int: false, use: 'nonnegative', dflt: 0, desc: 'a non-negative number (milliseconds)' }],
    ['posMs', { int: false, use: 'positive', dflt: 1, desc: 'a positive number (milliseconds)' }],
    ['minutes', { int: false, use: 'nonnegative', dflt: 0, desc: 'a non-negative number (minutes)' }],
])

const kindOf = (kind) => {
    const k = KINDS.get(kind)
    if (!k) throw new Error('numSetting: unknown kind') // 程式內部誤用,非使用者輸入
    return k
}

const okOf = (v, k) => {
    if (k.int) {
        const o = { use: k.use }
        if (k.min !== undefined) o.min = k.min
        return iseint(v, o)
    }
    return isenum(v, { use: k.use })
}

/**
 * 執行期選項之判讀:未給或無效 → 預設;有效 → 轉為數字(數字字串亦收)。不拋錯。
 *
 * @param {*} v 輸入設定值
 * @param {String} kind 輸入種類名(見 KINDS)
 * @param {Number} [dflt] 輸入預設值,未給取該種類之預設
 * @returns {Number} 回傳有效之數字,或預設
 * @example
 * console.log(readNum('3', 'concurrency'), readNum(Infinity, 'concurrency'), readNum(-5, 'timeoutMs', 7))
 * // => 3 1 7
 */
export function readNum(v, kind, dflt) {
    const k = kindOf(kind)
    const d = dflt === undefined ? k.dflt : dflt
    if (v === undefined || v === null) return d
    return okOf(v, k) ? Number(v) : d
}

/**
 * 定義期欄位之判讀:未給 → 預設;有效 → 轉為數字;給了而無效 → 拋錯(訊息 invalid <name>: must be <種類描述>,不含傳入值)。
 *
 * @param {*} v 輸入設定值
 * @param {String} kind 輸入種類名(見 KINDS)
 * @param {String} name 輸入欄位名(訊息用,由程式內寫死,如 'spec.timeoutMs')
 * @param {Number} [dflt] 輸入預設值,未給取該種類之預設
 * @param {Function} [Err=ContractError] 輸入拋出之錯誤類別(須為建構子,以訊息為唯一引數)
 * @returns {Number} 回傳有效之數字,或預設
 * @throws {Error} 給了而無效時拋出(預設為 ContractError)
 * @example
 * console.log(defNum('1000', 'timeoutMs', 'spec.timeoutMs'), defNum(undefined, 'retries', 'spec.retries'))
 * // => 1000 0
 */
export function defNum(v, kind, name, dflt, Err = ContractError) {
    const k = kindOf(kind)
    const d = dflt === undefined ? k.dflt : dflt
    if (v === undefined || v === null) return d
    if (!okOf(v, k)) throw new Err(`invalid ${name}: must be ${k.desc}`)
    return Number(v)
}

/**
 * 必給參數之判讀:未給亦視為無效而拋錯(用於本來就必須給之數值參數)。
 *
 * @param {*} v 輸入設定值
 * @param {String} kind 輸入種類名(見 KINDS)
 * @param {String} name 輸入參數名(訊息用)
 * @param {Function} [Err=ContractError] 輸入拋出之錯誤類別
 * @returns {Number} 回傳有效之數字
 * @throws {Error} 無效或未給時拋出
 * @example
 * console.log(needNum('20', 'minutes', 'limitMin'))
 * // => 20
 */
export function needNum(v, kind, name, Err = ContractError) {
    const k = kindOf(kind)
    if (!okOf(v, k)) throw new Err(`invalid ${name}: must be ${k.desc}`)
    return Number(v)
}

export default { readNum, defNum, needNum }
