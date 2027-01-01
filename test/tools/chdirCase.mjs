// chdirCase.mjs — unit-path-at-call 之子行程(不帶 .test.):在甲夾呼叫後立即切到乙夾,再用所得之方法;結果以一行 JSON 印出
// 用法:node chdirCase.mjs <案名> <甲夾> <乙夾> <rel|abs>(自套件根執行;甲、乙兩夾由測試檔先備好)
// 另起行程者:工作目錄為整個行程共用,於測試行程內切換會影響同時進行之其他案

import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [name, A, B, form] = process.argv.slice(2)
const main = pathToFileURL(path.resolve('src/WDataPipeline.mjs')).href
const lmdb = pathToFileURL(path.resolve('node_modules/w-orm-lmdb/src/WOrmLmdb.mjs')).href
const WDP = (await import(main)).default
const WOrmLmdb = (await import(lmdb)).default

// 甲夾內之路徑,依 form 給相對或絕對寫法
const at = (p) => (form === 'abs' ? path.join(A, p) : `./${p}`)

const clock = { stamp8: () => '20260101000000', iso8: () => 'T' }

const cases = {
    // 方法呼叫之前切換
    release: async () => {
        const lk = WDP.acquireLock(at('run.lock'))
        process.chdir(B)
        return { ok: lk.ok, r: lk.release() }
    },
    // 管線執行期間切換:鎖於各階段之後才釋放
    pipeline: async () => {
        const p = WDP.definePipeline({
            name: 'j',
            lock: () => WDP.acquireLock(at('run.lock')),
            stages: [{ name: 's', run: async () => process.chdir(B) }],
            log: { info: () => {}, warn: () => {}, error: () => {} },
        })
        return { ok: (await p.run()).ok }
    },
    createLogger: async () => {
        const lg = WDP.createLogger('run', { dir: at('log'), clock, echo: false })
        lg.log('1')
        process.chdir(B)
        lg.log('2')
        return { file: lg.file }
    },
    // 建立之後、open 之前切換
    createRunLogger: async () => {
        const lg = WDP.createRunLogger({ root: at('log'), getISO: () => 'T', echo: false })
        process.chdir(B)
        const opened = lg.open('20260101000000', '', 'run')
        lg.log('1')
        return { file: lg.file, opened }
    },
    // replace 之自檢於首次呼叫時另開一次;urls 為注入之 WOrm 所收者
    replace: async () => {
        const urls = []
        const col = WDP.openCollection({
            WOrm: (o) => {
                urls.push(o.url)
                return WOrmLmdb(o)
            },
            path: at('db'),
            db: 'd',
            cl: 'c1'
        })
        await col.insertNew([{ id: 'k', v: 1, old: 1 }])
        process.chdir(B)
        await col.replace({ id: 'k', v: 2 })
        const rec = await col.get('k')
        await col.close()
        return { urls, rec }
    },
}

process.chdir(A) // 兩個模組皆已載入,其後之相對路徑以甲夾為準
console.log(JSON.stringify(await cases[name]()))
