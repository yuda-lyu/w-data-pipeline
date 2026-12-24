import isobj from 'wsemi/src/isobj.mjs'
import { ContractError } from '../core/errors.mjs'
import { isThenable, muteOnThrow, muteReject } from './muteReject.mjs'

/**
 * 清單參數之判讀：未給（undefined、null）視為空清單，給了而非陣列即拋。
 *
 * 【為何不把非陣列當成空清單】漏寫 await（傳入 Promise）、傳入 Set 或單一物件時，
 *   當成空清單會「處理 0 筆而回報成功」，日誌只顯示這輪沒有資料，最難察覺。
 *
 * @param {*} v 輸入清單
 * @param {string} name 輸入參數名稱（進錯誤訊息；不含傳入值）
 * @returns {Array} 回傳陣列
 * @throws {ContractError} 給了而非陣列時拋出，訊息 invalid <名稱>: must be an array
 */
export function listOf(v, name) {
    const list = v ?? []
    if (!Array.isArray(list)) {
        muteReject(list)
        throw new ContractError(`invalid ${name}: must be an array`)
    }
    return list
}

/**
 * 清單之元素須皆為物件（判準為 wsemi isobj：null、字串、陣列、Promise、Map 等皆不是），有不合者即拋。
 *
 * 【先看完全部元素，才處理任何一筆】寫成非同步之 map 而漏了 Promise.all 時，元素是 Promise。邊檢查邊處理者，
 *   較前之元素因別的原因拋錯時，其後之 Promise 就沒有人等待；先看完者，此後清單內已不會有 Promise。
 *
 * @param {Array} list 輸入清單
 * @param {string} name 輸入清單名稱（進錯誤訊息；不含元素之值）
 * @returns {undefined}
 * @throws {ContractError} 有元素不是物件時拋出，訊息 invalid <名稱>[<索引>]: must be an object
 */
export function assertObjects(list, name) {
    muteOnThrow(list, () => {
        const at = list.findIndex((v) => !isobj(v)) // findIndex 會走訪稀疏陣列之洞
        if (at !== -1) throw new ContractError(`invalid ${name}[${at}]: must be an object`)
    })
}

/**
 * 清單之元素不得為 Promise（判準見 isThenable），有者即拋；其他不是物件之元素不在此擋，由呼叫端逐項判讀。
 *
 * 【只擋 Promise】它是函數寫錯（如非同步之 map 漏了 Promise.all），每一筆都會如此；null、字串等可能只是某一筆解析失敗，
 *   為它拒收整批，同一批之其他資料會一併遺失。與 assertObjects 相同，先看完全部元素才處理任何一筆。
 *
 * @param {Array} list 輸入清單
 * @param {string} name 輸入清單名稱（進錯誤訊息；不含元素之值）
 * @returns {undefined}
 * @throws {ContractError} 有元素為 Promise 時拋出，訊息 invalid <名稱>[<索引>]: must not be a Promise
 */
export function assertNoPromise(list, name) {
    muteOnThrow(list, () => {
        const at = list.findIndex((v) => isThenable(v))
        if (at !== -1) throw new ContractError(`invalid ${name}[${at}]: must not be a Promise`)
    })
}

export default listOf
