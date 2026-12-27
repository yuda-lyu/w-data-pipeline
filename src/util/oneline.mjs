import strOneline from 'wsemi/src/strOneline.mjs'

/**
 * 壓成單行並限長，供日誌顯示。
 *
 * 【為何必要】解析錯誤、CLI stderr 常含換行，直接寫進日誌會讓單筆記錄散成多行，
 * 破壞逐行 grep 與巡檢工具的解析——壓平空白才是本函數存在的理由，截斷是次要的。
 * 壓平與截斷皆委派 wsemi 之 strOneline：超長才補刪節號、未超長原樣回傳，
 * 讀日誌時才分得出「訊息就這麼短」與「被切掉了」。
 *
 * 【本函數只多做兩件事】①非字串先轉字串（strOneline 只收原始字串，其他一律得空字串；日誌要看得到內容）；
 * ②n 未給時取 200。n 之判定由 strOneline 負責：0～4294967295 之安全整數（數字或可無損轉數字之字串皆可，
 * 如 200、'200'、'1.5e1'）才截斷，非有效值（null、負數、小數、Infinity、'abc'、包裝物件、BigInt 等）
 * 不截斷，回壓平後之整行。
 *
 * @param {*} s
 * @param {number} [n=200] 最大字元數（不含刪節號）；非有效個數則不截斷
 * @returns {string} 壓平空白後之單行字串；n 有效且超過 n 字則截斷並補上 `...`（切點落在一對代理碼元中間者，該對整個不取而少 1 字）
 */
export function oneline(s, n = 200) {
    return strOneline(String(s ?? ''), n)
}

export default oneline
