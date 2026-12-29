// unit-lock-unreadable.test.mjs — 鎖檔之系統錯誤(占用、權限):讀不到、建不出來與刪不掉殘留時結果帶 code、先短暫重試;釋放失敗以回傳值告知
//   以真實之存活子行程持鎖,對本行程之檔案操作注入系統錯誤;另以真占用之檔案驗清除殘留與釋放
// spec 來源:src/lock/executionLock.mjs 檔頭〈釋放失敗要讓呼叫端知道〉〈系統錯誤與「另一輪正在跑」要分得出〉〈已知限制〉⑤、
//   inspectLock 與 acquireLock 之 JSDoc、definePipeline 之 spec.lock 與 report.lockCode;規則帳本 R6
// 執行:npx mocha --no-parallel test/unit-lock-unreadable.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { acquireLock, inspectLock } from '../src/lock/executionLock.mjs'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { mkLog, defer } from './tools/testKit.mjs'

const { definePipeline, runPipeline } = WDataPipeline

const TMP = path.resolve(`test/_tmp/lock-unreadable-${process.pid}`)
const FILE = path.join(TMP, 'held.lock')
const OK = { ok: true, message: '' }
const BUSY = ['EBUSY', 'EPERM', 'EACCES']

//持鎖子行程:取得後印一行,stdin 關閉才釋放並結束
const CHILD = `
import { acquireLock } from ${JSON.stringify(pathToFileURL(path.resolve('src/lock/executionLock.mjs')).href)}
const r = acquireLock(${JSON.stringify(FILE)}, { staleMs: 3600000 })
process.stdout.write(r.ok ? 'held' : r.message)
process.stdin.resume()
process.stdin.on('end', () => { r.release(); process.exit(0) })
`

//等子行程印出第一段文字;回傳 { c, said, stop },stop 關閉其 stdin 並等它結束
async function ready(c) {
    const said = await new Promise((resolve) => c.stdout.once('data', (d) => resolve(String(d))))
    const stop = async () => {
        const gone = new Promise((resolve) => c.once('exit', resolve))
        c.stdin.end()
        await gone
    }
    return { c, said, stop }
}

//起子行程執行一段 ESM
const start = (code) => ready(spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }))

//他行程開著檔案而不允許刪除(仍讀得到):以 cmd 之輸入轉向開檔。只有 Windows 會因此刪不掉
async function holdOpen(file) {
    const script = path.join(TMP, 'hold.mjs')
    fs.writeFileSync(script, `process.stdout.write('open'); process.stdin.resume(); process.stdin.on('end', () => process.exit(0))`, 'utf8')
    const line = `""${process.execPath}" "${script}" 3<"${file}""`
    return ready(spawn('cmd.exe', ['/d', '/s', '/c', line], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true, windowsVerbatimArguments: true }))
}

//各種可接管之殘留鎖檔(內容);鎖檔須存在才會走到清除
const LEFT = {
    dead: () => JSON.stringify({ pid: process.pid, at: Date.now(), staleMs: 3600000, nonce: '前世' }),
    stale: () => JSON.stringify({ pid: process.ppid, at: Date.now() - 10000, staleMs: 5000, nonce: 'x' }),
    corrupt: () => '{壞檔',
}
const leave = (name, kind) => {
    const file = path.join(TMP, name)
    const text = LEFT[kind]()
    fs.writeFileSync(file, text, 'utf8')
    assert.equal(inspectLock(file).state, kind)
    return { file, text }
}

//對指定檔之 fs[op] 注入錯誤碼(前 times 次,預設每次);回傳 { hits, restore }
function inject(op, code, file, times = Infinity) {
    const orig = fs[op]
    let n = 0
    fs[op] = function(p, ...args) {
        if (n < times && path.resolve(String(p)) === path.resolve(file)) {
            n++
            throw Object.assign(new Error('injected'), code === undefined ? {} : { code })
        }
        return orig.call(fs, p, ...args)
    }
    return {
        hits: () => n,
        restore: () => {
            fs[op] = orig
        }
    }
}

//於 fn 執行期間注入,並記錄同步等待之毫秒數(不真的等,以要求之時間驗上限);回傳 { r 或 e, hits, waits }
function withError(op, code, file, fn, times) {
    const K = inject(op, code, file, times)
    const wait = Atomics.wait
    const out = { waits: [] }
    Atomics.wait = (arr, i, v, ms) => {
        out.waits.push(ms)
        return 'timed-out'
    }
    try {
        out.r = fn()
    }
    catch (e) {
        out.e = e
    }
    finally {
        Atomics.wait = wait
        K.restore()
    }
    out.hits = K.hits()
    return out
}

//斷言重試之次數與等待總時不逾上限;hits 為失敗次數(首次加重試)
function assertTries(x, retries, maxMs) {
    assert.equal(x.hits, retries + 1, '首次加重試之次數')
    assert.equal(x.waits.length, retries)
    assert.ok(x.waits.every((ms) => ms > 0) && x.waits.reduce((a, b) => a + b, 0) <= maxMs, `等待 ${x.waits}`)
}


describe('unit-lock-unreadable', function() {

    let holder = null

    before(async function() {
        fs.rmSync(TMP, { recursive: true, force: true })
        fs.mkdirSync(TMP, { recursive: true })
        holder = await start(CHILD)
        assert.equal(holder.said, 'held')
    })

    after(async function() {
        await holder.stop()
        fs.rmSync(TMP, { recursive: true, force: true })
    })

    describe('讀不到鎖檔', function() {

        for (const op of ['readFileSync', 'statSync']) {
            for (const code of [...BUSY, 'EMFILE']) {
                it(`[unreadable:${op}:${code}] 他行程持鎖而一直讀不到 → 重試 3 次後判為持有、不接管,鎖檔內容未變;訊息與 code 帶系統錯誤碼、不含路徑`, () => {
                    const before = fs.readFileSync(FILE, 'utf8')
                    const a = withError(op, code, FILE, () => acquireLock(FILE, { staleMs: 3600000 }))
                    assertTries(a, 3, 100)
                    assert.deepEqual(a.r, { ok: false, message: `另一個執行中（無法讀取鎖檔，系統錯誤碼 ${code}）`, code })
                    assert.equal(fs.readFileSync(FILE, 'utf8'), before)

                    const s = withError(op, code, FILE, () => inspectLock(FILE, { staleMs: 5000 }))
                    assertTries(s, 3, 100)
                    assert.deepEqual(s.r, { state: 'held', pid: null, at: null, ageMs: null, staleMs: 5000, staleMsFrom: 'caller', alive: null, clockSkew: false, self: false, readError: code })
                })
            }
        }

        it('[unreadable:暫時] 失敗 1 次與 3 次後讀得到 → 照讀到之內容判定,不帶 readError 與 code', () => {
            for (const times of [1, 3]) {
                const s = withError('readFileSync', 'EBUSY', FILE, () => inspectLock(FILE), times)
                assert.equal(s.hits, times)
                assert.equal(s.r.state, 'held')
                assert.equal(s.r.pid, holder.c.pid)
                assert.equal('readError' in s.r, false)
                const a = withError('statSync', 'EPERM', FILE, () => acquireLock(FILE), times)
                assert.equal(a.r.ok, false)
                assert.match(a.r.message, /^另一個執行中（pid \d+，/)
                assert.equal('code' in a.r, false)
            }
        })

        it('[unreadable:無錯誤碼] 錯誤不帶 code 者以 UNKNOWN 表示,同樣不接管', () => {
            const a = withError('readFileSync', undefined, FILE, () => acquireLock(FILE))
            assert.deepEqual(a.r, { ok: false, message: '另一個執行中（無法讀取鎖檔，系統錯誤碼 UNKNOWN）', code: 'UNKNOWN' })
        })

        it('[unreadable:讀得到] 同一把鎖正常讀取者為 held 且不帶 readError;訊息為既有字面,結果不帶 code(對照)', () => {
            const s = inspectLock(FILE)
            assert.equal(s.state, 'held')
            assert.equal(s.pid, holder.c.pid)
            assert.equal('readError' in s, false)
            const a = acquireLock(FILE)
            assert.match(a.message, /^另一個執行中（pid \d+，已執行 \d+s，陳舊期限 60 分（持鎖者宣告））$/)
            assert.deepEqual(Object.keys(a), ['ok', 'message'])
        })

        it('[unreadable:ENOENT] 無鎖檔者不重試即為 none;壞檔為 corrupt 而可接管(對照)', () => {
            const file = path.join(TMP, 'gone.lock')
            const x = withError('statSync', 'ENOENT', file, () => inspectLock(file))
            assert.equal(x.r.state, 'none')
            assert.equal(x.hits, 1)
            assert.deepEqual(x.waits, [])
            fs.writeFileSync(file, '{壞檔', 'utf8')
            assert.equal(inspectLock(file).state, 'corrupt')
            const b = acquireLock(file)
            assert.equal(b.ok, true)
            b.release()
            assert.equal(fs.existsSync(file), false)
        })
    })

    describe('建不出鎖檔', function() {

        for (const code of BUSY) {

            it(`[create:${code}] 鎖檔存在而一直建不出來 → 重試 3 次後回 ok:false 並帶 code,不接管;失敗 1 次後成功者照常取得`, () => {
                const before = fs.readFileSync(FILE, 'utf8')
                const a = withError('openSync', code, FILE, () => acquireLock(FILE))
                assertTries(a, 3, 100)
                assert.deepEqual(a.r, { ok: false, message: `另一個執行中（無法建立鎖檔，系統錯誤碼 ${code}）`, code })
                assert.equal(fs.readFileSync(FILE, 'utf8'), before)

                const file = path.join(TMP, `create-${code}.lock`)
                const b = withError('openSync', code, file, () => acquireLock(file), 1)
                assert.equal(b.hits, 1)
                assert.equal(b.r.ok, true)
                assert.deepEqual(b.r.release(), OK)
            })

            it(`[create:${code} 而無鎖檔] 確定不存在者(資料夾不可寫)是故障:拋出原錯誤;無法判定是否存在者回 ok:false`, () => {
                const file = path.join(TMP, `deny-${code}.lock`)
                const a = withError('openSync', code, file, () => acquireLock(file))
                assertTries(a, 3, 100)
                assert.equal(a.e?.code, code)
                assert.equal(a.e.message, 'injected')

                const K = inject('statSync', 'EPERM', file)
                try {
                    const b = withError('openSync', code, file, () => acquireLock(file))
                    assert.deepEqual(b.r, { ok: false, message: `另一個執行中（無法建立鎖檔，系統錯誤碼 ${code}）`, code })
                }
                finally {
                    K.restore()
                }
                const c = acquireLock(file)
                assert.equal(c.ok, true, '前兩次皆未留下本行程之登記')
                c.release()
            })
        }

        it('[create:其他錯誤] 磁碟已滿等不重試,拋出原錯誤(對照)', () => {
            const a = withError('openSync', 'ENOSPC', FILE, () => acquireLock(FILE))
            assert.equal(a.e?.code, 'ENOSPC')
            assert.equal(a.hits, 1)
            assert.deepEqual(a.waits, [])
        })
    })

    describe('建立後寫不進內容', function() {

        //以替身取代 fs 之各函數執行 fn,結束即還原;回傳 { r 或 e }
        const withFs = (over, fn) => {
            const orig = Object.fromEntries(Object.keys(over).map((k) => [k, fs[k]]))
            Object.assign(fs, over)
            try {
                return { r: fn() }
            }
            catch (e) {
                return { e }
            }
            finally {
                Object.assign(fs, orig)
            }
        }
        const fail = (code) => () => {
            throw Object.assign(new Error(`injected ${code}`), { code })
        }
        //先照常關檔再拋錯:檔案已關閉而回報失敗
        const closeThenFail = (code) => {
            const close = fs.closeSync
            return (fd) => {
                close(fd)
                fail(code)()
            }
        }
        const again = (file) => {
            const lock = acquireLock(file)
            assert.equal(lock.ok, true, lock.message)
            assert.deepEqual(lock.release(), OK)
            assert.equal(fs.existsSync(file), false)
        }

        it('[write:失敗] 拋出原錯誤,不留下空鎖檔,亦不留下本行程之登記:可立即再取得', () => {
            for (const code of ['ENOSPC', 'EIO', 'EBUSY']) {
                const file = path.join(TMP, `write-${code}.lock`)
                const a = withFs({ writeSync: fail(code) }, () => acquireLock(file))
                assert.equal(a.e?.message, `injected ${code}`)
                assert.equal(fs.existsSync(file), false)
                assert.equal(inspectLock(file).state, 'none')
                again(file)
            }
        })

        it('[write:接管後失敗] 清除殘留後重建而寫不進去者同樣清除', () => {
            const { file } = leave('write-takeover.lock', 'dead')
            const a = withFs({ writeSync: fail('ENOSPC') }, () => acquireLock(file))
            assert.equal(a.e?.code, 'ENOSPC')
            assert.equal(fs.existsSync(file), false)
            again(file)
        })

        it('[write:檔案已換] 寫入失敗時路徑上已是他人之鎖檔者不刪', () => {
            const file = path.join(TMP, 'write-replaced.lock')
            const other = JSON.stringify({ pid: process.ppid, at: Date.now(), staleMs: 3600000, nonce: 'other' })
            const a = withFs({
                writeSync: () => {
                    fs.renameSync(file, `${file}.moved`)
                    fs.writeFileSync(file, other, 'utf8')
                    fail('ENOSPC')()
                },
            }, () => acquireLock(file))
            assert.equal(a.e?.code, 'ENOSPC')
            assert.equal(fs.readFileSync(file, 'utf8'), other)
            fs.unlinkSync(file)
            fs.unlinkSync(`${file}.moved`)
        })

        it('[write:識別不明] 取不到檔案識別(ino 為 0)、識別只有一部分相同,或查詢失敗者不刪,仍拋寫入之原錯誤', () => {
            const st = (dev, ino) => () => ({ dev, ino })
            const cases = {
                'ino 為 0': { fstatSync: st(1n, 0n), lstatSync: st(1n, 0n) },
                'dev 不同': { fstatSync: st(1n, 7n), lstatSync: st(2n, 7n) },
                'ino 不同': { fstatSync: st(1n, 7n), lstatSync: st(1n, 8n) },
                'fstat 失敗': { fstatSync: fail('EIO') },
                'lstat 失敗': { lstatSync: fail('EACCES') },
            }
            for (const [label, over] of Object.entries(cases)) {
                const file = path.join(TMP, 'write-unknown.lock')
                const a = withFs({ writeSync: fail('ENOSPC'), ...over }, () => acquireLock(file))
                assert.equal(a.e?.code, 'ENOSPC', label)
                assert.equal(fs.existsSync(file), true, label)
                fs.unlinkSync(file)
            }
        })

        it('[write:清除失敗] 刪不掉或關檔又失敗者,仍拋寫入之原錯誤;被占用者重試,占用解除即刪得掉', () => {
            const file = path.join(TMP, 'write-stuck.lock')
            const a = withFs({ writeSync: fail('ENOSPC'), closeSync: closeThenFail('EIO') }, () => withError('unlinkSync', 'EIO', file, () => acquireLock(file)))
            assert.equal(a.r.e?.code, 'ENOSPC')
            assert.equal(a.r.hits, 1)
            assert.equal(fs.existsSync(file), true)
            fs.unlinkSync(file)

            const b = withFs({ writeSync: fail('ENOSPC') }, () => withError('unlinkSync', 'EBUSY', file, () => acquireLock(file), 2))
            assert.equal(b.r.e?.code, 'ENOSPC')
            assert.deepEqual([b.r.hits, b.r.waits.length], [2, 2], '失敗 2 次,各等一次後第 3 次刪掉')
            assert.equal(fs.existsSync(file), false)
        })

        it('[write:檔案已關] 寫入失敗後不留下開啟之檔案:每次皆關檔一次', () => {
            const file = path.join(TMP, 'write-fd.lock')
            const close = fs.closeSync
            const closed = []
            const a = withFs({
                writeSync: fail('ENOSPC'),
                closeSync: (fd) => {
                    closed.push(fd)
                    close(fd)
                },
            }, () => acquireLock(file))
            assert.equal(a.e?.code, 'ENOSPC')
            assert.equal(closed.length, 1)
            assert.throws(() => fs.fstatSync(closed[0]), /EBADF/)
        })

        it('[close:失敗] 內容已寫入而關檔失敗者,拋出關檔之錯誤,清除自己寫入之鎖檔;路徑上已是他人之鎖檔者不刪', () => {
            const file = path.join(TMP, 'close.lock')
            const a = withFs({ closeSync: closeThenFail('EIO') }, () => acquireLock(file))
            assert.equal(a.e?.code, 'EIO')
            assert.equal(fs.existsSync(file), false)
            again(file)

            const other = JSON.stringify({ pid: process.ppid, at: Date.now(), staleMs: 3600000, nonce: 'other' })
            const close = fs.closeSync
            const b = withFs({
                closeSync: (fd) => {
                    close(fd)
                    fs.closeSync = close
                    fs.writeFileSync(file, other, 'utf8')
                    fail('EIO')()
                },
            }, () => acquireLock(file))
            assert.equal(b.e?.code, 'EIO')
            assert.equal(fs.readFileSync(file, 'utf8'), other)
            fs.unlinkSync(file)
        })
    })

    describe('刪不掉殘留之鎖檔', function() {

        const why = (code) => ({ ok: false, message: `另一個執行中（無法刪除殘留之鎖檔，系統錯誤碼 ${code}）`, code })

        for (const code of BUSY) {
            it(`[clear:${code}] dead、stale、corrupt 而一直刪不掉 → 重試 3 次後回 ok:false 並帶 code,不拋錯,鎖檔不變;解除後照常接管`, () => {
                for (const kind of Object.keys(LEFT)) {
                    const { file, text } = leave(`clear-${code}-${kind}.lock`, kind)
                    const a = withError('unlinkSync', code, file, () => acquireLock(file))
                    assertTries(a, 3, 100)
                    assert.deepEqual(a.r, why(code), kind)
                    assert.equal(fs.readFileSync(file, 'utf8'), text)
                    const b = acquireLock(file)
                    assert.equal(b.ok, true, '前一次未留下本行程之登記')
                    assert.deepEqual(b.release(), OK)
                }
            })
        }

        it('[clear:暫時] 失敗 1 次與 3 次後刪得掉 → 取得,結果不帶 code', () => {
            for (const times of [1, 3]) {
                const { file } = leave(`clear-retry-${times}.lock`, 'dead')
                const a = withError('unlinkSync', 'EBUSY', file, () => acquireLock(file), times)
                assert.equal(a.hits, times)
                assert.equal(a.waits.length, times)
                assert.equal(a.r.ok, true)
                assert.deepEqual(Object.keys(a.r), ['ok', 'message', 'release'])
                assert.deepEqual(a.r.release(), OK)
            }
        })

        it('[clear:等待期間易主] 刪不掉而等待時,他行程已清除殘留並取得鎖 → 不得刪除他行程之鎖檔,回 ok:false 且為一般占用(不帶 code)', () => {
            const { file } = leave('clear-taken.lock', 'dead')
            const other = JSON.stringify({ pid: process.ppid, at: Date.now(), staleMs: 3600000, nonce: '他行程' })
            const wait = Atomics.wait
            const K = inject('unlinkSync', 'EBUSY', file, 1)
            Atomics.wait = () => {
                fs.writeFileSync(file, other, 'utf8')
                return 'timed-out'
            }
            let r
            try {
                r = acquireLock(file)
            }
            finally {
                Atomics.wait = wait
                K.restore()
            }
            assert.equal(K.hits(), 1)
            assert.equal(r.ok, false)
            assert.match(r.message, new RegExp(`^另一個執行中（pid ${process.ppid}，`))
            assert.equal('code' in r, false)
            assert.equal(fs.readFileSync(file, 'utf8'), other)
            fs.unlinkSync(file)
        })

        //依 plan 使清除步驟之每次嘗試失敗於讀取('read')或刪除('del');plan 用完後照常
        const withPlan = (file, plan, fn) => {
            let i = 0
            const origs = { readFileSync: fs.readFileSync, unlinkSync: fs.unlinkSync }
            for (const [op, kind] of [['readFileSync', 'read'], ['unlinkSync', 'del']]) {
                fs[op] = (p, ...args) => {
                    if (plan[i] === kind && path.resolve(String(p)) === path.resolve(file)) {
                        i++
                        throw Object.assign(new Error('injected'), { code: kind === 'read' ? 'EPERM' : 'EBUSY' })
                    }
                    return origs[op].call(fs, p, ...args)
                }
            }
            try {
                return { ...withError('statSync', 'EBUSY', `${file}.none`, fn), used: i }
            }
            finally {
                Object.assign(fs, origs)
            }
        }

        it('[clear:讀取與刪除輪流失敗] 兩者共用同一份重試次數:任意次序下至多重試 3 次、要求等待合計不逾 100 毫秒;失敗 3 次以內者取得,4 次者依最後一次之原因回 ok:false,鎖檔不變', () => {
            const unread = { ok: false, message: '另一個執行中（無法讀取鎖檔，系統錯誤碼 EPERM）', code: 'EPERM' }
            for (let len = 0; len <= 4; len++) {
                for (let mask = 0; mask < 2 ** len; mask++) {
                    const plan = Array.from({ length: len }, (_, i) => (mask & (1 << i) ? 'read' : 'del'))
                    const { file, text } = leave('clear-mixed.lock', 'dead')
                    const x = withPlan(file, plan, () => acquireLock(file))
                    const label = plan.join()
                    assert.deepEqual([x.used, x.waits.length], [len, Math.min(len, 3)], label)
                    assert.ok(x.waits.reduce((a, b) => a + b, 0) <= 100, label)
                    if (len < 4) {
                        assert.equal(x.r.ok, true, label)
                        assert.deepEqual(x.r.release(), OK)
                    }
                    else {
                        assert.deepEqual(x.r, plan[3] === 'read' ? unread : why('EBUSY'), label)
                        assert.equal(fs.readFileSync(file, 'utf8'), text, label)
                    }
                }
            }
        })

        it('[clear:一直讀不到] 占用與權限以外之讀取錯誤(如 EMFILE)與沒有錯誤碼者同樣重試 3 次,判為占用而不拋錯,不刪檔', () => {
            const { file, text } = leave('clear-emfile.lock', 'stale')
            for (const [code, shown] of [['EMFILE', 'EMFILE'], [undefined, 'UNKNOWN']]) {
                const x = withError('readFileSync', code, file, () => acquireLock(file))
                assertTries(x, 3, 100)
                assert.deepEqual(x.r, { ok: false, message: `另一個執行中（無法讀取鎖檔，系統錯誤碼 ${shown}）`, code: shown })
                assert.equal(fs.readFileSync(file, 'utf8'), text)
                const s = withError('readFileSync', code, file, () => inspectLock(file))
                assertTries(s, 3, 100)
                assert.deepEqual([s.r.state, s.r.readError], ['held', shown], 'inspectLock 同此')
            }
            fs.unlinkSync(file)
        })

        it('[clear:ENOENT] 刪除時已被他人移除 → 不重試,照常再建立一次而取得', () => {
            const { file } = leave('clear-gone.lock', 'corrupt')
            const orig = fs.unlinkSync
            const wait = Atomics.wait
            let n = 0
            const waits = []
            fs.unlinkSync = function(p) {
                if (n++ === 0) orig.call(fs, p) // 他人先移除
                orig.call(fs, p) // 本方才刪:得真正之 ENOENT
            }
            Atomics.wait = (arr, i, v, ms) => {
                waits.push(ms)
                return 'timed-out'
            }
            let r
            try {
                r = acquireLock(file)
            }
            finally {
                fs.unlinkSync = orig
                Atomics.wait = wait
            }
            assert.deepEqual([n, waits], [1, []], '不重試:只刪一次,不等待')
            assert.equal(r.ok, true)
            assert.deepEqual(r.release(), OK)
        })

        it('[clear:只清除一次] 清除後又出現另一份殘留 → 不再刪除,回 ok:false 且不帶 code', () => {
            const { file } = leave('clear-again.lock', 'dead')
            const orig = fs.unlinkSync
            let n = 0
            fs.unlinkSync = function(p) {
                orig.call(fs, p)
                n++
                fs.writeFileSync(file, LEFT.corrupt(), 'utf8')
            }
            let r
            try {
                r = acquireLock(file)
            }
            finally {
                fs.unlinkSync = orig
            }
            assert.equal(n, 1)
            assert.deepEqual(r, { ok: false, message: '另一個執行中（鎖檔於清除後即被他實例取得）' })
            assert.equal(fs.readFileSync(file, 'utf8'), LEFT.corrupt())
            fs.unlinkSync(file)
        })

        it('[clear:其他錯誤] 占用與權限以外之錯誤不重試,拋出原錯誤(對照)', () => {
            const { file, text } = leave('clear-eio.lock', 'dead')
            const a = withError('unlinkSync', 'EIO', file, () => acquireLock(file))
            assert.equal(a.e?.code, 'EIO')
            assert.equal(a.e.message, 'injected')
            assert.equal(a.hits, 1)
            assert.deepEqual(a.waits, [])
            assert.equal(fs.readFileSync(file, 'utf8'), text)
        })

        it('[clear:真占用] 他行程開著殘留之鎖檔(讀得到、刪不掉)→ 取鎖得 ok:false 帶 EBUSY,管道略過本輪並記 error;占用解除後取得(僅 Windows)', async function() {
            if (process.platform !== 'win32') this.skip()
            const { file, text } = leave('clear-real.lock', 'dead')
            const L = mkLog()
            const p = definePipeline({ name: 'j', lock: () => acquireLock(file), stages: [{ name: 'a', run: () => 1 }] })
            const other = await holdOpen(file)
            assert.equal(other.said, 'open')
            let a
            let r
            try {
                a = acquireLock(file)
                r = await runPipeline(p, { log: L.log })
            }
            finally {
                await other.stop()
            }
            assert.deepEqual(a, why('EBUSY'))
            assert.deepEqual([r.ok, r.aborted, r.lockSkipped, r.lockCode], [true, false, true, 'EBUSY'])
            assert.deepEqual(L.of('error'), [`管道[j] 略過本輪：${why('EBUSY').message}`])
            assert.equal(fs.readFileSync(file, 'utf8'), text)
            const again = await runPipeline(p)
            assert.deepEqual([again.ok, again.lockSkipped, again.lockCode], [true, false, ''])
            assert.equal(fs.existsSync(file), false)
        })

        it('[clear:釋放失敗之後] 他行程開著鎖檔而釋放失敗,仍占用時同一行程再取鎖 → ok:false 帶 code,不拋錯;占用解除後取得(僅 Windows)', async function() {
            if (process.platform !== 'win32') this.skip()
            const file = path.join(TMP, 'clear-own.lock')
            const lock = acquireLock(file)
            const other = await holdOpen(file)
            let rel
            let a
            try {
                rel = lock.release()
                a = acquireLock(file)
            }
            finally {
                await other.stop()
            }
            assert.deepEqual(rel, { ok: false, message: `鎖檔未能刪除（系統錯誤碼 EBUSY，${file}）` })
            assert.deepEqual(a, why('EBUSY'))
            const b = acquireLock(file)
            assert.equal(b.ok, true)
            assert.deepEqual(b.release(), OK)
        })
    })

    describe('釋放之結果', function() {

        const take = (name) => {
            const file = path.join(TMP, name)
            const lock = acquireLock(file)
            assert.equal(lock.ok, true)
            return { file, lock }
        }

        it(`[release:成功] 刪除自己之鎖檔、鎖檔已不存在、已被他人取代、已成壞檔或空檔 → 皆回 { ok:true, message:'' };後三者不刪檔`, () => {
            const a = take('rel-ok.lock')
            assert.deepEqual(a.lock.release(), OK)
            assert.equal(fs.existsSync(a.file), false)
            const b = take('rel-gone.lock')
            fs.unlinkSync(b.file)
            assert.deepEqual(b.lock.release(), OK)
            for (const text of [JSON.stringify({ pid: process.ppid, at: Date.now(), nonce: 'other' }), 'null', '{壞檔', '']) {
                const c = take('rel-other.lock')
                fs.writeFileSync(c.file, text, 'utf8')
                assert.deepEqual(c.lock.release(), OK)
                assert.equal(fs.readFileSync(c.file, 'utf8'), text)
                fs.unlinkSync(c.file)
            }
        })

        for (const op of ['unlinkSync', 'readFileSync']) {

            for (const code of BUSY) {
                it(`[release:${op}:${code}] 一直刪不掉 → 重試 5 次後回 ok:false,訊息帶系統錯誤碼,不拋錯;本行程之登記已清,下次以殘留接管`, () => {
                    const { file, lock } = take(`rel-${op}-${code}.lock`)
                    const token = fs.readFileSync(file, 'utf8')
                    const x = withError(op, code, file, () => lock.release())
                    assertTries(x, 5, 250)
                    assert.deepEqual(x.r, { ok: false, message: `鎖檔未能刪除（系統錯誤碼 ${code}，${file}）` })
                    assert.equal(fs.readFileSync(file, 'utf8'), token)
                    assert.equal(inspectLock(file).state, 'dead')
                    const b = acquireLock(file)
                    assert.equal(b.ok, true)
                    assert.deepEqual(lock.release(), OK, '重複呼叫不動檔案')
                    assert.equal(inspectLock(file).state, 'self')
                    assert.deepEqual(b.release(), OK)
                    assert.equal(fs.existsSync(file), false)
                })
            }

            it(`[release:${op}:暫時] 失敗 1 次與 5 次後成功 → ok:true 且鎖檔已刪`, () => {
                for (const times of [1, 5]) {
                    const { file, lock } = take(`rel-retry-${op}.lock`)
                    const x = withError(op, 'EBUSY', file, () => lock.release(), times)
                    assert.equal(x.hits, times)
                    assert.deepEqual(x.r, OK)
                    assert.equal(fs.existsSync(file), false)
                }
            })
        }

        it('[release:其他錯誤] 不重試即回 ok:false;錯誤不帶 code 者以 UNKNOWN 表示', () => {
            for (const [code, want] of [['EIO', 'EIO'], [undefined, 'UNKNOWN']]) {
                const { file, lock } = take(`rel-other-${want}.lock`)
                const x = withError('unlinkSync', code, file, () => lock.release())
                assert.equal(x.hits, 1)
                assert.deepEqual(x.waits, [])
                assert.deepEqual(x.r, { ok: false, message: `鎖檔未能刪除（系統錯誤碼 ${want}，${file}）` })
                fs.unlinkSync(file)
            }
        })

        it('[release:重複] 失敗後再次呼叫為 ok:true 且不動檔案', () => {
            const { file, lock } = take('rel-twice.lock')
            const x = withError('readFileSync', 'EBUSY', file, () => [lock.release().ok, lock.release()])
            assert.deepEqual(x.r, [false, OK])
            assert.equal(x.hits, 6, '第 2 次未讀檔')
            fs.unlinkSync(file)
        })

        it('[release:真占用] 他行程獨占開啟鎖檔時釋放 → ok:false 帶 EBUSY,鎖檔仍在;占用解除後本行程可接管(僅 Windows 有獨占開啟)', async function() {
            if (process.platform !== 'win32') this.skip()
            const { file, lock } = take('rel-real.lock')
            // 0x10000000 為 libuv 之 UV_FS_O_EXLOCK(不與他人共用之開啟)
            const other = await start(`
                import fs from 'node:fs'
                fs.openSync(${JSON.stringify(file)}, fs.constants.O_RDONLY | 0x10000000)
                process.stdout.write('open')
                process.stdin.resume()
                process.stdin.on('end', () => process.exit(0))
            `)
            const r = lock.release()
            await other.stop()
            assert.deepEqual(r, { ok: false, message: `鎖檔未能刪除（系統錯誤碼 EBUSY，${file}）` })
            assert.equal(inspectLock(file).state, 'dead')
            const b = acquireLock(file)
            assert.equal(b.ok, true)
            assert.deepEqual(b.release(), OK)
        })
    })

    describe('管道', function() {

        const oneStage = [{ name: 'a', run: () => 1 }]

        it('[pipe:讀不到] 本輪略過(lockSkipped),階段不執行;該行記為 error、文字不變,report.lockCode 帶錯誤碼;下一輪可取得者照跑且 lockCode 為空', async () => {
            const file = path.join(TMP, 'pipe.lock')
            fs.writeFileSync(file, JSON.stringify({ pid: process.ppid, at: Date.now(), staleMs: 3600000, nonce: 'x' }), 'utf8')
            const L = mkLog()
            let ran = 0
            const p = definePipeline({
                name: 'j',
                lock: () => withError('readFileSync', 'EBUSY', file, () => acquireLock(file)).r,
                stages: [{
                    name: 'a',
                    run: () => {
                        ran++
                    }
                }]
            })
            const r = await runPipeline(p, { log: L.log })
            assert.equal(r.lockSkipped, true)
            assert.equal(r.lockCode, 'EBUSY')
            assert.deepEqual([r.ok, r.stopped, r.stopReason], [true, true, '另一個執行中（無法讀取鎖檔，系統錯誤碼 EBUSY）'])
            assert.equal(ran, 0)
            assert.deepEqual(L.of('error'), ['管道[j] 略過本輪：另一個執行中（無法讀取鎖檔，系統錯誤碼 EBUSY）'])
            assert.deepEqual(L.of('warn'), [])
            fs.rmSync(file)
            const again = await runPipeline(p)
            assert.equal(again.ok, true)
            assert.equal(again.lockCode, '')
            assert.equal(ran, 1)
        })

        it('[pipe:一般占用] 結果不帶 code,或 code 非字串、為空字串者:該行為 warn,lockCode 為空字串(對照)', async () => {
            const got = []
            for (const lock of [() => acquireLock(FILE), () => ({ ok: false, message: 'busy', code: 5 }), () => ({ ok: false, message: 'busy', code: '' }), () => undefined]) {
                const L = mkLog()
                const r = await runPipeline(definePipeline({ name: 'j', lock, stages: oneStage }), { log: L.log })
                assert.equal(r.lockCode, '')
                assert.deepEqual(L.of('error'), [])
                got.push(...L.of('warn').map((m) => m.replace(/（pid.*$/, '')))
            }
            assert.deepEqual(got, ['管道[j] 略過本輪：另一個執行中', '管道[j] 略過本輪：busy', '管道[j] 略過本輪：busy', '管道[j] 略過本輪：未取得執行鎖'])
        })

        it('[pipe:釋放失敗] 內建鎖刪不掉 → 記「釋放執行鎖失敗」之 warn 一則,本次結果不受影響', async () => {
            const file = path.join(TMP, 'pipe-rel.lock')
            const L = mkLog()
            const K = inject('unlinkSync', 'EIO', file)
            let r
            try {
                r = await runPipeline(definePipeline({ name: 'j', lock: () => acquireLock(file), stages: oneStage }), { log: L.log })
            }
            finally {
                K.restore()
            }
            assert.equal(r.ok, true)
            assert.equal(K.hits(), 1)
            assert.deepEqual(L.of('warn'), [`管道[j] 釋放執行鎖失敗：鎖檔未能刪除（系統錯誤碼 EIO，${file}）`])
            fs.unlinkSync(file)
        })

        it('[pipe:背景釋放失敗] 逾時之階段落定後才釋放而刪不掉 → 記同一則 warn,不記「執行鎖已釋放」', async () => {
            const file = path.join(TMP, 'pipe-bg.lock')
            const L = mkLog()
            const w = defer()
            await runPipeline(definePipeline({ name: 'j', lock: () => acquireLock(file), stages: [{ name: 's', timeoutMs: 10, run: () => w.promise }] }), { log: L.log })
            const K = inject('unlinkSync', 'EIO', file)
            try {
                w.resolve()
                assert.equal(await L.waitFor('釋放執行鎖失敗'), `管道[j] 釋放執行鎖失敗：鎖檔未能刪除（系統錯誤碼 EIO，${file}）`)
                await new Promise((resolve) => setImmediate(resolve))
            }
            finally {
                K.restore()
            }
            assert.equal(L.lines.some((x) => x.msg.includes('執行鎖已釋放')), false)
            fs.unlinkSync(file)
        })

        it('[pipe:路徑很長] 日誌截為 200 字時仍看得到系統錯誤碼:釋放失敗與取鎖拋錯皆同', async () => {
            const file = path.join(TMP, `${'f'.repeat(230 - TMP.length)}.lock`)
            assert.ok(file.length > 230)
            const run = async (f) => {
                const L = mkLog()
                await runPipeline(definePipeline({ name: 'j', lock: () => acquireLock(f), stages: oneStage }), { log: L.log })
                const [line] = [...L.of('warn'), ...L.of('error')]
                assert.equal(line.length, line.indexOf('失敗：') + 3 + 200 + 3, '截為 200 字並補刪節號')
                return line
            }
            const K = inject('unlinkSync', 'EIO', file)
            try {
                assert.ok((await run(file)).startsWith('管道[j] 釋放執行鎖失敗：鎖檔未能刪除（系統錯誤碼 EIO，'))
            }
            finally {
                K.restore()
            }
            // 父層為檔案而建不出鎖檔:系統之原訊息即以錯誤碼起首
            assert.match(await run(path.join(file, 'x.lock')), /^管道\[j\] 取得執行鎖失敗：E[A-Z]+: /)
            fs.unlinkSync(file)
        })

        it('[pipe:自訂鎖之釋放結果] 回 { ok:false } 為失敗(非同步亦同,沒有 message 者以「未知原因」代之);回 undefined、其他值、{ ok:true }、{} 者為成功', async () => {
            const run = async (release) => {
                const L = mkLog()
                await runPipeline(definePipeline({ name: 'j', lock: () => ({ ok: true, release }), stages: oneStage }), { log: L.log })
                return L.of('warn')
            }
            assert.deepEqual(await run(() => ({ ok: false, message: 'm1' })), ['管道[j] 釋放執行鎖失敗：m1'])
            assert.deepEqual(await run(async () => ({ ok: false })), ['管道[j] 釋放執行鎖失敗：未知原因'])
            for (const v of [undefined, null, true, false, { ok: true }, {}]) assert.deepEqual(await run(() => v), [])
        })

        it('[pipe:取鎖拋錯] 資料夾不可寫致建不出鎖檔 → 記為取鎖失敗而非略過(對照)', async () => {
            const file = path.join(TMP, 'pipe-deny.lock')
            const L = mkLog()
            const K = inject('openSync', 'EACCES', file)
            let r
            try {
                r = await runPipeline(definePipeline({ name: 'j', lock: () => acquireLock(file), stages: oneStage }), { log: L.log })
            }
            finally {
                K.restore()
            }
            assert.deepEqual([r.ok, r.aborted, r.lockSkipped, r.lockCode], [false, true, false, ''])
            assert.deepEqual(L.of('error'), ['管道[j] 取得執行鎖失敗：injected'])
        })
    })
})
