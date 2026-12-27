import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import isestr from 'wsemi/src/isestr.mjs'

/**
 * 取拋出值之訊息文字，保證不為空字串；抓取層與集合層之訊息與日誌一律用它（規則帳本 R17）。
 *
 * 【為何不直接用 getErrorMessage】連線失敗常是 AggregateError：自身之 message 為空字串，原因在 errors 與 code。
 *   wsemi 1.9.127 起 getErrorMessage 對此回 errors 各項之訊息（以「; 」相連），但 errors 亦無訊息者仍為空字串，
 *   直接取用會得到「抓取失敗（fetch-error）：」這種沒有原因的紀錄。故空字串時取自身之 code，
 *   皆無者為「未知原因」（如 Promise.reject() 之 undefined）。
 *   取 errors 第一筆之一步只在較舊之 wsemi 用得到，可移除而使本函數簡化為一行。
 *
 * 【不做遮罩】會寫入訊息之憑證由呼叫端先遮罩再交進來，或遮罩本函數之回傳值。
 *
 * @param {*} e 輸入拋出值（可能不是 Error）
 * @returns {string} 回傳非空字串
 */
export function errText(e) {
    const own = getErrorMessage(e)
    if (own !== '') return own
    const first = Array.isArray(e?.errors) ? getErrorMessage(e.errors[0]) : ''
    if (first !== '') return first
    return isestr(e?.code) ? e.code : '未知原因'
}

export default errText
