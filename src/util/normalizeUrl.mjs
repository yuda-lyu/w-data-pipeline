import isHttpUrlStrict from 'wsemi/src/isHttpUrl.mjs'
import { ContractError } from '../core/errors.mjs'

/**
 * 預設要剝除的追蹤參數樣式。以前綴比對，故 refid、sourceId、reference 等亦會被剝除；
 * 需要保留者自給 dropParams。樣式不可更改：改了會使既有資料庫之主鍵對不上。
 */
const DEFAULT_DROP_PARAMS = /^(utm_|fbclid|gclid|ref|ref_src|source)/i

/** 要剝除之參數樣式：未給取預設；單一正規式或正規式陣列，其他值即拋（給字串時會整批靜默不正規化，去重隨之失效） */
function dropParamsOf(v) {
    const list = Array.isArray(v) ? v : [v ?? DEFAULT_DROP_PARAMS]
    if (Array.from(list, (re) => re instanceof RegExp).includes(false)) { // 不用 every：它略過稀疏陣列之洞，少一個樣式而看不出來
        throw new ContractError('invalid opt.dropParams: must be a RegExp or an array of RegExp')
    }
    return list
}

/**
 * 正規化 URL：去 hash、去追蹤參數、去結尾之斜線。
 * 無法解析時原樣回傳（去重仍以字串相等生效，不因畸形網址而拋錯中斷整批）。
 *
 * 【結尾之斜線看整串網址，不看路徑】去 hash 與追蹤參數之後，整串以 / 結尾且路徑不是 / 者去掉一個：
 *   /a/ 得 /a；/a/?id=1 不變（結尾不是 /）；/s?next=/foo/ 得 /s?next=/foo（去掉的是參數值結尾之 /）。
 *   此規則不可更改：改了會使既有資料庫之主鍵對不上。
 * 【結果只作識別，不可拿去抓取】去掉參數值之 / 或參數後，可能指到別的頁面；抓取一律用項目之 url（原網址）。
 *
 * 【為何要正規化】同一篇文章常帶著不同的追蹤參數（utm_*、fbclid）或尾斜線進來，
 * 直接拿原始 url 當去重鍵，同篇會被當成多篇重複處理，浪費抓取與處理名額。
 * 注意：正規化不是無條件套用的預設，而是 keyOf 策略選項（見 dedup/keyOf.mjs）——
 * 既有資料庫若以原始網址算鍵，接入時務必沿用原策略，否則舊資料等同全部失憶。
 *
 * @param {string} url
 * @param {{dropParams:(RegExp|RegExp[])}} [opt] dropParams 可覆寫要剝除的參數樣式（正規式或正規式陣列，任一命中即剝除；
 *   空陣列＝一律不剝除）；未給則以前綴比對 utm_、fbclid、gclid、ref、source（refid、sourceId、reference 等亦會被剝除）
 * @returns {string}
 * @throws {ContractError} dropParams 給了而非正規式或正規式陣列時拋出
 */
export function normalizeUrl(url, opt = {}) {
    if (opt === null) opt = {} // null 視同未給(規格 V4;原洩內部 TypeError)
    const dropParams = dropParamsOf(opt.dropParams)
    try {
        const u = new URL(String(url).trim())
        u.hash = ''
        // 一次篩完再寫回：逐個 delete 者每刪一次即重建整段查詢字串，耗時隨參數個數平方成長。
        // 用 search 而非 test：帶 g、y 旗標者之 test 會沿用上次之 lastIndex 而漏刪
        const all = [...u.searchParams]
        const kept = all.filter(([k]) => !dropParams.some((re) => k.search(re) !== -1))
        if (kept.length < all.length) u.search = new URLSearchParams(kept) // 沒有可剝除者不寫回：重新序列化會改變編碼（%20 成為 +）
        let s = u.toString()
        if (s.endsWith('/') && u.pathname !== '/') s = s.slice(0, -1)
        return s
    }
    catch {
        return String(url || '').trim()
    }
}

/**
 * 轉址解包規則表：{ host, path, param }，命中即取 param 指定的查詢參數為真實網址。
 *
 * 【為何是規則表而非寫死】各聚合站的轉址格式不同，且此清單會隨新來源成長；
 *   規則表讓呼叫端可用 unwrapRedirectUrl(url, [...DEFAULT_UNWRAP_RULES, myRule]) 擴充，
 *   不必改套件。
 *
 * 【為何沒有 Google News】其 /rss/articles/<AU_yqL…> 是不透明 ID，
 *   真實網址「不在」連結內，離線不可解（實測 base64 解開無 URL），故無規則可寫。
 */
export const DEFAULT_UNWRAP_RULES = [
    { host: 'bing.com', path: '/news/apiclick', param: 'url' },
]

/**
 * 解開轉址連結，取出真實網址；無規則命中即原樣回傳。
 * @param {string} url
 * @param {Array<{host:string, path:string, param:string}>} [rules] 未給（含 null 等空值）用 DEFAULT_UNWRAP_RULES；空陣列＝不解轉址
 * @returns {string}
 */
export function unwrapRedirectUrl(url, rules) {
    if (!rules) rules = DEFAULT_UNWRAP_RULES // 空值不可當成「不解」：契約層與身分層皆轉交使用端之值，兩側須得同一結果（規則帳本 R15）
    try {
        const u = new URL(String(url).trim())
        const host = u.hostname.replace(/^www\./, '')
        for (const r of rules) {
            if (host !== r.host) continue
            if (r.path && !u.pathname.startsWith(r.path)) continue
            const target = u.searchParams.get(r.param)
            if (target && /^https?:\/\//i.test(target)) return target
        }
        return String(url).trim()
    }
    catch {
        return String(url || '').trim()
    }
}

/**
 * 是否為可抓取的 http(s) 網址（去重與抓取的最低門檻）：以 http:// 或 https:// 起首、可解析且不含控制字元（空白類者除外）。
 *
 * 【先編碼空白再判定】來源網頁之連結常含未編碼之空白（抓取時會自動編碼，可正常取得），
 *   而 wsemi 之 isHttpUrl 對含空白者一律為否，故先編碼；主機名內之空白編碼後仍無法解析，照樣為否。
 *
 * @param {string} url
 * @returns {boolean}
 */
export function isHttpUrl(url) {
    return isHttpUrlStrict(String(url ?? '').trim().replace(/\s/g, encodeURIComponent))
}

export default { normalizeUrl, unwrapRedirectUrl, isHttpUrl, DEFAULT_UNWRAP_RULES }
