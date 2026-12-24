// testKit.mjs — 測試共用輔助(不帶 .test.):記錄式 logger、手動完成之 Promise、取得拋錯、以子行程執行一段 ESM

import assert from 'node:assert/strict'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/**
 * 記錄式 logger:lines 依序為 { level, msg };waitFor(片段) 等到某則日誌含該片段(以事件同步,不輪詢)
 * @returns {object} { log, lines, of(level), waitFor(part) }
 */
export function mkLog() {
    const lines = []
    const waits = []
    const put = (level) => (msg) => {
        lines.push({ level, msg })
        for (const w of waits.splice(0)) {
            if (msg.includes(w.part)) w.resolve(msg)
            else waits.push(w)
        }
    }
    return {
        log: { info: put('info'), warn: put('warn'), error: put('error') },
        lines,
        of: (level) => lines.filter((x) => x.level === level).map((x) => x.msg),
        waitFor: (part) => new Promise((resolve) => {
            const hit = lines.find((x) => x.msg.includes(part))
            if (hit) resolve(hit.msg)
            else waits.push({ part, resolve })
        }),
    }
}

/**
 * 手動完成之 Promise
 * @returns {{promise:Promise, resolve:Function, reject:Function}}
 */
export function defer() {
    const d = {}
    d.promise = new Promise((resolve, reject) => {
        d.resolve = resolve
        d.reject = reject
    })
    return d
}

/**
 * 取得函數(同步或非同步)拋出之值;未拋錯則本案失敗
 * @param {Function} fn
 * @returns {Promise<*>}
 */
export async function errOf(fn) {
    let r
    try {
        r = await fn()
    }
    catch (e) {
        return e
    }
    assert.fail(`預期拋錯但未拋錯(實得 ${typeof r})`)
}

/**
 * 以子行程執行一段 ESM(隱藏視窗),用於驗證未處理之 rejection:Node 預設遇之即以離開碼 1 結束。
 * 程式碼內可用 WDP(主入口之各名稱)
 * @param {string} body
 * @returns {Promise<{code:number, out:string, err:string}>}
 */
export function runInline(body) {
    const main = pathToFileURL(path.resolve('src/WDataPipeline.mjs')).href
    const code = `import WDP from ${JSON.stringify(main)}\n${body}`
    return new Promise((resolve) => {
        const c = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
        let out = ''
        let err = ''
        c.stdout.on('data', (d) => {
            out += d
        })
        c.stderr.on('data', (d) => {
            err += d
        })
        c.on('close', (status) => resolve({ code: status, out, err }))
    })
}
