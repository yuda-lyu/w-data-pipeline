import cstr from 'wsemi/src/cstr.mjs'

/**
 * 只含一個字串或數字之陣列取其元素，其餘原樣交回。
 *
 * @param {*} v 輸入值
 * @returns {*} 回傳元素或原值
 */
export function unwrapOne(v) {
    return Array.isArray(v) && v.length === 1 && (typeof v[0] === 'string' || typeof v[0] === 'number') ? v[0] : v
}

/**
 * 欄位值轉成鍵之文字；無法當鍵者得空字串。項目之 key、canonicalUrl 與陣列形式之 url 一律用它，
 * 契約層與身分層才會對同一個值得到同一個鍵（規則帳本 R15）。自訂 identityOf 之回傳以同一個 unwrapOne 取元素（見 identity.mjs）。
 *
 * 【只含一個字串或數字之陣列取其元素】XML 解析器常把每個欄位都包成陣列（<guid>g1</guid> 解成 ['g1']），
 *   取元素之文字即與既有資料庫之主鍵逐字相同。多元素、空陣列、元素為其他型別者視為沒有鍵：
 *   以逗號相接之文字不是任何一筆資料之識別。
 * 【其餘依 wsemi cstr】字串、數字、BigInt 逐字同 String()；物件、布林、Date、NaN 等得空字串，
 *   否則不同之物件都會變成同一個 '[object Object]' 而被當成重複。
 *
 * @param {*} v 輸入欄位值
 * @returns {string} 回傳文字（不修剪）；無法當鍵者為空字串
 */
export function keyText(v) {
    return cstr(unwrapOne(v))
}

export default keyText
