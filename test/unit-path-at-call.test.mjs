// unit-path-at-call.test.mjs — 使用端所給之相對路徑於呼叫當下定案:其後切換工作目錄(process.chdir),結果仍在原處而他處之同名項目不變
// spec 來源:規則帳本 R23;README〈相對路徑〉
// 執行:npx mocha --no-parallel test/unit-path-at-call.test.mjs --timeout 180000(暫存落 test/_tmp/path-at-call-<pid>,測完即刪)

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import { acquireLock } from '../src/lock/executionLock.mjs'
import { openCollection } from '../src/dedup/openCollection.mjs'

const ROOT = path.resolve(`test/_tmp/path-at-call-${process.pid}`)
let seq = 0

// 讀取資料夾之全部檔案為 { 相對路徑: 內容 };LMDB 之檔(*.mdb)只記名稱,其內容每次不同
const tree = (fd) => Object.fromEntries(fs.readdirSync(fd, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => {
    const fp = path.join(d.parentPath, d.name)
    return [path.relative(fd, fp).replace(/\\/g, '/'), d.name.endsWith('.mdb') ? '' : fs.readFileSync(fp, 'utf8')]
}).sort())

// 備好甲、乙兩夾(乙夾放同名項目)後執行一案;乙夾須逐位不變
const run = (name, form, same) => {
    const [A, B] = ['A', 'B'].map((n) => path.join(ROOT, String(++seq), n))
    fs.mkdirSync(A, { recursive: true })
    for (const [fn, text] of Object.entries(same)) {
        fs.mkdirSync(path.dirname(path.join(B, fn)), { recursive: true })
        fs.writeFileSync(path.join(B, fn), text)
    }
    const r = spawnSync(process.execPath, [path.resolve('test/tools/chdirCase.mjs'), name, A, B, form], { encoding: 'utf8', windowsHide: true, timeout: 60000 })
    assert.equal(r.stderr, '')
    assert.equal(r.status, 0)
    assert.deepEqual(tree(B), same, '乙夾須不變')
    return { out: JSON.parse(r.stdout), files: tree(A), A }
}

// 對外之路徑維持使用端所給之寫法
const shown = (A, form, ...ps) => (form === 'abs' ? path.join(A, ...ps) : path.join(...ps))

// 一律失敗之替身 WOrm,opens 記每次開啟所收之 [url, db];第 limit 次之後開啟者改為成功,使「失敗後不斷重試」以訊息不符轉紅而不是懸置
const failing = (opens, limit) => (o) => {
    opens.push([o.url, o.db])
    const pass = opens.length > limit
    let rec
    return {
        save: async ([r]) => {
            if (!pass) throw new Error('stop')
            rec = r
            return [{ ok: 1 }]
        },
        selectByPk: async () => rec,
        del: async () => {},
        close: async () => {}
    }
}

describe('unit-path-at-call', function() {

    before(function() {
        fs.mkdirSync(ROOT, { recursive: true })
    })

    after(function() {
        fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    })

    for (const form of ['rel', 'abs']) {

        it(`[R23:release:${form}] 取鎖後切換工作目錄,release 仍刪除原處之鎖檔,他處之同名檔不動`, () => {
            const r = run('release', form, { 'run.lock': '{"nonce":"other"}' })
            assert.deepEqual(r.out, { ok: true, r: { ok: true, message: '' } })
            assert.deepEqual(r.files, {})
        })

        it(`[R23:pipeline:${form}] 階段內切換工作目錄,管線結束時仍釋放原處之鎖`, () => {
            const r = run('pipeline', form, { 'run.lock': '{"nonce":"other"}' })
            assert.deepEqual(r.out, { ok: true })
            assert.deepEqual(r.files, {})
        })

        it(`[R23:createLogger:${form}] 切換之後各行仍寫入同一份日誌;file 維持原寫法`, () => {
            const fn = ['log', '20260101', '20260101000000-run.log']
            const r = run('createLogger', form, { [fn.join('/')]: 'B' })
            assert.deepEqual(r.files, { [fn.join('/')]: '[T] INFO  1\n[T] INFO  2\n' })
            assert.deepEqual(r.out, { file: shown(r.A, form, ...fn) })
        })

        it(`[R23:createRunLogger:${form}] 建立之後、open 之前切換,日誌仍建於原處;open 之回傳與 file 維持原寫法`, () => {
            const fn = ['log', '20260101', '20260101000000-run.log']
            const r = run('createRunLogger', form, { [fn.join('/')]: 'B' })
            assert.deepEqual(r.files, { [fn.join('/')]: '[T] INFO  1\n' })
            const file = shown(r.A, form, ...fn)
            assert.deepEqual(r.out, { file, opened: file })
        })

        it(`[R23:replace:${form}] 開啟集合後切換,replace 之自檢仍開在同一個資料庫而不在他處建庫`, () => {
            const r = run('replace', form, { 'db/keep.txt': 'B' })
            assert.deepEqual(r.out.rec, { id: 'k', v: 2 })
            // 第 1 個為業務集合,照交原字串;第 2 個為自檢,原字串已指到他處故為絕對路徑
            assert.deepEqual(r.out.urls, form === 'abs' ? [path.join(r.A, 'db'), path.join(r.A, 'db')] : ['./db', path.join(r.A, 'db')])
            assert.ok(Object.keys(r.files).length > 0 && Object.keys(r.files).every((fn) => fn.startsWith('db/')))
        })
    }

    it('[R23:訊息] 釋放失敗之訊息維持使用端所給之原字串', () => {
        const file = `./test/_tmp/path-at-call-${process.pid}/msg.lock`
        const lk = acquireLock(file)
        const real = fs.unlinkSync
        const got = []
        fs.unlinkSync = (p) => {
            got.push(p)
            throw Object.assign(new Error('x'), { code: 'EIO' })
        }
        let r
        try {
            r = lk.release()
        }
        finally {
            fs.unlinkSync = real
        }
        assert.deepEqual(r, { ok: false, message: `鎖檔未能刪除（系統錯誤碼 EIO，${file}）` })
        assert.deepEqual(got, [path.resolve(file)])
    })

    it('[R23:連線字串] 帶協定之連線字串不是資料夾,開啟與自檢皆原樣交給 WOrm(他後端);工作目錄未切換時相對路徑亦照交原字串', async () => {
        for (const url of ['mongodb://127.0.0.1:27017', 'a+b.c-d://h', './test/_tmp/unused', 'C:/unused']) {
            const opens = []
            const col = openCollection({ WOrm: failing(opens, 2), path: url, db: 'd', cl: 'c1' })
            await assert.rejects(col.replace({ id: 'k' }), /自檢失敗：stop/)
            assert.deepEqual(opens, [[url, 'd'], [url, 'd']])
        }
    })

    it('[R23:連線字串] 連線字串於切換工作目錄之後仍原樣交給 WOrm;單一字母加冒號者為磁碟代號,不當成協定', async () => {
        const opens = []
        const list = ['mongodb://127.0.0.1:27017', 'c://unused', './unused']
        const WOrm = failing(opens, list.length * 2)
        const cols = list.map((url) => openCollection({ WOrm, path: url, db: 'd', cl: 'c1' }))
        const cwd = process.cwd()
        const want = list.map((url, i) => (i === 0 ? url : fsGetAbsPath(url)))
        process.chdir(ROOT)
        try {
            for (const col of cols) await assert.rejects(col.replace({ id: 'k' }), /自檢失敗：stop/)
        }
        finally {
            process.chdir(cwd)
        }
        assert.deepEqual(opens.map(([url]) => url), [...list, ...want])
    })

    it('[R23:自檢之失敗] 字面相同而位置不同之兩個集合同時 replace:一處自檢失敗不算在另一處上;等候期間又切換者仍於自己之位置重做', async () => {
        const cwd = process.cwd()
        const fds = ['x', 'y'].map((n) => path.join(ROOT, `probe-${n}`))
        fds.forEach((fd) => fs.mkdirSync(fd, { recursive: true }))
        const saved = new Map()
        const opens = []
        const WOrm = (o) => {
            const fd = path.resolve(o.url)
            opens.push(path.relative(ROOT, fd).replace(/\\/g, '/'))
            return {
                save: async (rs, opt) => {
                    // 開啟逾 20 次者改為成功,使「失敗後不斷重試」以結果不符轉紅而不是懸置
                    if (fd === path.join(fds[0], 'db') && opens.length <= 20) throw new Error('denied')
                    saved.set(`${o.cl}|${rs[0].id}`, rs[0])
                    return [{ ok: 1, opt }]
                },
                selectByPk: async (id) => saved.get(`${o.cl}|${id}`),
                del: async () => {},
                close: async () => {},
            }
        }
        const pms = []
        try {
            for (const fd of fds) {
                process.chdir(fd)
                pms.push(openCollection({ WOrm, path: './db', db: 'd', cl: 'c1' }).replace({ id: 'k' }).then(() => 'ok', (e) => e.message))
            }
            process.chdir(cwd)
            const rs = await Promise.all(pms)
            assert.match(rs[0], /自檢失敗：.*denied/)
            assert.equal(rs[1], 'ok')
            // 各集合開啟 1 次、自檢 1 次
            assert.deepEqual(opens, ['probe-x/db', 'probe-x/db', 'probe-y/db', 'probe-y/db'])
        }
        finally {
            process.chdir(cwd)
        }
    })
})
