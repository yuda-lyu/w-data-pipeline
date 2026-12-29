import { ContractError } from '../core/errors.mjs'
import { charProblem, idProblem } from '../dedup/idProblem.mjs'
import { keyText } from '../dedup/keyText.mjs'
import { assertNoPromise } from '../util/listOf.mjs'
import { isThenable, muteReject } from '../util/muteReject.mjs'
import { normalizeUrl, unwrapRedirectUrl, isHttpUrl } from '../util/normalizeUrl.mjs'
import { readNum } from '../util/numSetting.mjs'

/** 轉字串並修剪；null／undefined → 空字串（下游一律可安全 .slice） */
const str = (v) => (v == null ? '' : String(v)).trim()

/** 同 str，孤立代理字元另換成 U+FFFD（含有者整批入不了庫） */
const text = (v) => str(v).toWellFormed()

/**
 * 來源記錄與抓取器 id 之文字，同一批之各項目皆相同；未給者為 undefined，lang 與 name 由項目自己之欄位補。
 *
 * 【為何不在逐項處理時才轉】這些值轉不出文字是來源設定寫錯，須拋錯而使該來源失敗；
 *   在逐項之 try 內轉，會記成每一項目之問題而來源仍為成功。
 */
function sourceTexts(opt) {
    const src = opt.source || {}
    const of = (v) => (v == null ? undefined : text(v))
    return { id: of(src.id), name: of(src.name), kind: of(src.kind), lang: of(src.lang), fetcherId: of(opt.fetcherId) }
}

/**
 * 由項目算出主鍵並填入 id；算不出或無法入庫者判為無效並附原因。
 *
 * @param {object} item 輸入 convertItem 之 item（就地填入 id、改寫 key）
 * @param {*} raw 輸入原始項目
 * @param {object} identity 輸入身分物件
 * @returns {{ok:true, item:object}|{ok:false, reason:string, raw:any}}
 */
function identify(item, raw, identity) {
    item.id = identity.of(item)
    const why = item.id ? idProblem(item.id) : (charProblem(identity.naturalKeyOf(item)) || '無法由 identity 取得自然鍵')
    if (why !== '') return { ok: false, reason: why, raw }
    item.key = item.key.toWellFormed() // 主鍵已由原值算出；key 未參與主鍵者（自訂 identityOf）此欄仍會一併入庫
    return { ok: true, item }
}

/**
 * 正規化單一原始項目（抓取器回傳資料的格式約定與檢查）。
 *
 * 這是依賴注入的另一半：外部注入抓取函數，套件負責檢查它回了什麼。
 * 沒有這一層，各抓取器會各自回各自的欄位名（from／source／author 混用、
 * 時間有的是字串有的是 Date），下游每接一個新來源就要多一條 if。
 *
 * 【身分欄位】key＝自然鍵（呼叫端明給，API 型來源用；抓網頁可省略）；
 * url＝原始網址，原樣保留不改寫——它是拿去抓內文的那一個；
 * canonicalUrl＝正規化後的網址（解轉址＋去追蹤參數），供去重比對；
 * id＝主鍵，由 identity 物件算出，是輸出欄位、呼叫端不給。
 * url 與 canonicalUrl 分開的理由：追蹤參數多數可去但並非全部安全
 * （站台可能拿 ref／source 當路由參數），且既有專案若以原始網址算鍵，
 * 原始值被正規化覆蓋就再也拿不回來。分成兩欄後兩種需求各取所需。
 *
 * 【識別門檻】key 與 url 至少要有一個，兩者皆無即無法去重，該項判為無效；
 * 其餘欄位缺了只影響顯示或素材品質。key 收字串與數字，以及只含一個字串或數字之陣列（取其元素，XML 解析器常如此包裝）；
 * 布林、Date、物件、空陣列、多元素陣列、元素為其他型別之陣列一律視為沒有 key（有 url 者改以網址識別，沒有者判為無效），
 * 否則不同之物件會轉成同一個 '[object Object]' 而被當成重複。url 為陣列者同此規則。
 *
 * 【單一項目不得使整批入不了庫】儲存層對整批寫入之任一筆不合格即全部拒收，故在此逐項處理：
 * ①文字欄位含孤立代理字元（emoji 被從中切斷之殘半）者換成 U+FFFD，項目照收；②依 maxTextChars 截斷時不從 emoji 中間切開；
 * ③主鍵無法入庫者（過長、含 NUL 或孤立代理字元）判為無效並附原因（見 dedup/idProblem.mjs）。
 * extra 不解讀、原樣保留，其內容須為儲存層可收者，由抓取器自負。
 *
 * @param {*} raw 抓取器回傳的單一項目
 * @param {object} [opt]
 * @param {object} [opt.identity]   dedup/identity.mjs 之產出；給了才會算出 item.id
 * @param {object} [opt.source]     來源記錄（帶出 sourceId／sourceName／sourceKind／lang）
 * @param {string} [opt.fetcherId]
 * @param {boolean} [opt.unwrap]    false 則不解轉址（預設解）；以原網址查詢者仍會解，兩者之主鍵可能不同
 * @param {Array} [opt.unwrapRules] 解轉址規則；未給者取 identity 之 keyOpt.unwrapRules，仍無則為 DEFAULT_UNWRAP_RULES
 * @param {object} [opt.normalizeUrlOpt] normalizeUrl 之設定；未給者取 identity 之 keyOpt.normalizeUrlOpt，仍無則為預設。整包取代，不與 keyOpt 者合併。
 *   此處與 keyOpt 皆給而不同者，canonicalUrl 依此處，以原網址直接查詢者（seen.has 等）依 keyOpt，會是不同主鍵，兩者須由使用端給同一份
 * @param {number} [opt.maxTextChars] summary／text 之截斷字數（非負整數，數字字串亦收；0、未給或無效者視同未給＝不截斷）
 * @returns {{ok:true, item:object}|{ok:false, reason:string, raw:any}} 判為無效時 reason 為固定詞彙，不含項目內容
 * @throws {TypeError} 文字欄位之值無法轉為文字（如無原型物件、含無原型物件之陣列）時拋出原錯誤；批次處理（normalizeItems）則只將該項列為無效
 * @throws {ContractError} normalizeUrlOpt.dropParams 無效，或 identity 之自訂 identityOf、keyOf 回傳不是鍵之值時拋出
 */
export function normalizeItem(raw, opt = {}) {
    if (opt === null) opt = {} // null 視同未給(規格 V4;原洩內部 TypeError)
    const r = convertItem(raw, opt, sourceTexts(opt))
    return r.ok && opt.identity ? identify(r.item, raw, opt.identity) : r
}

/**
 * 正規化單一項目之欄位轉換部分（不算主鍵），參數與回傳同 normalizeItem，另收 sourceTexts 之產出。與主鍵之計算分開：
 * 批次處理只接住欄位轉換之拋錯，使用端之 identityOf、keyOf 寫錯者仍須拋出，不可記成資料之問題。
 */
function convertItem(raw, opt, src) {
    if (!raw || typeof raw !== 'object') return { ok: false, reason: '項目非物件', raw }

    const key = keyText(raw.key).trim() // 不用 text：物件不可轉成 '[object Object]' 當鍵（其他欄位之轉換不變，如 time 為 Date 者）
    const link = raw.url ?? raw.link ?? raw.href
    const url = text(Array.isArray(link) ? keyText(link) : link)
    if (!key && !url) return { ok: false, reason: '缺少 key 與 url（無法識別）', raw }

    // url 存在就必須可抓；非 http(s) 的自訂識別請改用 key 欄位，不要塞進 url
    // 原因字串不含網址本身（那是資料，V20）；raw 仍原樣帶回供呼叫端自行檢視
    if (url && !isHttpUrl(url)) return { ok: false, reason: 'invalid url: must be an http or https URL', raw }

    // 解轉址再正規化。順序不可調換：反了會用轉址網址當去重依據，
    // 同一篇文章從不同入口（不同查詢關鍵字）進來會被當成兩筆
    let canonicalUrl = ''
    if (url) {
        // 未另給之網址設定逐鍵取自身分之 keyOpt：以原網址查詢者（identity.of）用的是它，兩處不同則查不到自己（規則帳本 R15）
        const keyOpt = opt.identity?.__keyOpt || {}
        const unwrapped = opt.unwrap === false ? url : unwrapRedirectUrl(url, opt.unwrapRules || keyOpt.unwrapRules)
        canonicalUrl = normalizeUrl(unwrapped, opt.normalizeUrlOpt || keyOpt.normalizeUrlOpt)
    }

    // 數值選項之判讀集中於 util/numSetting（規則帳本 R9）：給了而無效者視同未給（K3）
    const maxText = readNum(opt.maxTextChars, 'count')
    const clamp = (s) => {
        if (!(maxText > 0) || s.length <= maxText) return s
        const cut = s.slice(0, maxText)
        const last = cut.charCodeAt(cut.length - 1)
        return last >= 0xD800 && last <= 0xDBFF ? cut.slice(0, -1) : cut // 切在代理對中間者去掉剩下之前半
    }

    const item = {
        id: '', // 由 identify 填入
        key,
        url,
        canonicalUrl,
        // 路由欄位：這個「項目」後續補抓時該由誰處理（fetcherRegistry.resolve 讀
        // target.fetcher（指名）與 target.kind）。必須原樣保留——
        // 丟掉的話，項目上寫的 fetcher:'browser' 這類指名會在正規化後遺失，
        // 「這站要用瀏覽器抓」的宣告悄悄失效，退回預設抓取器還不報錯。
        // 注意與 sourceKind 區分：sourceKind 是「列出它的那個來源」的類別（rss／grid），
        // kind 是「這個項目本身」的抓取類別；把 sourceKind 拿去做 detail 路由是語意錯誤
        //（rss 來源列出的文章不需要「rss」內文抓取器）。
        kind: text(raw.kind),
        fetcher: text(raw.fetcher),
        title: text(raw.title ?? raw.name),
        // 時間一律留字串原樣（各來源格式不一：ISO、年份、RFC822）。
        // 套件不解析成 Date——解析失敗要嘛拋錯要嘛靜默填今天，兩者都比留原字串糟。
        time: text(raw.time ?? raw.publishedAt ?? raw.pubDate ?? raw.date),
        author: text(raw.author ?? raw.from),
        lang: text(raw.lang ?? src.lang),
        summary: clamp(text(raw.summary ?? raw.description)),
        // text＝來源自帶的內文（RSS 內嵌全文、論文摘要）。有它就可能不必再補抓網頁。
        text: clamp(text(raw.text ?? raw.content)),
        sourceId: text(src.id),
        sourceName: text(src.name ?? raw.from),
        sourceKind: text(src.kind),
        fetcherId: text(src.fetcherId),
        // 抓取器自訂欄位：套件不解讀也不驗證，原樣帶給呼叫端
        extra: raw.extra && typeof raw.extra === 'object' ? raw.extra : {},
    }

    return { ok: true, item }
}

/**
 * 正規化一批原始項目：逐項檢查 → 批內去重 → 上限截斷。
 *
 * 【批內去重的必要性】同一來源一次回應內就可能有重複（不同查詢關鍵字命中同篇），
 *   不先去重會讓後續的「已抓過」判定被同批內的前一筆自己擋掉，統計上看起來像
 *   「重複很多」，實際是自己撞自己。
 * 【為何用 identity 的自然鍵去重】必須與檢測層用同一份身分定義，否則兩層擋掉的
 *   不是同一批。未給 identity（無去重需求）時才退回預設欄位順序。
 * 【為何截斷在去重之後】先截斷會讓額度被重複項目佔掉，取到的獨立項目變少。
 * 【為何逐項判定而非整批拒絕】單一項目缺識別只代表那一項不可用，整批拒絕會讓
 *   同來源其他正常項目一起消失。壞項目進 invalid 並帶原因回報，由呼叫端決定
 *   要記警告還是忽略——但一定看得見，不靜默丟棄。欄位之值轉不出文字者（如 XML 解析器產出之
 *   無原型物件）同樣只影響該項，原因為固定字樣「項目欄位無法轉為文字」。
 *   元素不是物件者（如解析一筆失敗而回 null）亦同；URL 實例取其網址，照常受理。
 * 【元素為 Promise 則整批拋錯】它不是某一筆資料之問題，而是抓取器寫錯（如非同步之 map 漏了 Promise.all），每一筆都會如此，與回傳非陣列同類。
 *
 * @param {any} rawItems 抓取函數的回傳值（必須是陣列，元素不得為 Promise）
 * @param {object} [opt] 同 normalizeItem，另加 maxItems（批次上限，非負整數，數字字串亦收；0、未給或無效者視同未給＝不截斷）
 * @returns {{items:Array, invalid:Array<{reason:string, raw:any}>, dupInBatch:number}}
 * @throws {TypeError} 回傳值非陣列——這是抓取器實作錯誤，不可當成「這次沒抓到」
 * @throws {ContractError} 有元素為 Promise（訊息 invalid rawItems[<索引>]: must not be a Promise）、normalizeUrlOpt.dropParams 無效，
 *   或 identity 之自訂 identityOf、keyOf 回傳不是鍵之值時拋出（設定寫錯，每一項都會如此）
 * @throws {TypeError} opt.source 之 id、name、kind、lang 或 opt.fetcherId 無法轉為文字時拋出原錯誤（來源設定寫錯）
 */
export function normalizeItems(rawItems, opt = {}) {
    if (opt === null) opt = {} // null 視同未給(規格 V4;原洩內部 TypeError)
    if (!Array.isArray(rawItems)) {
        muteReject(rawItems)
        throw new TypeError(`抓取器[${opt.fetcherId || '?'}] 必須回傳陣列，實得 ${rawItems === null ? 'null' : typeof rawItems}`)
    }
    assertNoPromise(rawItems, 'rawItems')
    const src = sourceTexts(opt)
    const items = []
    const invalid = []
    const seen = new Set()
    let dupInBatch = 0

    const dedupKeyOf = opt.identity
        ? (it) => opt.identity.naturalKeyOf(it)
        : (it) => it.key || it.canonicalUrl || it.url

    for (const raw of rawItems) {
        let r
        try {
            r = convertItem(raw, opt, src)
        }
        catch (e) {
            if (e instanceof ContractError) throw e
            r = { ok: false, reason: '項目欄位無法轉為文字', raw }
        }
        if (r.ok && opt.identity) r = identify(r.item, raw, opt.identity)
        if (!r.ok) {
            invalid.push({ reason: r.reason, raw: r.raw }); continue
        }
        const k = dedupKeyOf(r.item)
        if (seen.has(k)) {
            dupInBatch++; continue
        }
        seen.add(k)
        items.push(r.item)
    }

    const maxItems = readNum(opt.maxItems, 'count')
    return { items: maxItems ? items.slice(0, maxItems) : items, invalid, dupInBatch }
}

/**
 * 正規化「補抓內文」抓取器的回傳值。
 *
 * 允許兩種寫法：{ ok:true, text } 與 { status:'success', content }
 * ——後者相容 w-fetch-web 這類既有抓取工具的回傳形狀，接入時不必再包一層轉換。
 *
 * 【兩種產物：text 或 links】detail 抓取不一定產出正文——彙整型貼文（每週精選
 *   這類文章清單頁）本身不是重點，它列出的外部文章連結才是，丟掉連結等於這篇的
 *   全部價值歸零。故契約承認 links 為一對多產物：{ ok:true, links:[{url, text}] }，
 *   正文可為空。成功的判準是「有實質產物」：正文達門檻，或至少一條合法連結。
 *   連結逐條檢查（url 必須是 http(s)，text 供作轉錄後的標題素材），壞連結靜默剔除
 *   ——它們是頁面雜訊（分享按鈕、mailto），不是抓取器實作錯誤。
 *   links 之任一元素為 Promise 則是實作錯誤（漏了 Promise.all）：該篇判為 bad-return，否則連結悄悄消失而仍回成功。
 *
 * 【extra 在所有路徑都保留】失敗時的 extra 常帶診斷資訊（HTTP 狀態碼、擋牆類型），
 *   丟掉會讓呼叫端的退路邏輯（該重試還是標 dead）無從判斷。
 *
 * @param {any} raw
 * @param {{minTextChars:number, fetcherId:string}} [opt]
 *   minTextChars 為非負整數（數字字串亦收），未給或無效時門檻為 1——「成功但空正文且無連結」對補抓內文而言沒有意義，
 *   若預設 0 會讓 {ok:true} 空手而回也判成功，呼叫端據此把空字串寫進資料庫。
 * @returns {{ok:boolean, text:string, title:string, links:Array<{url:string,text:string}>,
 *   contentLength:number, reason:string, message:string, extra:object}}
 */
export function normalizeContent(raw, opt = {}) {
    if (opt === null) opt = {} // null 視同未給(規格 V4;原洩內部 TypeError)
    if (!raw || typeof raw !== 'object') {
        return { ok: false, text: '', title: '', links: [], contentLength: 0, reason: 'bad-return', message: `抓取器[${opt.fetcherId || '?'}] 回傳非物件`, extra: {} }
    }

    const extra = raw.extra && typeof raw.extra === 'object' ? raw.extra : {}
    const rawLinks = Array.isArray(raw.links) ? raw.links : []
    if (rawLinks.some((l) => isThenable(l))) {
        rawLinks.forEach((l) => muteReject(l))
        return { ok: false, text: '', title: '', links: [], contentLength: 0, reason: 'bad-return', message: 'links 含 Promise（漏寫 await 或 Promise.all）', extra }
    }

    const ok = raw.ok === true || raw.status === 'success'
    const text = str(raw.text ?? raw.content)
    const title = str(raw.title)
    const links = rawLinks
        .map((l) => ({ url: str(l?.url), text: str(l?.text ?? l?.title) }))
        .filter((l) => isHttpUrl(l.url))

    if (!ok) {
        return {
            ok: false,
            text: '',
            title,
            links: [],
            contentLength: 0,
            reason: str(raw.reason) || 'fetch-error',
            message: str(raw.message),
            extra,
        }
    }
    // 抓回 200 但正文只剩導覽列殘骸，是反爬蟲空殼頁的典型樣態；
    // 判為失敗才能觸發呼叫端的退路（改用 feed 內文／換抓取器／記重試次數）。
    // 有連結產物時不受此門檻約束（彙整貼文的正文本來就無關緊要）。
    const minChars = readNum(opt.minTextChars, 'count', 1)
    if (text.length < minChars && links.length === 0) {
        return { ok: false, text, title, links: [], contentLength: text.length, reason: 'too-short', message: `正文 ${text.length} 字，低於門檻 ${minChars}，且無連結產物`, extra }
    }
    return { ok: true, text, title, links, contentLength: text.length, reason: '', message: '', extra }
}

export default { normalizeItem, normalizeItems, normalizeContent }
