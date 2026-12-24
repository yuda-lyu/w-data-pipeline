/**
 * 記錄之日誌標籤：依序取各欄位之文字，空值、讀取即拋錯或轉不出文字者改用下一個，全部不行者用固定字樣。
 *
 * 【標籤不得拋錯】標籤在逐項隔離之外組成，它拋錯會使整輪失敗，其他項目已完成之結果一併遺失。
 *
 * @param {*} rec 輸入記錄（來源或項目）
 * @param {string[]} keys 輸入欄位名，依取用順序
 * @param {string} dflt 輸入固定字樣
 * @returns {string} 回傳標籤文字（未限長）
 */
export function labelOf(rec, keys, dflt) {
    for (const k of keys) {
        try {
            const v = rec?.[k]
            if (v) return String(v)
        }
        catch { /* 改用下一個欄位 */ }
    }
    return dflt
}

export default labelOf
