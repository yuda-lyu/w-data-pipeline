import assert from 'assert/strict'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { openCollection, withCollections } from '../src/dedup/openCollection.mjs'


//規則帳本 R22: 記錄器之方法拋錯或回傳之Promise被拒者不外流, 進行中之工作照常完成; 各方法恆回傳undefined

let { definePipeline, runPipeline, normalizeLogger, nullLogger, createSeenStore, runListFetch, runDetailFetch, createFetcherRegistry } = WDataPipeline

let METHODS = ['info', 'warn', 'error', 'debug']

let boom = () => {
    throw new Error('logger disk full')
}
let reject = () => Promise.reject(new Error('logger pipe closed'))

//mkBad, 四個方法皆失敗之記錄器, 並計數: 同步拋錯、回傳被拒之Promise、方法缺漏(fail為null)
let mkBad = (fail) => {
    let st = { n: 0, called: (n) => fail === null ? st.n === 0 : st.n >= n }
    if (fail === null) {
        return { st, log: {} }
    }
    let f = () => {
        st.n++
        return fail()
    }
    return { st, log: { info: f, warn: f, error: f, debug: f } }
}

//unhandled, 執行fun期間未處理之拒絕
let unhandled = async (fun) => {
    let es = []
    let on = (e) => es.push(e)
    let olds = process.listeners('unhandledRejection')
    process.removeAllListeners('unhandledRejection')
    process.on('unhandledRejection', on)
    try {
        await fun()
        await new Promise((resolve) => setImmediate(() => setImmediate(resolve)))
    }
    finally {
        process.removeListener('unhandledRejection', on)
        olds.forEach((f) => process.on('unhandledRejection', f))
    }
    return es
}


describe('unit-logger-throw', function() {

    it('normalizeLogger: 正常之記錄器, 引數與this原樣, 沒有warn者退回info、沒有error者退回warn; 回傳值不交回', function() {
        let got = []
        let log = {
            tag: 'T',
            info(...args) {
                got.push([this.tag, ...args])
                return 'v'
            },
        }
        let r = normalizeLogger(log)
        assert.equal(r.info(1, 'a'), undefined)
        assert.equal(r.warn('b'), undefined)
        assert.equal(r.error('c'), undefined)
        assert.equal(r.debug('d'), undefined)
        assert.deepEqual(got, [['T', 1, 'a'], ['T', 'b'], ['T', 'c']])
    })

    it('normalizeLogger: 回傳兌現之Promise者亦不交回; 每個方法只讀一次', function() {
        let reads = []
        let log = {}
        for (let k of METHODS) {
            Object.defineProperty(log, k, {
                get() {
                    reads.push(k)
                    return async () => k
                },
            })
        }
        let r = normalizeLogger(log)
        assert.deepEqual(reads, METHODS)
        assert.deepEqual(METHODS.map((k) => r[k]('x')), [undefined, undefined, undefined, undefined])
        assert.equal(reads.length, 4)
    })

    it('nullLogger 與補上之方法, 再正規化之後仍為同一個空操作', function() {
        let noop = nullLogger().info
        for (let given of [undefined, null, {}, nullLogger(), normalizeLogger({}), normalizeLogger(nullLogger())]) {
            let r = normalizeLogger(given)
            assert.deepEqual(METHODS.map((k) => r[k] === noop), [true, true, true, true])
        }
        //自己之方法蓋掉一部分者, 其餘仍為空操作(warn 不改為退回 info)
        let r = normalizeLogger({ ...nullLogger(), info: () => {} })
        assert.deepEqual(METHODS.map((k) => r[k] === noop), [false, true, true, true])
    })

    for (let [name, fail] of [['同步拋錯', boom], ['回傳被拒之Promise', reject], ['方法缺漏', null]]) {

        it(`normalizeLogger: ${name}者不外流, 亦無未處理之拒絕`, async function() {
            let { st, log } = mkBad(fail)
            let es = await unhandled(() => {
                let r = normalizeLogger(log)
                for (let k of METHODS) {
                    assert.equal(r[k]('x'), undefined)
                }
            })
            assert.equal(st.n, fail === null ? 0 : 4)
            assert.deepEqual(es, [])
        })

        it(`集合之close與withCollections: 記錄器${name}者, 照常回報並逐一關閉其餘集合, fn之原錯誤不被蓋掉`, async function() {
            let closed = []
            let WOrm = ({ cl }) => ({
                close: async () => {
                    closed.push(cl)
                    if (cl === 'a') {
                        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
                    }
                },
            })
            let { st, log } = mkBad(fail)
            let base = { WOrm, path: './test/_tmp/unused', db: 'd', log }
            let es = await unhandled(async () => {
                assert.deepEqual(await openCollection({ ...base, cl: 'a' }).close(), { ok: false, message: '集合未能正常關閉（cl=a，Error EBUSY）' })
                assert.equal(st.n, fail === null ? 0 : 1, '記錄器確有被呼叫')
                closed.length = 0
                assert.equal(await withCollections({ ...base, cls: { x: 'a', y: 'b' } }, async () => 'v'), 'v')
                assert.deepEqual(closed, ['a', 'b'])
                await assert.rejects(withCollections({ ...base, cls: { x: 'a', y: 'b' } }, async () => {
                    throw new Error('fn')
                }), { message: 'fn' })
            })
            assert.deepEqual(es, [])
        })

        it(`管道: 記錄器${name}者, 鉤子拋錯、階段略過與階段內之記錄皆不影響結果, 執行鎖照常釋放`, async function() {
            let { st, log } = mkBad(fail)
            let released = 0
            let ran = []
            let es = await unhandled(async () => {
                let p = definePipeline({
                    name: 'p',
                    log,
                    lock: () => ({
                        ok: true,
                        release: () => {
                            released++
                            return { ok: false, message: 'busy' }
                        },
                    }),
                    onStart: () => {
                        throw new Error('hook')
                    },
                    stages: [
                        { name: 's1', when: () => false, run: () => ran.push('s1') },
                        {
                            name: 's2',
                            run: async (ctx) => {
                                for (let k of METHODS) {
                                    ran.push(await ctx.log[k]('in stage')) //被拒之Promise交回者, 等候時即使本階段失敗
                                }
                                ran.push('s2')
                            },
                        },
                    ],
                })
                let r = await runPipeline(p)
                assert.equal(r.ok, true)
            })
            assert.deepEqual(ran, [undefined, undefined, undefined, undefined, 's2'])
            assert.equal(released, 1)
            assert.ok(st.called(7), `記錄器確有被呼叫(${st.n})`)
            assert.deepEqual(es, [])
        })

        it(`runPipeline之opt.log: 記錄器${name}者, 子管道與直接執行之階段等候ctx.log皆得undefined`, async function() {
            let { st, log } = mkBad(fail)
            let got = []
            let es = await unhandled(async () => {
                let run = async (ctx) => {
                    for (let k of METHODS) {
                        got.push(await ctx.log[k]('x'))
                    }
                    return 'v'
                }
                let sub = definePipeline({ name: 'sub', stages: [{ name: 's', run }] })
                let r = await runPipeline(definePipeline({ name: 'p', stages: [sub] }), { log })
                assert.equal(r.ok, true)
                assert.equal(await runPipeline(WDataPipeline.defineStage({ name: 's', run }), { log }), 'v')
            })
            assert.deepEqual(got, Array(8).fill(undefined))
            assert.ok(st.called(8), `記錄器確有被呼叫(${st.n})`)
            assert.deepEqual(es, [])
        })

        it(`createSeenStore: 記錄器${name}者, 有項目無法識別時其餘項目照常寫入`, async function() {
            let { st, log } = mkBad(fail)
            let rows = []
            let collection = openCollection({
                WOrm: () => ({
                    insert: async (rs) => rs.map((r) => {
                        rows.push(r.id)
                        return { ok: 1, nInserted: 1 }
                    }),
                    close: async () => {},
                }),
                path: './test/_tmp/unused',
                db: 'd',
                cl: 'c',
            })
            let es = await unhandled(async () => {
                let seen = createSeenStore({ collection, keyOf: 'asis', log })
                let r = await seen.admit([{ title: 't' }, { url: 'https://example.com/1' }])
                assert.deepEqual([r.fresh.length, r.dup, r.invalid.length], [1, 0, 1])
            })
            assert.deepEqual(rows, ['https://example.com/1'])
            assert.equal(st.n, fail === null ? 0 : 1)
            assert.deepEqual(es, [])
        })

        it(`runDetailFetch: 記錄器${name}者, 失敗之項照常列入, 其餘照收, onItem拋錯者仍跑完`, async function() {
            let { st, log } = mkBad(fail)
            let es = await unhandled(async () => {
                let registry = createFetcherRegistry([{
                    id: 'page',
                    role: 'detail',
                    match: () => true,
                    fetch: async (it) => {
                        if (it.url.endsWith('/x')) {
                            throw new Error('fetch')
                        }
                        return { ok: true, text: 'abc', title: 't', links: it.url.endsWith('/l') ? ['https://example.com/2'] : [] }
                    },
                }])
                let onItem = (r) => {
                    if (!r.ok) {
                        throw new Error('onItem')
                    }
                }
                let r = await runDetailFetch({ items: ['x', 'y', 'l'].map((k) => ({ url: `https://example.com/${k}` })), registry, log, onItem })
                assert.deepEqual(r.results.map((x) => x.ok), [false, true, true])
            })
            assert.ok(st.called(4), `記錄器確有被呼叫(${st.n})`)
            assert.deepEqual(es, [])
        })

        it(`runListFetch: 記錄器${name}者, 失敗之來源照常列入, 其餘來源之項目照收`, async function() {
            let { st, log } = mkBad(fail)
            let es = await unhandled(async () => {
                let registry = createFetcherRegistry([{
                    id: 'sim',
                    match: (s) => s.kind === 'sim',
                    fetch: async (s) => {
                        if (s.id === 'x') {
                            throw new Error('fetch')
                        }
                        return [{ url: 'https://example.com/1', title: 't' }]
                    },
                }])
                let r = await runListFetch({ sources: [{ id: 'x', kind: 'sim' }, { id: 'y', kind: 'sim' }], registry, log })
                assert.deepEqual([r.stats.failed, r.stats.ok, r.stats.items], [1, 1, 1])
            })
            assert.ok(st.called(1), '記錄器確有被呼叫')
            assert.deepEqual(es, [])
        })

    }

})
