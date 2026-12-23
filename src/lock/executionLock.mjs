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
// 【已知限制】
//   ①pid 重用:持鎖者崩潰而其 pid 被其他長命行程取得時,存活探測誤判為仍在跑,最壞阻擋至持鎖者宣告之期限
//     (Windows 上 pid 重用頻繁;長時執行之宣告期限即最長阻擋時間)。被擋之輪次於日誌記「略過本輪」,外部監控可據以揭露。
//     根治須改用 OS 於行程結束時自動釋放之鎖(具名管道、flock),其 API 為非同步,本件未採用。
//   ②兩個取鎖者同時判定同一把陳舊鎖時,後刪者可能刪到先取得者剛建立之鎖;需「崩潰殘留＋同一毫秒級窗口」同時發生。
//   ③休眠喚醒後牆鐘前跳,存活之持鎖者可能被判陳舊;時鐘回撥(鎖時刻在未來)則視為持有並標 clockSkew。
//   ④鎖只涵蓋管線各段:w-data-pipeline 於 runPipeline 回傳前即釋放,其後之執行摘要與收尾鉤子不在鎖內;
//     inspectLock 回 none 不代表該行程已不再使用資料庫。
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
import isPidAlive from 'wsemi/src/isPidAlive.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import { defNum } from '../util/numSetting.mjs'


//持鎖者宣告值之上限:超過者視為不合理(誤設單位等),退回取鎖者之值,免得一次誤設造成長期阻擋
const MAX_DECLARED_STALE_MS = 7 * 24 * 3600000

//空鎖檔之寬限:'wx' 建立與寫入內容之間的空檔,此時間內之空檔視為持有中
const EMPTY_GRACE_MS = 2000

//本行程現持有之鎖:正規化路徑 → nonce(同一行程內之互斥依據)
const HELD = new Map()


/**
 * 鎖檔路徑之正規化鍵(絕對路徑;Windows 不分大小寫)
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @returns {String} 回傳正規化鍵
 */
function keyOf(file) {
    const p = path.resolve(file)
    return process.platform === 'win32' ? p.toLowerCase() : p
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
 * 查詢鎖之狀態(唯讀,不取得、不修改);acquireLock 之判準即此函數,安裝方工具亦以此查詢「是否有行程持鎖在跑」
 *
 * 狀態:none(無鎖檔)、corrupt(壞檔或逾寬限仍空)、dead(持鎖行程已不存在,或為本行程 pid 之前世殘留)、
 * stale(持鎖行程存活但已持有超過陳舊期限)、held(持鎖行程存活且未逾期,含建立中之空檔)、self(本行程現持有)。
 * none／corrupt／dead／stale 皆可接管;held／self 不可。陳舊期限以持鎖者宣告之值為準,無宣告值或不合理之值退回 opt.staleMs
 *
 * @param {String} file 輸入鎖檔路徑字串
 * @param {Object} [opt={}] 輸入設定物件(須為一般物件;陣列、類別實例、Map 等視為未給)
 * @param {Integer} [opt.staleMs=3600000] 輸入持鎖者未宣告陳舊期限時所用之毫秒數正整數(數字字串亦收;無效視為未給)
 * @returns {Object} 回傳 { state, pid, at, ageMs, staleMs, staleMsFrom:'holder'|'caller', alive, clockSkew, self }；
 *   無鎖檔時 pid／at／ageMs／alive 為 null；clockSkew 為 true 表示鎖時刻在未來(時鐘回撥),此時 ageMs 以 0 計
 * @throws {Error} file 非有效字串時拋出
 * @example
 * need test in nodejs.
 *
 * let s = inspectLock('./tmp/run.lock', { staleMs: 3600000 })
 * console.log(s.state)
 * // => 'none'
 */
export function inspectLock(file, opt = {}) {

    //check(路徑之判定取 wsemi chkPath：非空字串且不含 NUL;訊息為 R5 既定字面值，不改)
    if (chkPath(file, 'file') !== '') {
        throw new Error('inspectLock 需要 file（鎖檔路徑字串）')
    }
    opt = optOf(opt)

    const base = { state: 'none', pid: null, at: null, ageMs: null, staleMs: callerStaleOf(opt), staleMsFrom: 'caller', alive: null, clockSkew: false, self: false }
    let st = null
    let txt = ''
    try {
        st = fs.statSync(file)
        txt = fs.readFileSync(file, 'utf8')
    }
    catch (e) {
        if (e.code === 'ENOENT') return base
        return { ...base, state: 'corrupt' }
    }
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
        const self = isestr(tok.nonce) && HELD.get(keyOf(file)) === tok.nonce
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
    if (s.pid === null) return '另一個執行中（鎖檔建立中）'
    const stale = `${Math.round(s.staleMs / 60000)} 分${s.staleMsFrom === 'holder' ? '（持鎖者宣告）' : ''}`
    return `另一個執行中（pid ${s.pid}，已執行 ${(s.ageMs / 1000).toFixed(0)}s，陳舊期限 ${stale}${s.clockSkew ? '，鎖時刻在未來（時鐘回撥）' : ''}）`
}


/**
 * 取得單例執行鎖
 *
 * 以 'wx' 原子建立鎖檔;已存在時以 inspectLock 判定:可接管者(none／corrupt／dead／stale)刪除後再建立一次,
 * 持有中(held)或本行程已持有(self)者回傳 ok:false 與說明。鎖檔記 { pid, at, staleMs, nonce }——staleMs 為本次宣告之陳舊期限,
 * 他人判定時以它為準。release 只刪除自己寫入的那一份鎖檔(被接管後不誤刪他人之鎖)
 *
 * @param {String} file 輸入鎖檔路徑字串，父目錄不存在時自動建立
 * @param {Object} [opt={}] 輸入設定物件(須為一般物件;陣列、類別實例、Map 等視為未給)
 * @param {Integer} [opt.staleMs=3600000] 輸入陳舊期限毫秒數正整數(數字字串亦收;無效視為未給;本次持鎖之宣告值；判定他人無宣告值之鎖檔時亦以此為準)，預設3600000(1小時)
 * @returns {Object} 回傳結果物件，取得時為 { ok:true, message:'', release:Function }，被占用時為 { ok:false, message:String }
 * @throws {Error} file 非有效字串時拋出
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

    //check(路徑之判定取 wsemi chkPath：非空字串且不含 NUL;訊息為 R5 既定字面值，不改)
    if (chkPath(file, 'file') !== '') {
        throw new Error('acquireLock 需要 file（鎖檔路徑字串）')
    }
    opt = optOf(opt)

    const staleMs = callerStaleOf(opt)
    const key = keyOf(file)
    fsCreateFolder(path.dirname(file))

    // 至多兩次:第一次建立失敗且可接管者刪除後再試一次;不迴圈(同時接管之輸者回 ok:false)
    for (let round = 0; round < 2; round++) {
        const token = { pid: process.pid, at: Date.now(), staleMs, nonce: `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` }
        let fd = null
        try {
            fd = fs.openSync(file, 'wx')
        }
        catch (e) {
            if (e.code !== 'EEXIST') throw e
        }
        if (fd !== null) {
            try {
                fs.writeSync(fd, JSON.stringify(token))
            }
            finally {
                fs.closeSync(fd)
            }
            HELD.set(key, token.nonce)
            return {
                ok: true,
                message: '',
                release: () => {
                    // 只刪自己的鎖:鎖檔已被他實例接管(nonce 不同)或已不存在即不動
                    try {
                        const cur = JSON.parse(fs.readFileSync(file, 'utf8'))
                        if (cur?.nonce === token.nonce) fs.unlinkSync(file)
                    }
                    catch { /* 已被清掉或壞檔:不動 */ }
                    if (HELD.get(key) === token.nonce) HELD.delete(key)
                },
            }
        }
        const s = inspectLock(file, { staleMs })
        if (s.state === 'held') return { ok: false, message: busyMessage(s) }
        if (s.state === 'self') return { ok: false, message: `本行程已持有此鎖（${file}）：同一行程內不可重複取得` }
        if (round === 1) break
        try {
            fs.unlinkSync(file) // none／corrupt／dead／stale:清除後再以 'wx' 建立一次
        }
        catch (e) {
            if (e.code !== 'ENOENT') throw e
        }
    }
    return { ok: false, message: '另一個執行中（鎖檔於清除後即被他實例取得）' }
}


export default acquireLock
