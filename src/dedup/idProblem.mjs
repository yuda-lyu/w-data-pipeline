import chkOrmStr from 'wsemi/src/chkOrmStr.mjs'
import cstr from 'wsemi/src/cstr.mjs'

/** LMDB key 的安全上限（lmdb-js 預設 maxKeySize 1978 bytes，取保守值） */
const MAX_KEY_BYTES = 1000

/**
 * 文字是否含不能入庫之字元（NUL、孤立代理字元；取 wsemi chkOrmStr，與 w-orm 系列同一判準與詞彙）。
 *
 * 主鍵算不出而為空時，亦以此判自然鍵：雜湊類策略對含孤立代理字元之文字算不出雜湊，原因是該字元，而非沒有自然鍵。
 * 不直接以 idProblem 判自然鍵：雜湊類策略之自然鍵不受長度限制，過長者會得到「請改用雜湊」之錯誤指引。
 *
 * @param {string} s 輸入文字
 * @returns {string} 回傳原因字串（固定詞彙，不含輸入內容），沒有者為空字串
 */
export function charProblem(s) {
    const why = chkOrmStr(s)
    return why === null ? '' : `id 無法入庫（${why}）`
}

/**
 * 主鍵為何無法入庫；可入庫者回空字串。
 *
 * 【為何集中】儲存層對整批寫入之任一筆主鍵不合格即全部拒收。契約層（normalizeItem）與檢測層（createSeenStore）須先以同一判準
 *   把不合格者列為無效項，一筆壞資料才不會使同來源其餘項目都入不了庫；集合層（openCollection）亦以此拒收，三處不會各判各的。
 *
 * 判定對象為轉字串並 trim 後者（與寫入時相同）：空（含物件等無法當鍵者）、超過長度上限、
 * 含 NUL 或孤立代理字元（後兩者見 charProblem）。
 *
 * @param {*} id 輸入主鍵
 * @returns {string} 回傳原因字串（固定詞彙，不含主鍵內容），可入庫者為空字串
 */
export function idProblem(id) {
    const s = cstr(id).trim()
    if (s === '') return '記錄缺少非空字串 id（會被指派隨機 id 而永遠無法去重）'
    if (Buffer.byteLength(s, 'utf8') > MAX_KEY_BYTES) return `id 超過 ${MAX_KEY_BYTES} bytes，請改用雜湊`
    return charProblem(s)
}

export default idProblem
