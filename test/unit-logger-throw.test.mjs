import assert from 'assert/strict'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { openCollection, withCollections } from '../src/dedup/openCollection.mjs'


//規則帳本 R22: 記錄器之方法拋錯或回傳之Promise被拒者不外流, 進行中之工作照常完成

let { definePipeline, runPipeline, normalizeLogger, runListFetch, createFetcherRegistry } = WDataPipeline

let boom = () => {
    throw new Error('logger disk full')
}
let reject = () => Promise.reject(new Error('logger pipe closed'))

//mkBad, 四個方法皆失敗之記錄器, 並計數; 失敗兩種: 同步拋錯、回傳被拒之Promise
let mkBad = (fail) => {
    let st = { n: 0 }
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

    it('normalizeLogger: 正常之記錄器, 引數、this與回傳值原樣', function() {
        let log = {
            tag: 'T',
            info(...args) {
                return [this.tag, ...args]
            },
        }
        let r = normalizeLogger(log)
        assert.deepEqual(r.info(1, 'a'), ['T', 1, 'a'])
        assert.deepEqual(r.warn('b'), ['T', 'b'], '沒有warn者退回info')
        assert.equal(r.debug('c'), undefined)
    })

    for (let [name, fail] of [['同步拋錯', boom], ['回傳被拒之Promise', reject]]) {

        it(`normalizeLogger: ${name}者不外流, 亦無未處理之拒絕`, async function() {
            let { st, log } = mkBad(fail)
            let es = await unhandled(() => {
                let r = normalizeLogger(log)
                for (let k of ['info', 'warn', 'error', 'debug']) {
                    r[k]('x')
                }
            })
            assert.equal(st.n, 4)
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
                assert.equal(st.n, 1, '記錄器確有被呼叫')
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
                            run: (ctx) => {
                                ctx.log.info('in stage')
                                ran.push('s2')
                            },
                        },
                    ],
                })
                let r = await runPipeline(p)
                assert.equal(r.ok, true)
            })
            assert.deepEqual(ran, ['s2'])
            assert.equal(released, 1)
            assert.ok(st.n >= 3, `記錄器確有被呼叫(${st.n})`)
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
            assert.ok(st.n > 0, '記錄器確有被呼叫')
            assert.deepEqual(es, [])
        })

    }

})
