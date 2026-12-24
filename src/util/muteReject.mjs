/**
 * 為遭拒收之值掛上空之 catch：使用端函數漏寫 await 或多寫 async 時，交來的是 Promise。拋出契約錯誤後它不再有人等待，
 * 其後 reject 即成為未處理之拒絕，Node 預設會使整個行程結束，且畫面上只有它的錯誤而看不到契約錯誤。
 * 凡拒收使用端交來之值而該值可能為 Promise 者，拋錯前一律先呼叫本函數（規則帳本 R12、R15、R16）。
 *
 * @param {*} v 輸入遭拒收之值；非 Promise 者無作用
 * @returns {undefined}
 */
export function muteReject(v) {
    Promise.resolve(v).catch(() => {})
}

/**
 * 執行 fn 並交回其結果；拋錯時先對清單每個元素掛上空之 catch，再拋出原錯誤。
 * 供「清單之某一元素使整批拋錯」之處：被指出之元素以外，其餘元素也可能是 Promise，同樣不再有人等待。
 *
 * @param {Array} list 輸入使用端交來之清單
 * @param {Function} fn 輸入同步函數
 * @returns {*} 回傳 fn 之回傳
 */
export function muteOnThrow(list, fn) {
    try {
        return fn()
    }
    catch (e) {
        list.forEach((v) => muteReject(v))
        throw e
    }
}

/**
 * 是否為 Promise：有可呼叫之 then 者即是（含 ORM 之查詢物件等自製者，同樣要 await 才有值）；讀取 then 即拋錯者不算。
 * 不用 wsemi ispm：它看內部標籤，自製者為一般物件而得 false。
 *
 * @param {*} v 輸入任意值
 * @returns {boolean}
 */
export function isThenable(v) {
    try {
        return typeof v?.then === 'function'
    }
    catch {
        return false
    }
}

export default muteReject
