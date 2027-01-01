// executionLock.mjs — 單例執行鎖，避免排程重疊（definePipeline 之 spec.lock 的可選預設實作；自執行殼 core/lock.mjs 移入，行為與契約不變）
//
// 【陳舊鎖】前次執行被強制中止（TerminateProcess／當機）時 finally 不會執行，鎖檔殘留。
//   故鎖檔記 pid 與時間：該 pid 已不存在、或持有超過陳舊期限即視為殘留可接管——否則一次崩潰就會讓排程永久停擺。
//
// 【陳舊期限由持鎖者宣告】鎖檔另記持鎖者自己的 staleMs(它預期最長會跑多久),判定一律以此為準:
//   若以「取鎖者」的 staleMs 判定,長時執行(宣告數百分鐘)與每小時輪次(宣告 65 分)共用一把鎖時,
//   每小時輪次於 65 分後即接管仍在跑的長時執行,兩條管線同時寫同一個資料庫。
//   鎖檔無宣告值、或宣告值不合理(非正整數或逾 7 天)時退回取鎖者之值。
//
// 【同一行程也互斥】若 `pid === 本行程` 一律放行,同一行程內兩個呼叫者(如並行之兩次 run())皆取得、兩條管線都跑。
//   故鎖檔記 nonce、行程內登記表記「本行程現持有者」:
//   pid 為本行程且 nonce 在表內＝本行程持有中(拒絕);pid 為本行程但 nonce 不在表內＝前一個同 pid 行程之殘留(可接管)。
//   登記表為模組級:同一行程內取用同一把鎖者須用同一份本模組(兩份實作各有自己的登記表,混用會互判殘留而接管)。
//
// 【原子建立】「讀 → 判 → 寫」三步非原子,多行程同一時刻取鎖可多人同時取得。
//   故以 'wx'(O_CREAT|O_EXCL)建立;已存在時才判定,可接管者刪除後再以 'wx' 取一次。
//   建立與寫入內容之間有極短空檔,期間他人讀到的是空檔:新建之空檔(2 秒內)視為持有,逾時仍空才當壞檔。
//
// 【只釋放自己的鎖】release 以 nonce 確認鎖檔仍是自己寫入的那一份才刪除:本實例若跑過陳舊期限而被接管,
//   無條件刪除會把接管者的鎖一併刪掉,第三個實例即可與接管者並行。
//
// 【釋放失敗要讓呼叫端知道】release 不拋錯而回傳 { ok, message }:釋放常寫在 finally,拋錯會蓋掉原錯誤;
//   但鎖檔沒刪掉時他行程會一直被擋,故以 ok:false 與系統錯誤碼告知。
//
// 【系統錯誤與「另一輪正在跑」要分得出】鎖檔被防毒、備份等短暫占用時建立、讀取與刪除(含清除殘留之鎖檔)皆可能失敗,先同步重試數次;
//   仍失敗而判為占用者另帶 code(系統錯誤碼):前者要人處理,後者是排程重疊之常態。
//
// 【已知限制】
//   ①pid 重用:持鎖者崩潰而其 pid 被其他長命行程取得時,存活探測誤判為仍在跑,最壞阻擋至持鎖者宣告之期限
//     (Windows 上 pid 重用頻繁;長時執行之宣告期限即最長阻擋時間)。被擋之輪次於日誌記「略過本輪」,外部監控可據以揭露。
//     根治須改用 OS 於行程結束時自動釋放之鎖(具名管道、flock),其 API 為非同步,本件未採用。
//   ②兩個行程同時接管同一把殘留或陳舊之鎖時,後刪者可能刪到先取得者剛建立之鎖,兩者皆得 ok:true;需「崩潰殘留＋同一毫秒級窗口」同時發生。
//     鎖被正常釋放者不在此列:判定當下已無鎖檔時不刪檔,直接重新建立。
//   ③休眠喚醒後牆鐘前跳,存活之持鎖者可能被判陳舊;時鐘回撥(鎖時刻在未來)則視為持有並標 clockSkew。
//   ④鎖只涵蓋管線各段:w-data-pipeline 於 runPipeline 回傳前即釋放(有逾時而未落定之階段者,保留至其落定),
//     其後之執行摘要與收尾鉤子不在鎖內;inspectLock 回 none 不代表該行程已不再使用資料庫。
//   ⑤鎖檔存在而讀不到(占用、權限)時一律視為持有,不接管:無從得知持鎖者是否仍在執行。長期讀不到者,以及判為殘留而一直刪不掉者
//     (如權限設錯、他程式一直開著鎖檔),後續各輪皆略過,須依系統錯誤碼(說明文字與結果之 code)人工排除。
//   ⑥本行程取得而未釋放之鎖被他行程以逾期接管後,本行程仍不可再取得(即使接管者已釋放、鎖檔已不存在):本行程之工作可能還在執行。
//     此時人工刪除鎖檔無效,須由原取得者呼叫 release 或重啟該行程。
//
// 【與 w-data-pipeline 的 lock 介面相容】acquireLock 回傳 { ok, message, release }，可直接作為 definePipeline 的 spec.lock。

import fs from 'fs'
import path from 'path'
import cint from 'wsemi/src/cint.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import ispint from 'wsemi/src/ispint.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import delay from 'wsemi/src/delay.mjs'
import isPidAlive from 'wsemi/src/isPidAlive.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import fsRealPath from 'wsemi/src/fsRealPath.mjs'
import foldFileName from 'wsemi/src/foldFileName.mjs'
import { defNum } from '../util/numSetting.mjs'


//持鎖者宣告值之上限:超過者視為不合理(誤設單位等),退回取鎖者之值,免得一次誤設造成長期阻擋
const MAX_DECLARED_STALE_MS = 7 * 24 * 3600000

//空鎖檔之寬限:'wx' 建立與寫入內容之間的空檔,此時間內之空檔視為持有中
const EMPTY_GRACE_MS = 2000

//短暫占用之系統錯誤碼(防毒、備份、索引等開著檔案時),重試即可能成功
const BUSY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])
const isBusy = (e) => BUSY_CODES.has(e?.code)

//同步重試之次數與間隔:取鎖與判定之每一步(建立、讀取、清除殘留)至多 3 次、每次等 25 毫秒,釋放至多 5 次、每次等 40 毫秒;
//系統計時較粗或整機忙碌時,實際等待會略長
const RETRY_TAKE = { times: 3, waitMs: 25 }
const RETRY_RELEASE = { times: 5, waitMs: 40 }

//本行程現持有之鎖:正規化路徑 → nonce(同一行程內之互斥依據)
const HELD = new Map()


/**
 * 鎖檔路徑之正規化鍵:所在資料夾之實際位置(解開目錄連結)接上檔名;Windows 不分大小寫。
 * 鎖檔已不存在時只能靠此鍵認出是同一把;鎖檔仍在者另以 nonce 判定(見 judgeLock),不依賴路徑寫法。
 * 整串轉小寫不可用:希臘字母 Σ 依其在字串中之位置轉成不同之小寫,同一檔會得到兩個鍵
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @returns {String} 回傳正規化鍵
 */
function keyOf(file) {
    const fd = path.dirname(file)
    const p = path.join(fsRealPath(fd) ?? path.resolve(fd), path.basename(file))
    return process.platform === 'win32' ? foldFileName(p) : p
}


/**
 * 取鎖者之 opt: 未給(undefined、null)視為 {}; 非一般物件即拒絕(規格〈輸入參數之檢測機制〉§4: 讀 K3 例外之鍵之函數拒非一般物件之 opt)
 *
 * @param {*} opt 輸入設定物件
 * @returns {Object} 回傳設定物件
 * @throws {Error} opt 非一般物件時拋出 'invalid opt: must be a readable object'
 */
function optOf(opt) {
    if (opt === undefined || opt === null) {
        return {}
    }
    if (!isPlainObj(opt)) {
        throw new Error('invalid opt: must be a readable object')
    }
    return opt
}


/**
 * 取鎖者之 staleMs(未給取預設 3600000; 數值設定之判讀集中於 util/numSetting，規則帳本 R9)
 * why 給了而無效即拒絕而不改用預設: staleMs 決定何時判他人之鎖為陳舊而接管並刪除其鎖檔(規格〈輸入參數之檢測機制〉§11 之心跳失效判定, K3 例外);
 * 改用預設會在使用端欲延長而寫錯時(如 '2h')以較短之期限接管仍在執行之他人, 使兩條管線同時寫同一份資料
 *
 * @param {Object} opt 輸入設定物件(已經 optOf)
 * @returns {Integer} 回傳毫秒數
 * @throws {Error} 給了而無效時拋出 'invalid opt.staleMs: must be a positive integer (milliseconds)'
 */
function callerStaleOf(opt) {
    return defNum(opt.staleMs, 'staleMs', 'opt.staleMs', undefined, Error)
}


/**
 * 同步執行檔案操作,失敗而符合條件者短暫等待後重試;重試用完仍失敗則拋出最後之錯誤。
 * 取鎖與釋放為同步介面(釋放常寫在 finally),故等待亦為同步,期間本行程不處理其他事
 *
 * @param {Function} fn 輸入檔案操作函數
 * @param {{times:Integer, waitMs:Integer}} plan 輸入重試次數與每次間隔毫秒數
 * @param {Function} canRetry 輸入判斷錯誤是否可重試之函數
 * @returns {*} 回傳 fn 之回傳值
 */
function retrySync(fn, plan, canRetry) {
    for (let i = 0; ; i++) {
        try {
            return fn()
        }
        catch (e) {
            if (i >= plan.times || !canRetry(e)) throw e
            delay(plan.waitMs, { useSync: true })
        }
    }
}


/**
 * 鎖檔是否確定不存在;無法判定者(查詢亦失敗)視為存在
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @returns {Boolean} 回傳是否確定不存在布林值
 */
function isAbsent(file) {
    try {
        fs.statSync(file)
        return false
    }
    catch (e) {
        return e.code === 'ENOENT'
    }
}


/**
 * 查詢鎖之狀態(唯讀,不取得、不修改);acquireLock 之判準即此函數,安裝方工具亦以此查詢「是否有行程持鎖在跑」
 *
 * 狀態:none(無鎖檔)、corrupt(壞檔或逾寬限仍空)、dead(持鎖行程已不存在,或為本行程 pid 之前世殘留)、
 * stale(持鎖行程存活但已持有超過陳舊期限)、held(持鎖行程存活且未逾期,含建立中之空檔、與鎖檔存在而讀不到者)、self(本行程現持有)。
 * none／corrupt／dead／stale 皆可接管;held／self 不可。陳舊期限以持鎖者宣告之值為準,無宣告值或不合理之值退回 opt.staleMs。
 * 鎖檔讀取失敗時同步重試至多 3 次(每次等 25 毫秒)才下結論
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @param {Object} [opt={}] 輸入設定物件;未給(undefined、null)視為 {},給了而非一般物件(陣列、類別實例、Map、字串等)即拋錯
 * @param {Integer} [opt.staleMs=3600000] 輸入持鎖者未宣告陳舊期限時所用之毫秒數正整數(數字字串亦收;給了而非正整數即拋錯)
 * @returns {Object} 回傳 { state, pid, at, ageMs, staleMs, staleMsFrom:'holder'|'caller', alive, clockSkew, self }；
 *   無鎖檔時 pid／at／ageMs／alive 為 null；clockSkew 為 true 表示鎖時刻在未來(時鐘回撥),此時 ageMs 以 0 計；
 *   鎖檔存在而讀不到時 state 為 'held'、pid／at 為 null,另帶 readError(系統錯誤碼字串,如 'EBUSY';其他情形無此欄)
 * @throws {Error} file 非有效路徑字串(空字串、純空白、含純空白之段、含 NUL 者亦同),或 opt、opt.staleMs 給了而無效時拋出
 *   (訊息 invalid opt: must be a readable object、invalid opt.staleMs: must be a positive integer (milliseconds))
 * @example
 * need test in nodejs.
 *
 * let s = inspectLock('./tmp/run.lock', { staleMs: 3600000 })
 * console.log(s.state)
 * // => 'none'
 */
export function inspectLock(file, opt = {}) {

    //check(路徑之判定取 wsemi chkPath：非空字串、不含 NUL、非純空白且無純空白之段;訊息為 R5 既定字面值，不改)
    if (chkPath(file, 'file', { nonBlank: true }) !== '') {
        throw new Error('inspectLock 需要 file（鎖檔路徑字串）')
    }
    const staleMs = callerStaleOf(optOf(opt))

    let got = null
    try {
        got = retrySync(() => readLock(file), RETRY_TAKE, () => true)
    }
    catch (e) {
        // 讀不到(EBUSY、EPERM、EACCES、EMFILE 等)不等於壞檔:鎖檔在而內容不明,一律視為他人持有。
        // 若當成壞檔即可接管,會刪掉仍在執行者之鎖,兩條管線同時跑
        return { ...unknownState(staleMs), state: 'held', readError: e.code || 'UNKNOWN' }
    }
    return judgeLock(got, staleMs)
}


/**
 * 判定結果之初值:無鎖檔時即為此
 *
 * @param {Integer} staleMs 輸入取鎖者之陳舊期限毫秒數
 * @returns {Object} 回傳 inspectLock 之回傳物件,state 為 'none'
 */
function unknownState(staleMs) {
    return { state: 'none', pid: null, at: null, ageMs: null, staleMs, staleMsFrom: 'caller', alive: null, clockSkew: false, self: false }
}


/**
 * 讀取鎖檔一次(不重試;重試由呼叫端包住,使取鎖之同一步驟只有一份重試次數)
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @returns {Object|null} 回傳 { st, txt };鎖檔不存在回 null
 * @throws {Error} 其他讀取失敗時拋出原系統錯誤
 */
function readLock(file) {
    try {
        const st = fs.statSync(file)
        return { st, txt: fs.readFileSync(file, 'utf8') }
    }
    catch (e) {
        if (e.code === 'ENOENT') return null
        throw e
    }
}


/**
 * 由讀得之鎖檔內容判定鎖之狀態(不讀檔);判準見 inspectLock
 *
 * @param {Object|null} got 輸入 readLock 之產出
 * @param {Integer} staleMs 輸入取鎖者之陳舊期限毫秒數
 * @returns {Object} 回傳 inspectLock 之回傳物件
 */
function judgeLock(got, staleMs) {
    const base = unknownState(staleMs)
    if (got === null) return base
    const { st, txt } = got
    if (!txt.trim()) {
        // 'wx' 建立與寫入之間的空檔:新建者視為持有中,逾寬限仍空才是壞檔
        return { ...base, state: Date.now() - st.mtimeMs < EMPTY_GRACE_MS ? 'held' : 'corrupt' }
    }
    let tok = null
    try {
        tok = JSON.parse(txt)
    }
    catch {
        tok = null
    }
    if (!isobj(tok) || !Number.isInteger(tok.pid) || tok.pid <= 0) return { ...base, state: 'corrupt' }

    const declared = ispint(tok.staleMs) && tok.staleMs <= MAX_DECLARED_STALE_MS ? cint(tok.staleMs) : null
    const at = Number.isFinite(tok.at) ? tok.at : 0
    let ageMs = Date.now() - at
    const clockSkew = ageMs < 0
    if (clockSkew) ageMs = 0
    const info = { ...base, pid: tok.pid, at, ageMs, staleMs: declared ?? base.staleMs, staleMsFrom: declared ? 'holder' : 'caller', clockSkew }

    // 本行程之 pid:nonce 在登記表內＝本行程持有中;否則為前一個同 pid 行程之殘留(pid 重用或未釋放即結束)
    if (tok.pid === process.pid) {
        const self = isestr(tok.nonce) && [...HELD.values()].includes(tok.nonce)
        return self ? { ...info, state: 'self', alive: true, self: true } : { ...info, state: 'dead', alive: false }
    }
    const alive = isPidAlive(tok.pid) // 無法判定(無權限、他種錯誤)一律視為存活:不把他行程之鎖誤判為殘留而搶走
    if (!alive) return { ...info, state: 'dead', alive }
    if (ageMs >= info.staleMs) return { ...info, state: 'stale', alive }
    return { ...info, state: 'held', alive }
}


/**
 * 取鎖失敗之說明文字(前綴「另一個執行中（pid X」為既有契約,日誌與測試據此比對)
 *
 * @param {Object} s 輸入 inspectLock 之產出
 * @returns {String} 回傳說明文字
 */
function busyMessage(s) {
    if (s.readError) return `另一個執行中（無法讀取鎖檔，系統錯誤碼 ${s.readError}）`
    if (s.pid === null) return '另一個執行中（鎖檔建立中）'
    const stale = `${Math.round(s.staleMs / 60000)} 分${s.staleMsFrom === 'holder' ? '（持鎖者宣告）' : ''}`
    return `另一個執行中（pid ${s.pid}，已執行 ${(s.ageMs / 1000).toFixed(0)}s，陳舊期限 ${stale}${s.clockSkew ? '，鎖時刻在未來（時鐘回撥）' : ''}）`
}


/**
 * 本行程已持有此鎖之說明文字(既有契約,測試據此比對)
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @returns {String} 回傳說明文字
 */
function selfMessage(file) {
    return `本行程已持有此鎖（${file}）：同一行程內不可重複取得`
}


/**
 * 產生一把鎖之釋放函數(契約見 acquireLock 之 JSDoc〈release〉)
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @param {String} key 輸入鎖檔之正規化鍵
 * @param {String} nonce 輸入本次取鎖之識別字串
 * @returns {Function} 回傳釋放函數,呼叫後回傳 { ok, message }
 */
function releaserOf(file, key, nonce) {
    const fp = fsGetAbsPath(file) // 釋放在取鎖之後才執行，其間工作目錄可能已切換；訊息仍用原字串
    let called = false
    return () => {
        if (called) return { ok: true, message: '' }
        called = true
        HELD.delete(key) // 未釋放者他人不可取得(見 acquireLock),故此登記必為本次之 nonce
        try {
            retrySync(() => {
                const cur = JSON.parse(fs.readFileSync(fp, 'utf8'))
                if (cur?.nonce === nonce) fs.unlinkSync(fp) // 已被他實例接管(nonce 不同)即不動
            }, RETRY_RELEASE, isBusy)
        }
        catch (e) {
            // 鎖檔已不存在、內容不是有效 JSON(壞檔):皆已非自己之鎖,視為已釋放
            if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) {
                // 錯誤碼在路徑之前:日誌會截斷過長之訊息,路徑很長時仍須看得到原因
                return { ok: false, message: `鎖檔未能刪除（系統錯誤碼 ${e.code || 'UNKNOWN'}，${file}）` }
            }
        }
        return { ok: true, message: '' }
    }
}


/**
 * 清除本次剛建立而寫不進內容之鎖檔;不拋錯(呼叫端隨後拋出寫入之原錯誤),清不掉者逾空檔之寬限即可被接管
 *
 * 空檔沒有 nonce 可核對,故比對檔案識別(dev、ino):路徑上之檔與 fd 為同一檔者才刪,已換成他人之鎖檔、或取不到識別(ino 為 0)者不動。
 * 須於關檔之前呼叫:檔案開著時其識別不會被新建之檔重用
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @param {Integer} fd 輸入本次建立鎖檔所得、尚未關閉之檔案描述子
 */
function dropCreated(file, fd) {
    try {
        retrySync(() => {
            const own = fs.fstatSync(fd, { bigint: true })
            const cur = fs.lstatSync(file, { bigint: true })
            if (own.ino !== 0n && own.ino === cur.ino && own.dev === cur.dev) fs.unlinkSync(file)
        }, RETRY_RELEASE, isBusy)
    }
    catch { /* 見上:不蓋過原錯誤 */ }
}


/**
 * 將持鎖內容寫入剛建立之鎖檔並關檔;失敗者清除該鎖檔後拋出原錯誤,不使下一次取鎖被自己留下之檔擋住
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @param {String} key 輸入鎖檔之正規化鍵
 * @param {Integer} fd 輸入本次建立鎖檔所得之檔案描述子
 * @param {Object} token 輸入持鎖內容 { pid, at, staleMs, nonce }
 */
function writeToken(file, key, fd, token) {
    try {
        fs.writeSync(fd, JSON.stringify(token))
    }
    catch (e) {
        dropCreated(file, fd)
        try {
            fs.closeSync(fd)
        }
        catch { /* 不蓋過寫入之原錯誤 */ }
        throw e
    }
    try {
        fs.closeSync(fd)
    }
    catch (e) {
        releaserOf(file, key, token.nonce)() // 內容可能已寫入:依 nonce 核對為自己寫入者才刪(不拋錯)
        throw e
    }
}


/**
 * 取得單例執行鎖
 *
 * 本行程已取得而未釋放者一律回傳 ok:false(不看鎖檔是否還在)。其餘以 'wx' 原子建立鎖檔;已存在時以 inspectLock 判定:
 * 可接管者(corrupt／dead／stale)刪除後再建立一次,判定當下已無鎖檔(none)者不刪檔而直接再建立一次,持有中(held)者回傳 ok:false 與說明。
 * 鎖檔記 { pid, at, staleMs, nonce }——staleMs 為本次宣告之陳舊期限,他人判定時以它為準
 *
 * 【系統錯誤】建立鎖檔得 EPERM、EBUSY、EACCES 者同步重試至多 3 次(每次等 25 毫秒);仍失敗而鎖檔存在或無法判定者視為占用,
 * 確定不存在者(資料夾不可寫)拋出原錯誤。讀取已存在之鎖檔與刪除可接管者為同一步驟,共用一份 3 次之重試:讀取失敗、刪除得此三種錯誤者
 * 皆等候後重新讀取並判定,仍讀不到或刪不掉即判為占用;刪除時已不存在(ENOENT)者為已被他人移除,照常再建立一次;刪除之其他錯誤拋出。
 * 因系統錯誤而判為占用者之結果另帶 code。一次取鎖至多四個步驟(建立、清除殘留、再建立、再判定),各步之重試如上,
 * 等候期間本行程不處理其他事;建立後寫入或關檔失敗而清除該鎖檔時被占用者,同步重試至多 5 次(每次等 40 毫秒)
 *
 * 【release】只刪除自己寫入的那一份鎖檔(被接管後不誤刪他人之鎖),回傳 { ok, message } 而不拋錯:已刪除、鎖檔已不存在、
 * 已非自己之鎖或為壞檔者 ok 為 true;被占用者同步重試至多 5 次(每次等 40 毫秒)仍刪不掉,或遇其他系統錯誤者 ok 為 false 且 message 帶系統錯誤碼。
 * 不論成敗皆清除本行程之持有登記,故占用解除後本行程下次取鎖可接管該殘留鎖檔(仍被占用者取鎖得 ok 為 false 並帶 code),
 * 他行程則須等本行程結束或逾 staleMs;
 * 重複呼叫者第 2 次起不動檔案,ok 為 true
 *
 * @param {String} file 輸入鎖檔路徑字串，父目錄不存在時自動建立
 * @param {Object} [opt={}] 輸入設定物件;未給(undefined、null)視為 {},給了而非一般物件(陣列、類別實例、Map、字串等)即拋錯,不建鎖檔
 * @param {Integer} [opt.staleMs=3600000] 輸入陳舊期限毫秒數正整數(數字字串亦收;給了而非正整數即拋錯,不建鎖檔;本次持鎖之宣告值；判定他人無宣告值之鎖檔時亦以此為準)，預設3600000(1小時)
 * @returns {Object} 回傳結果物件，取得時為 { ok:true, message:'', release:Function }，被占用時為 { ok:false, message:String }，
 *   因系統錯誤(鎖檔無法建立或讀取,或殘留之鎖檔無法刪除)而判為占用時為 { ok:false, message:String, code:String }，code 為系統錯誤碼(如 'EBUSY')
 * @throws {Error} file 非有效路徑字串(空字串、純空白、含純空白之段、含 NUL 者亦同),或 opt、opt.staleMs 給了而無效時拋出
 *   (訊息 invalid opt: must be a readable object、invalid opt.staleMs: must be a positive integer (milliseconds));
 *   資料夾無法寫入等致鎖檔無法建立且確定不存在時,刪除殘留之鎖檔得占用與權限以外之錯誤(如 EIO)時,
 *   或鎖檔建立後寫不進內容(如磁碟已滿)時,拋出原系統錯誤;末者先清除本次所建之鎖檔,故不會擋住下一次取鎖
 * @example
 * need test in nodejs.
 *
 * let lock = acquireLock('./tmp/run.lock', { staleMs: 3600000 })
 * if (lock.ok) {
 *     try {
 *         //執行任務
 *     }
 *     finally {
 *         lock.release()
 *     }
 * }
 * else {
 *     console.log(lock.message)
 *     // => 另一個執行中（pid 1234，已執行 12s，陳舊期限 60 分（持鎖者宣告））
 * }
 *
 * //作為 definePipeline 之 spec.lock（回傳 { ok, message, release }，介面相容）
 * let p = definePipeline({ name: 'job', stages, lock: () => acquireLock('./tmp/job.lock', { staleMs: 3600000 }) })
 */
export function acquireLock(file, opt = {}) {

    //check(路徑之判定取 wsemi chkPath：非空字串、不含 NUL、非純空白且無純空白之段;訊息為 R5 既定字面值，不改)
    if (chkPath(file, 'file', { nonBlank: true }) !== '') {
        throw new Error('acquireLock 需要 file（鎖檔路徑字串）')
    }
    opt = optOf(opt)

    const staleMs = callerStaleOf(opt)
    const key = keyOf(file)
    // 登記優先於鎖檔:本行程之鎖逾期而被他行程接管並釋放後鎖檔已不存在,但本行程之工作可能仍在執行
    if (HELD.has(key)) return { ok: false, message: selfMessage(file) }
    fsCreateFolder(path.dirname(file))

    // 至多兩次:第一次建立失敗且可接管者清除後再試一次;不迴圈(兩個行程同時接管同一把殘留或陳舊之鎖時可能都取得,見已知限制②)
    for (let round = 0; round < 2; round++) {
        const token = { pid: process.pid, at: Date.now(), staleMs, nonce: `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` }
        let fd = null
        try {
            fd = retrySync(() => fs.openSync(file, 'wx'), RETRY_TAKE, isBusy)
        }
        catch (e) {
            if (e.code !== 'EEXIST') {
                // 鎖檔確定不存在而仍建不出來(資料夾不可寫)是故障,不可當成正常略過
                if (!isBusy(e) || isAbsent(file)) throw e
                return { ok: false, message: `另一個執行中（無法建立鎖檔，系統錯誤碼 ${e.code}）`, code: e.code }
            }
        }
        if (fd !== null) {
            writeToken(file, key, fd, token)
            HELD.set(key, token.nonce)
            return { ok: true, message: '', release: releaserOf(file, key, token.nonce) }
        }
        let reading = true // 最後一次失敗於讀取(true)或刪除(false)
        try {
            // 讀取、判定與刪除同在一份重試之內:等待期間他行程可能已清除殘留並取得鎖,沿用先前之判定會刪掉它的鎖檔;
            // 讀取不另自帶重試,否則每次刪除失敗後都再等一輪,最久可達此步驟上限之數倍
            const s = retrySync(() => {
                reading = true
                const got = readLock(file)
                reading = false
                const cur = judgeLock(got, staleMs)
                // corrupt／dead／stale 清除後再以 'wx' 建立一次;none 者不刪:持鎖者剛正常釋放,此刻若有鎖檔必為他人新建
                if (round === 0 && ['corrupt', 'dead', 'stale'].includes(cur.state)) fs.unlinkSync(file)
                return cur
            }, RETRY_TAKE, (e) => reading || isBusy(e))
            if (s.state === 'self') return { ok: false, message: selfMessage(file) } // 以另一種路徑寫法(如指向鎖檔之連結)取本行程持有之鎖
            if (s.state === 'held') return { ok: false, message: busyMessage(s) }
        }
        catch (e) {
            if (reading) {
                const code = e.code || 'UNKNOWN'
                return { ok: false, message: busyMessage({ readError: code }), code }
            }
            // 一直被占用者與讀不到、建不出來者同樣處置:拋錯會使管道記為取鎖失敗(本輪算失敗),而占用解除即可恢復
            if (isBusy(e)) return { ok: false, message: `另一個執行中（無法刪除殘留之鎖檔，系統錯誤碼 ${e.code}）`, code: e.code }
            if (e.code !== 'ENOENT') throw e // ENOENT:已被他人移除,照常再建立一次
        }
    }
    return { ok: false, message: '另一個執行中（鎖檔於清除後即被他實例取得）' }
}


export default acquireLock
