// unit-timeout-lock.test.mjs — 階段逾時之取消通知(signal)與其監聽器之移除、未落定之登記(report.unsettled)、執行鎖保留至落定才釋放
// spec 來源:src/core/definePipeline.mjs 之 JSDoc〈逾時之階段與執行鎖〉;規則帳本 R13
// 同步方式:逾時之階段以測試手動完成之 Promise 控制;鎖之釋放以替身 release 被呼叫或日誌「執行鎖已釋放」為訊號,不以等待時間同步
// 執行:npx mocha --no-parallel test/unit-timeout-lock.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { getEventListeners } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { mkLog, defer, errOf, runInline } from './tools/testKit.mjs'

const { definePipeline, runPipeline, defineStage, acquireLock, inspectLock } = WDataPipeline

const TMP = path.resolve(`test/_tmp/timeout-lock-${process.pid}`)
const RELEASED = '執行鎖已釋放'

//替身鎖:記錄 release 次數,released 為第一次釋放之訊號
function fakeLock() {
    const first = defer()
    const L = { n: 0, released: first.promise }
    L.lock = () => ({
        ok: true,
        message: '',
        release: () => {
            L.n++
            first.resolve()
        }
    })
    return L
}

//讓已排入之微任務與 setImmediate 皆跑完(只用於「尚未釋放」之否定斷言)
const flush = async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve))
}

//掛在 signal 上之中止監聽器數
const nOn = (signal) => getEventListeners(signal, 'abort').length


describe('unit-timeout-lock', function() {

    before(function() {
        fs.rmSync(TMP, { recursive: true, force: true })
        fs.mkdirSync(TMP, { recursive: true })
    })

    after(function() {
        fs.rmSync(TMP, { recursive: true, force: true })
    })

    describe('執行鎖保留至逾時之階段落定', function() {

        it('[lock:真實鎖] 逾時未落定時第二輪 lockSkipped,其階段不執行;落定後鎖檔消失,第三輪正常執行', async () => {
            const file = path.join(TMP, 'a.lock')
            const L = mkLog()
            const work = defer()
            const wrote = []
            const lock = () => acquireLock(file, { staleMs: 3600000 })
            const r1 = await runPipeline(definePipeline({
                name: 'j',
                lock,
                stages: [{
                    name: 'slow',
                    timeoutMs: 20,
                    run: async () => {
                        await work.promise
                        wrote.push('甲晚到')
                    }
                }]
            }), { log: L.log })
            assert.equal(r1.stages[0].reason, 'timeout')
            assert.deepEqual(r1.unsettled, ['slow'])
            assert.equal(inspectLock(file).state, 'self')

            const again = definePipeline({ name: 'j', lock, stages: [{ name: 'w', run: () => wrote.push('乙') }] })
            const r2 = await runPipeline(again)
            assert.equal(r2.lockSkipped, true)
            assert.deepEqual(r2.unsettled, [])
            assert.deepEqual(wrote, [])

            work.resolve()
            await L.waitFor(RELEASED)
            assert.equal(fs.existsSync(file), false)
            const r3 = await runPipeline(again)
            assert.equal(r3.lockSkipped, false)
            assert.deepEqual(wrote, ['甲晚到', '乙'])
        })

        it('[lock:日誌] error 與 info 各恰一則,字面逐字;error 先於 onEnd,工作未落定時 onEnd 當下尚未釋放', async () => {
            const L = mkLog()
            const K = fakeLock()
            const w1 = defer()
            const w2 = defer()
            let atEnd = null
            const report = await runPipeline(definePipeline({
                name: 'j',
                lock: K.lock,
                onEnd: (r) => {
                    atEnd = { unsettled: [...r.unsettled], released: K.n, errors: L.of('error').length }
                },
                stages: [
                    { name: 's1', timeoutMs: 10, onError: 'continue', run: () => w1.promise },
                    { name: 's2', timeoutMs: 10, onError: 'continue', run: () => w2.promise },
                ],
            }), { log: L.log })
            assert.deepEqual(atEnd, { unsettled: ['s1', 's2'], released: 0, errors: 1 })
            assert.deepEqual(L.of('error'), ['管道[j] 仍有逾時而未落定之階段（s1、s2），執行鎖保留至其落定後才釋放，其間後續各輪會略過'])
            assert.equal(report.ok, true)
            w1.resolve()
            w2.resolve()
            await L.waitFor(RELEASED)
            assert.deepEqual(L.of('info').filter((m) => m.includes('已釋放')), ['管道[j] 逾時之階段已全部落定，執行鎖已釋放'])
            assert.equal(K.n, 1)
            assert.deepEqual(report.unsettled, ['s1', 's2'], '為返回當時之清單,其後不再更動')
        })

        it('[lock:onEnd 不完成] onEnd 永不落定而階段已落定 → 仍於背景釋放,release 恰 1 次', async () => {
            const L = mkLog()
            const K = fakeLock()
            const w = defer()
            const entered = defer()
            let returned = false
            runPipeline(definePipeline({
                name: 'j',
                lock: K.lock,
                onEnd: () => {
                    entered.resolve()
                    return new Promise(() => {})
                },
                stages: [{ name: 's', timeoutMs: 10, run: () => w.promise }],
            }), { log: L.log }).then(() => {
                returned = true
            })
            await entered.promise
            await flush()
            assert.equal(K.n, 0, '工作未落定')
            w.resolve()
            await flush()
            assert.equal(K.n, 1)
            assert.deepEqual(L.of('info').filter((m) => m.includes(RELEASED)), ['管道[j] 逾時之階段已全部落定，執行鎖已釋放'])
            assert.equal(returned, false)
        })

        it('[lock:後落定者決定] 兩段先後逾時:第一段落定時不釋放,第二段落定後恰釋放一次', async () => {
            const K = fakeLock()
            const w1 = defer()
            const w2 = defer()
            await runPipeline(definePipeline({
                name: 'j',
                lock: K.lock,
                stages: [
                    { name: 's1', timeoutMs: 10, onError: 'continue', run: () => w1.promise },
                    { name: 's2', timeoutMs: 10, onError: 'continue', run: () => w2.promise },
                ]
            }))
            w1.resolve()
            await flush()
            assert.equal(K.n, 0)
            w2.resolve()
            await K.released
            await flush()
            assert.equal(K.n, 1)
        })

        it('[lock:其一已落定] 返回前已落定者不列入 unsettled', async () => {
            const K = fakeLock()
            const w1 = defer()
            const w2 = defer()
            const report = await runPipeline(definePipeline({
                name: 'j',
                lock: K.lock,
                stages: [
                    { name: 's1', timeoutMs: 10, onError: 'continue', run: () => w1.promise },
                    {
                        name: 's2',
                        onError: 'continue',
                        run: async () => {
                            w1.resolve()
                            await flush()
                        }
                    },
                    { name: 's3', timeoutMs: 10, run: () => w2.promise },
                ]
            }))
            assert.deepEqual(report.unsettled, ['s3'])
            w2.resolve()
            await K.released
        })

        it('[lock:事後 reject] 逾時之階段晚到之 reject 不成為未處理之 rejection,鎖照樣釋放(子行程離開碼 0、標準錯誤為空)', async () => {
            const r = await runInline(`
                let release
                const released = new Promise((r) => { release = r })
                let fail
                const work = new Promise((_, rej) => { fail = rej })
                let n = 0
                const p = WDP.definePipeline({ name: 'j', lock: () => ({ ok: true, release: () => { n++; release() } }), stages: [{ name: 's', timeoutMs: 10, run: () => work }] })
                const report = await WDP.runPipeline(p)
                const before = n
                fail(new Error('late'))
                await released
                await new Promise((resolve) => setImmediate(resolve))
                console.log(JSON.stringify([report.unsettled, before, n]))
            `)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.equal(r.out.trim(), '[["s"],0,1]')
        })

        it('[lock:無鎖且無父] 無執行鎖者 unsettled 照列,不記鎖之日誌;晚到之 reject 亦不外流', async () => {
            const r = await runInline(`
                let fail
                const work = new Promise((_, rej) => { fail = rej })
                const lines = []
                const log = { info: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m) }
                const report = await WDP.runPipeline(WDP.definePipeline({ name: 'j', stages: [{ name: 's', timeoutMs: 10, run: () => work }] }), { log })
                fail(new Error('late'))
                await new Promise((resolve) => setImmediate(resolve))
                console.log(JSON.stringify([report.unsettled, lines.filter((m) => m.includes('執行鎖')).length]))
            `)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.equal(r.out.trim(), '[["s"],0]')
        })

        it('[lock:釋放失敗] 背景釋放拋錯(同步與 reject)→ 記 warn,不記「已釋放」,不成為未處理之 rejection', async () => {
            for (const release of [() => {
                throw new Error('rel-boom')
            }, async () => {
                throw new Error('rel-boom')
            }]) {
                const L = mkLog()
                const w = defer()
                await runPipeline(definePipeline({ name: 'j', lock: () => ({ ok: true, release }), stages: [{ name: 's', timeoutMs: 10, run: () => w.promise }] }), { log: L.log })
                assert.deepEqual(L.of('warn'), [])
                w.resolve()
                assert.equal(await L.waitFor('釋放執行鎖失敗'), '管道[j] 釋放執行鎖失敗：rel-boom')
                await flush()
                assert.equal(L.lines.some((x) => x.msg.includes(RELEASED)), false)
            }
        })

        it('[lock:日誌實作拋錯] error 方法拋錯者照常回報結果(R22),並於落定後釋放鎖;背景之 info 拋錯不成為未處理之 rejection(子行程)', async () => {
            const r = await runInline(`
                let done
                const work = new Promise((r) => { done = r })
                let hit
                let n = 0
                const released = new Promise((r) => { hit = r })
                const log = {
                    info: (m) => { if (m.includes('已釋放')) throw new Error('info-boom') },
                    warn: () => {},
                    error: (m) => { if (m.includes('未落定')) throw new Error('log-boom') },
                }
                const p = WDP.definePipeline({ name: 'j', lock: () => ({ ok: true, release: () => { n++; hit() } }), stages: [{ name: 's', timeoutMs: 10, run: () => work }] })
                const msg = await WDP.runPipeline(p, { log }).then(() => 'resolved', (e) => e.message)
                done()
                await released
                await new Promise((resolve) => setImmediate(resolve))
                console.log(msg, n)
            `)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.equal(r.out.trim(), 'resolved 1', '不以日誌之錯誤 reject,釋放恰 1 次')
        })

        it('[lock:以落定判定] 階段自己拋出 code 為 TIMEOUT 之錯誤(已落定)→ unsettled 為空,返回前已釋放,signal 未中止(對照)', async () => {
            const K = fakeLock()
            let sig = null
            const report = await runPipeline(definePipeline({
                name: 'j',
                lock: K.lock,
                stages: [{
                    name: 's',
                    timeoutMs: 5000,
                    run: async (ctx, o) => {
                        sig = o?.signal
                        throw Object.assign(new Error('上游逾時'), { code: 'TIMEOUT' })
                    }
                }]
            }))
            assert.equal(report.stages[0].reason, 'timeout')
            assert.deepEqual(report.unsettled, [])
            assert.equal(K.n, 1)
            assert.equal(sig.aborted, false)
        })

        it('[lock:同步拋錯] run 同步拋錯者 unsettled 為空,返回前已釋放', async () => {
            const K = fakeLock()
            const report = await runPipeline(definePipeline({
                name: 'j',
                lock: K.lock,
                stages: [{
                    name: 's',
                    timeoutMs: 5000,
                    run: () => {
                        throw new Error('sync')
                    }
                }]
            }))
            assert.equal(report.stages[0].error.message, 'sync')
            assert.deepEqual(report.unsettled, [])
            assert.equal(K.n, 1)
        })

        it('[lock:無逾時] 成功、取鎖失敗、未取得鎖之 report 皆帶 unsettled:[];成功者返回前已釋放', async () => {
            const K = fakeLock()
            const stages = [{ name: 's', run: () => 1 }]
            const ok = await runPipeline(definePipeline({ name: 'j', lock: K.lock, stages }))
            assert.deepEqual(ok.unsettled, [])
            assert.equal(K.n, 1)
            const broken = await runPipeline(definePipeline({
                name: 'j',
                lock: () => {
                    throw new Error('disk')
                },
                stages
            }))
            assert.equal(broken.aborted, true)
            assert.deepEqual(broken.unsettled, [])
            const busy = await runPipeline(definePipeline({ name: 'j', lock: () => ({ ok: false, message: 'busy' }), stages }))
            assert.equal(busy.lockSkipped, true)
            assert.deepEqual(busy.unsettled, [])
        })
    })

    describe('照 signal 收工者不扣鎖', function() {

        let server = null
        let url = ''

        before(async function() {
            server = http.createServer(() => {}) // 收下請求而永不回應
            await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
            url = `http://127.0.0.1:${server.address().port}/`
        })

        after(async function() {
            server.closeAllConnections()
            await new Promise((resolve) => server.close(resolve))
        })

        //以 async 函數等待標準 API:其 reject 要經數層 Promise 才落定
        const ways = {
            'await fetch': async (ctx, { signal }) => {
                await fetch(url, { signal })
            },
            'await timers/promises': async (ctx, { signal }) => {
                await sleep(60000, null, { signal })
            },
            '多層 async 函數': async (ctx, { signal }) => {
                const deep = async (n) => n > 0 ? await deep(n - 1) : await sleep(60000, null, { signal })
                try {
                    return await deep(20)
                }
                finally {
                    await null
                }
            },
        }

        for (const [label, run] of Object.entries(ways)) {
            it(`[coop:${label}] 逾時後 unsettled 為空,鎖於返回前釋放,不記 error;為整條子管道逾時者亦同`, async () => {
                const stage = { name: 's', timeoutMs: 40, onError: 'continue', run }
                const inner = definePipeline({ name: 'in', timeoutMs: 40, onError: 'continue', stages: [{ name: 's', onError: 'continue', run }] })
                for (const st of [stage, inner]) {
                    const L = mkLog()
                    const K = fakeLock()
                    const report = await runPipeline(definePipeline({ name: 'j', lock: K.lock, stages: [st] }), { log: L.log })
                    assert.equal(report.stages[0].reason, 'timeout')
                    assert.deepEqual(report.unsettled, [])
                    assert.equal(K.n, 1)
                    assert.deepEqual(L.of('error'), [])
                }
            })
        }

        it('[coop:不理會者] 與照 signal 收工者同一輪逾時:只有不理會 signal 者列入 unsettled,鎖保留至其落定', async () => {
            const K = fakeLock()
            const w = defer()
            const report = await runPipeline(definePipeline({
                name: 'j',
                lock: K.lock,
                stages: [
                    { name: 'deaf', timeoutMs: 20, onError: 'continue', run: () => w.promise },
                    { name: 'coop', timeoutMs: 40, onError: 'continue', run: ways['await fetch'] },
                ]
            }))
            assert.deepEqual(report.unsettled, ['deaf'])
            await flush()
            assert.equal(K.n, 0)
            w.resolve()
            await K.released
        })

        it('[coop:無逾時] 沒有未落定者時不讓出事件迴圈:返回早於先排入之 setImmediate(對照)', async () => {
            const order = []
            const imm = new Promise((resolve) => setImmediate(() => resolve(order.push('immediate'))))
            await runPipeline(definePipeline({ name: 'j', lock: fakeLock().lock, stages: [{ name: 's', run: async () => 1 }] }))
            order.push('returned')
            await imm
            assert.deepEqual(order, ['returned', 'immediate'])
        })
    })

    describe('子管道', function() {

        it('[nested:子段逾時] 鎖在父管道:unsettled 為 in/slow(子管道自身之 report 為 slow),父鎖保留至其落定', async () => {
            const L = mkLog()
            const K = fakeLock()
            const w = defer()
            const inner = definePipeline({ name: 'in', onError: 'continue', stages: [{ name: 'slow', timeoutMs: 10, run: () => w.promise }] })
            const report = await runPipeline(definePipeline({ name: 'out', lock: K.lock, stages: [inner] }), { log: L.log })
            assert.deepEqual(report.unsettled, ['in/slow'])
            assert.deepEqual(report.stages[0].result.unsettled, ['slow'])
            assert.deepEqual(L.of('error').filter((m) => m.includes('未落定')), ['管道[out] 仍有逾時而未落定之階段（in/slow），執行鎖保留至其落定後才釋放，其間後續各輪會略過'])
            await flush()
            assert.equal(K.n, 0)
            w.resolve()
            await K.released
        })

        it('[nested:三層] 名稱逐層以 / 串接,各層之鎖皆保留至落定', async () => {
            const K1 = fakeLock()
            const K2 = fakeLock()
            const w = defer()
            const c = definePipeline({ name: 'c', onError: 'continue', stages: [{ name: 'slow', timeoutMs: 10, run: () => w.promise }] })
            const b = definePipeline({ name: 'b', lock: K2.lock, stages: [c] })
            const report = await runPipeline(definePipeline({ name: 'a', lock: K1.lock, stages: [b] }))
            assert.deepEqual(report.unsettled, ['b/c/slow'])
            assert.deepEqual(report.stages[0].result.unsettled, ['c/slow'])
            await flush()
            assert.deepEqual([K1.n, K2.n], [0, 0])
            w.resolve()
            await Promise.all([K1.released, K2.released])
        })

        it('[nested:整個子管道逾時] unsettled 為 in;子管道之後段以「已中止」略過、always 段照跑,全部落定後才釋放', async () => {
            const K = fakeLock()
            const w = defer()
            const innerEnd = defer()
            const ran = []
            const inner = definePipeline({
                name: 'in',
                timeoutMs: 20,
                onEnd: (r) => innerEnd.resolve(r),
                stages: [
                    {
                        name: 's1',
                        run: async () => {
                            await w.promise
                            ran.push('s1')
                        }
                    },
                    { name: 's2', run: () => ran.push('s2') },
                    { name: 's3', always: true, run: () => ran.push(`s3:${K.n}`) },
                ],
            })
            const report = await runPipeline(definePipeline({ name: 'out', lock: K.lock, stages: [inner] }))
            assert.deepEqual(report.unsettled, ['in'])
            assert.deepEqual(ran, [])
            w.resolve()
            const r = await innerEnd.promise
            assert.deepEqual(r.stages.map((s) => `${s.name}:${s.status}:${s.reason}`), ['s1:ok:', 's2:skip:已中止', 's3:ok:'])
            assert.deepEqual(ran, ['s1', 's3:0'])
            await K.released
            assert.equal(K.n, 1)
        })

        it('[nested:返回後才逾時] 父層返回後子管道內之階段才逾時,且子管道先落定:該階段落定前釋放 0 次,落定後恰 1 次;其間第二輪 lockSkipped', async () => {
            const file = path.join(TMP, 'late.lock')
            const L = mkLog()
            const w = defer()
            const innerEnd = defer()
            let released = 0
            const lock = () => {
                const k = acquireLock(file, { staleMs: 3600000 })
                return k.ok
                    ? {
                        ...k,
                        release: () => {
                            released++
                            k.release()
                        }
                    }
                    : k
            }
            const inner = definePipeline({
                name: 'in',
                timeoutMs: 20,
                onEnd: (r) => innerEnd.resolve(r),
                stages: [{ name: 'slow', timeoutMs: 120, run: () => w.promise }],
            })
            const report = await runPipeline(definePipeline({ name: 'out', lock, stages: [inner] }), { log: L.log })
            assert.deepEqual(report.unsettled, ['in'], '返回當時只登記了子管道')
            const r = await innerEnd.promise
            assert.deepEqual(r.unsettled, ['slow'])
            await flush()
            assert.equal(released, 0, '子管道已落定而 slow 未落定:不得釋放')
            const second = await runPipeline(definePipeline({ name: 'out', lock, stages: [{ name: 'x', run: () => 1 }] }))
            assert.equal(second.lockSkipped, true)
            w.resolve()
            await L.waitFor(RELEASED)
            assert.equal(released, 1)
            assert.deepEqual(report.unsettled, ['in'])
        })
    })

    describe('取消通知(signal)', function() {

        it('[signal:逾時] 逾時之階段收到中止(原因為逾時錯誤);未逾時者於他段逾時與管道收尾後仍未中止', async () => {
            const sig = {}
            const w = defer()
            const take = (name, r) => (ctx, { signal }) => {
                sig[name] = signal
                return r
            }
            await runPipeline(definePipeline({
                name: 'j',
                stages: [
                    { name: 'a', run: take('a', 1) },
                    { name: 'b', timeoutMs: 10, onError: 'continue', run: take('b', w.promise) },
                    { name: 'c', run: take('c', 1) },
                    {
                        name: 'd',
                        run: () => {
                            throw new Error('x')
                        }
                    },
                    { name: 'e', always: true, run: take('e', 1) },
                ]
            }))
            assert.deepEqual(Object.fromEntries(Object.entries(sig).map(([k, s]) => [k, s.aborted])), { a: false, b: true, c: false, e: false })
            assert.equal(sig.b.reason.code, 'TIMEOUT')
            assert.equal(new Set(Object.values(sig)).size, 4, '每段各一個 signal')
            w.resolve()
        })

        it('[signal:回應者即時落定] 逾時當下回應 signal 而收工者,返回時已落定:unsettled 為空,鎖於返回前釋放', async () => {
            const K = fakeLock()
            const report = await runPipeline(definePipeline({
                name: 'j',
                lock: K.lock,
                stages: [{
                    name: 's',
                    timeoutMs: 10,
                    run: (ctx, { signal }) => new Promise((resolve, reject) => {
                        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
                    })
                }]
            }))
            assert.equal(report.stages[0].reason, 'timeout')
            assert.deepEqual(report.unsettled, [])
            assert.equal(K.n, 1)
        })

        it('[signal:外部中止] 執行中之一般段同時收到;其後之 always 段 signal 未中止而 ctx.signal 已中止', async () => {
            const ac = new AbortController()
            const got = {}
            const report = await runPipeline(definePipeline({
                name: 'j',
                stages: [
                    {
                        name: 'a',
                        run: (ctx, { signal }) => {
                            got.before = signal.aborted
                            ac.abort(new Error('stop'))
                            got.after = signal.aborted
                            got.reason = signal.reason.message
                        }
                    },
                    {
                        name: 'b',
                        run: () => {
                            got.b = true
                        }
                    },
                    {
                        name: 'c',
                        always: true,
                        run: (ctx, { signal }) => {
                            got.c = [signal.aborted, ctx.signal.aborted]
                        }
                    },
                ]
            }), { signal: ac.signal })
            assert.deepEqual(got, { before: false, after: true, reason: 'stop', c: [false, true] })
            assert.equal(report.stages[1].reason, '已中止')
        })

        it('[signal:always 段執行中才外部中止] 該段之 signal 不中止(ctx.signal 已中止),照常完成', async () => {
            const ac = new AbortController()
            let got = null
            const report = await runPipeline(definePipeline({
                name: 'j',
                stages: [{
                    name: 'a',
                    always: true,
                    run: async (ctx, { signal }) => {
                        ac.abort()
                        await null
                        got = [signal.aborted, ctx.signal.aborted]
                    }
                }]
            }), { signal: ac.signal })
            assert.deepEqual(got, [false, true])
            assert.equal(report.stages[0].status, 'ok')
        })

        it('[signal:always 段自己逾時] 收到中止', async () => {
            let sig = null
            const w = defer()
            const report = await runPipeline(definePipeline({
                name: 'j',
                stages: [{
                    name: 'a',
                    always: true,
                    timeoutMs: 10,
                    run: (ctx, o) => {
                        sig = o.signal
                        return w.promise
                    }
                }]
            }))
            assert.equal(report.stages[0].reason, 'timeout')
            assert.equal(sig.aborted, true)
            w.resolve()
        })

        it('[signal:自製物件] ctx.signal 為 { aborted } 物件者不拋錯:false 各段照跑且 signal 為真正之 AbortSignal;true 非 always 段以「已中止」略過(對照);子管道沿用之', async () => {
            for (const [aborted, want] of [[false, ['ok', 'ok', 'ok']], [true, ['skip', 'skip', 'ok']]]) {
                const own = { aborted }
                const seen = []
                const inner = definePipeline({ name: 'in', stages: [{ name: 'x', run: (ctx) => seen.push(ctx.signal === own) }] })
                const report = await runPipeline(definePipeline({
                    name: 'j',
                    stages: [
                        { name: 'a', run: (ctx, o) => seen.push(o?.signal instanceof AbortSignal) },
                        inner,
                        { name: 'b', always: true, run: (ctx, o) => seen.push(o?.signal?.aborted) },
                    ]
                }), { signal: own })
                assert.deepEqual(report.stages.map((s) => s.status), want)
                assert.equal(report.stages[0].reason, aborted ? '已中止' : '')
                assert.deepEqual(seen, aborted ? [false] : [true, true, false])
            }
        })

        it('[signal:自製物件之限制] 子管道內之階段收不到父層之逾時通知(README 所載);給真正之 AbortSignal 者收得到(對照)', async () => {
            for (const [signal, want] of [[{ aborted: false }, false], [new AbortController().signal, true]]) {
                const w = defer()
                const end = defer()
                let got = null
                const inner = definePipeline({
                    name: 'in',
                    timeoutMs: 10,
                    onEnd: () => end.resolve(),
                    stages: [{
                        name: 'x',
                        run: async (ctx, o) => {
                            await w.promise
                            got = o.signal.aborted
                        }
                    }]
                })
                await runPipeline(definePipeline({ name: 'j', stages: [inner] }), { signal })
                w.resolve()
                await end.promise
                assert.equal(got, want)
            }
        })

        it('[signal:重包未轉交] 以 run(ctx) 重包子管道而不轉交第二參數:外部中止仍傳得到,子管道後段以「已中止」略過(對照)', async () => {
            const ac = new AbortController()
            const inner = definePipeline({ name: 'in', stages: [{ name: 'x', run: () => ac.abort() }, { name: 'y', run: () => 1 }] })
            const wrapped = {
                ...inner,
                run: function(ctx) {
                    return inner.run.call(this, ctx)
                }
            }
            const report = await runPipeline(definePipeline({ name: 'j', stages: [wrapped] }), { signal: ac.signal })
            assert.equal(report.stages[0].result.stages[1].reason, '已中止')
        })

        it('[signal:子管道之 ctx.signal] 父層逾時與外部中止任一到達即中止;always 子管道於外部中止後其一般段仍以「已中止」略過', async () => {
            // 外部中止(子管道為 always 段,收到之 signal 不含外部中止)
            const ac = new AbortController()
            const ran = []
            const inner = definePipeline({ name: 'in', always: true, stages: [{ name: 'x', run: () => ran.push('x') }, { name: 'y', always: true, run: (ctx) => ran.push(ctx.signal.aborted) }] })
            const r1 = await runPipeline(definePipeline({ name: 'j', stages: [{ name: 'a', run: () => ac.abort() }, inner] }), { signal: ac.signal })
            assert.deepEqual(ran, [true])
            assert.equal(r1.stages[1].result.stages[0].reason, '已中止')
            // 父層逾時(外部未給 signal、外部有給而未中止)
            for (const signal of [undefined, new AbortController().signal]) {
                const w = defer()
                const end = defer()
                let at = null
                const sub = definePipeline({
                    name: 'in',
                    timeoutMs: 10,
                    onEnd: (r) => end.resolve(r),
                    stages: [{
                        name: 'x',
                        run: async (ctx, o) => {
                            await w.promise
                            at = [ctx.signal.aborted, o.signal.aborted]
                        }
                    }]
                })
                await runPipeline(definePipeline({ name: 'j', stages: [sub] }), { signal })
                w.resolve()
                await end.promise
                assert.deepEqual(at, [true, true])
            }
        })

        it('[signal:原因] 子管道內之階段收到之 reason 即外部所給之同一物件;進入子管道前已中止者立即以同一 reason 中止', async () => {
            const why = new Error('stop')
            const ac = new AbortController()
            const got = []
            const inner = (name, always, run) => definePipeline({ name, always, stages: [{ name: 'x', always, run }] })
            await runPipeline(definePipeline({
                name: 'j',
                stages: [
                    inner('i1', false, (ctx, { signal }) => {
                        ac.abort(why)
                        got.push(signal.reason, ctx.signal.reason)
                    }),
                    inner('i2', true, (ctx) => {
                        got.push(ctx.signal.aborted, ctx.signal.reason)
                    }),
                ]
            }), { signal: ac.signal })
            assert.equal(got.length, 4)
            assert.equal(got[0], why)
            assert.equal(got[1], why)
            assert.equal(got[2], true)
            assert.equal(got[3], why)
        })

        it('[signal:直接呼叫 run] 管道之 run(ctx) 不帶第二參數、帶 null 皆可;失敗拋 PipelineError', async () => {
            const p = definePipeline({ name: 'j', stages: [{ name: 'a', run: (ctx) => ctx.signal }] })
            assert.equal((await p.run()).stages[0].result, undefined)
            assert.equal((await p.run(undefined, null)).stages[0].result, undefined)
            const ac = new AbortController()
            assert.equal((await p.run(undefined, { signal: ac.signal })).stages[0].result, ac.signal)
            const bad = definePipeline({
                name: 'j',
                stages: [defineStage({
                    name: 'a',
                    run: () => {
                        throw new Error('x')
                    }
                })]
            })
            assert.equal((await errOf(() => bad.run())).code, 'PIPELINE')
        })
    })

    describe('外部 signal 上之監聽器', function() {

        it('[listener:每輪歸零] 成功、同步拋錯、reject、when 不成立與拋錯、子管道、always 段:執行中有轉接(always 段無),每輪結束為 0', async () => {
            const ac = new AbortController()
            const n = () => nOn(ac.signal)
            let seen = []
            const see = () => {
                seen.push(n() > 0)
            }
            const bad = () => {
                throw new Error('x')
            }
            const p = definePipeline({
                name: 'j',
                stages: [
                    { name: 'a', run: see },
                    { name: 'b', onError: 'continue', run: bad },
                    { name: 'b2', run: () => seen.push(n()) },
                    { name: 'c', onError: 'continue', run: async () => bad() },
                    { name: 'd', when: () => false, run: see },
                    { name: 'e', onError: 'continue', when: bad, run: see },
                    { name: 'f', timeoutMs: 5000, run: see },
                    definePipeline({ name: 'in', stages: [{ name: 'x', run: see }, { name: 'y', run: bad }], onError: 'continue' }),
                    { name: 'g', always: true, run: see },
                ],
            })
            for (let i = 0; i < 3; i++) {
                seen = []
                await runPipeline(p, { signal: ac.signal })
                assert.deepEqual(seen, [true, 1, true, true, false])
                assert.equal(n(), 0, `第 ${i + 1} 輪結束`)
            }
        })

        it('[listener:逾時] 逾時而未落定之階段與整條子管道:全部落定後為 0', async () => {
            const ac = new AbortController()
            const w = defer()
            const end = defer()
            const slow = { name: 'slow', timeoutMs: 10, onError: 'continue', run: () => w.promise }
            const inner = definePipeline({ name: 'in', timeoutMs: 30, onEnd: () => end.resolve(), stages: [{ name: 'x', run: () => w.promise }] })
            const report = await runPipeline(definePipeline({ name: 'j', onError: 'continue', stages: [slow, definePipeline({ name: 'mid', stages: [slow] }), inner] }), { signal: ac.signal })
            assert.deepEqual(report.unsettled, ['slow', 'mid/slow', 'in'])
            w.resolve()
            await end.promise
            await flush()
            assert.equal(nOn(ac.signal), 0)
        })

        it('[listener:落定前] 子管道返回而其階段未落定:外部中止仍傳得到該階段之 ctx.signal', async () => {
            const ac = new AbortController()
            const w = defer()
            let ctx = null
            const inner = definePipeline({
                name: 'in',
                stages: [{
                    name: 'slow',
                    timeoutMs: 10,
                    onError: 'continue',
                    run: (c) => {
                        ctx = c
                        return w.promise
                    }
                }]
            })
            const report = await runPipeline(definePipeline({ name: 'j', stages: [inner] }), { signal: ac.signal })
            assert.deepEqual(report.unsettled, ['in/slow'])
            assert.equal(ctx.signal.aborted, false)
            const why = new Error('stop')
            ac.abort(why)
            assert.equal(ctx.signal.reason, why)
            w.resolve()
            await flush()
            assert.equal(nOn(ac.signal), 0)
        })
    })
})
