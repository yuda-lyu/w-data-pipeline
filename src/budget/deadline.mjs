// deadline.mjs — 由排程上限推導整輪截止:ISO-8601 時距解析、截止毫秒數(definePipeline 之 spec.deadlineMs 的推導件；自執行殼 core/deadline.mjs 移入，行為與契約不變)
//
// 【為何需要】排程器之執行上限(如 Windows 工作排程器之 ExecutionTimeLimit)是外部硬上限:撞到即強制終止,連失敗通知都發不出。
//   保證不撞上限要由程式自己規劃每輪時間——整輪截止＝上限減一段安全邊際,邊際吸收排程端啟動延遲、子程序強殺保險與
//   單次外部呼叫超出其逾時之量。上限與截止各專案只該有一份換算,否則改排程時兩處靜默分歧。
// 【下限】上限很短時(數分鐘)減去邊際會過小或為負;截止取下限,寧可讓排程上限去截斷,不讓每段都因預算為負而不開工。
// 【整數】回傳毫秒數一律取整:下游對非整數各自靜默失效(子程序逾時退回預設、預算視為不限、AbortSignal.timeout 拋錯)。

import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import { readNum, needNum } from '../util/numSetting.mjs'

/** 截止之安全邊際(毫秒):截止＝上限 − 邊際 */
export const DEADLINE_MARGIN_MS = 360_000

/** 截止之下限(毫秒) */
export const DEADLINE_FLOOR_MS = 600_000

/** 排程上限分鐘數之上限:換算成毫秒後仍為安全整數之最大整數分鐘(約 28 萬年);再大者會算出 Infinity 或不精確之值 */
const MAX_LIMIT_MIN = Math.floor(Number.MAX_SAFE_INTEGER / 60_000)

/**
 * 解析 ISO-8601 時距(僅 PT…H…M…S)為分鐘數
 *
 * 只抓 `PT(\d+)M` 會把 PT1H30M 解成 30 分而讓截止靜默走偏,故時、分、秒三段皆認,寫錯即拋錯。
 *
 * @param {String} s 輸入時距字串(如 PT55M、PT1H30M、PT90S)
 * @returns {Number} 回傳分鐘數(可含小數)
 * @throws {Error} 非字串、非上述格式或全無數字時拋出(訊息 invalid duration: must be …，不含傳入值)
 * @example
 * console.log(parseIsoDuration('PT1H30M'), parseIsoDuration('PT90S'))
 * // => 90 1.5
 */
export function parseIsoDuration(s) {
    // 非字串一律視為不合(不轉字串:無原型物件之轉換會拋內部 TypeError;訊息不含傳入值)
    const m = typeof s === 'string' ? s.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/) : null
    if (!m || (!m[1] && !m[2] && !m[3])) throw new Error('invalid duration: must be an ISO-8601 duration of hours, minutes and/or seconds (such as PT55M or PT1H30M)')
    return Number(m[1] || 0) * 60 + Number(m[2] || 0) + Number(m[3] || 0) / 60
}

/**
 * 由排程上限推導整輪截止毫秒數:max(下限, round(上限分鐘 × 60000) − 邊際)
 *
 * @param {Number} limitMin 輸入排程上限分鐘數(0～150119987579，可帶小數，數字字串亦收)
 * @param {Object} [opt={}] 輸入設定物件(須為一般物件;null、陣列、類別實例、Map 等視為未給)
 * @param {Number} [opt.marginMs=DEADLINE_MARGIN_MS] 輸入安全邊際毫秒數(非負，數字字串亦收)，非有效值用預設 360000
 * @param {Number} [opt.floorMs=DEADLINE_FLOOR_MS] 輸入截止下限毫秒數(正數且不逾安全整數 9007199254740991，數字字串亦收)，非有效值用預設 600000
 * @returns {Number} 回傳截止毫秒數(正整數，至少 1)
 * @throws {Error} limitMin 未給、非非負有限數或逾 150119987579 時拋出(訊息 invalid limitMin: must be …，不含傳入值)
 * @example
 * console.log(deadlineMsOf(20), deadlineMsOf(55), deadlineMsOf(5))
 * // => 840000 2940000 600000
 *
 * console.log(deadlineMsOf(20, { marginMs: 60000 }))
 * // => 1140000
 *
 * //作為 definePipeline 之 spec.deadlineMs：排程上限 20 分鐘 → 整輪截止 14 分鐘
 * let p = definePipeline({ name: 'job', stages, deadlineMs: deadlineMsOf(20) })
 */
export function deadlineMsOf(limitMin, opt = {}) {

    //check(數值設定之判讀集中於 util/numSetting，規則帳本 R9;必給,故未給亦拋)
    const limit = needNum(limitMin, 'minutes', 'limitMin', Error)
    if (limit > MAX_LIMIT_MIN) throw new Error(`invalid limitMin: must be at most ${MAX_LIMIT_MIN} (minutes)`) // 必給參數超出範圍即拋(規格 K3)
    if (!isPlainObj(opt)) {
        opt = {} // opt 須為一般物件(規格 V4):null、陣列、類別實例、Map 等視為未給
    }
    const marginMs = readNum(opt.marginMs, 'ms', DEADLINE_MARGIN_MS)
    const floor = readNum(opt.floorMs, 'posMs', DEADLINE_FLOOR_MS)
    const floorMs = floor > Number.MAX_SAFE_INTEGER ? DEADLINE_FLOOR_MS : floor // 選項超出範圍視為未給(規格 K3)

    // 至少 1:下限不足 0.5 毫秒者取整後為 0,而截止 0 之意義是不設限
    return Math.max(1, Math.round(Math.max(floorMs, Math.round(limit * 60_000) - marginMs)))
}

export default { parseIsoDuration, deadlineMsOf, DEADLINE_MARGIN_MS, DEADLINE_FLOOR_MS }
