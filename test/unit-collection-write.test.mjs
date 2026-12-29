// unit-collection-write.test.mjs — 集合層與去重檢測器之寫入結果檢查、輸入檢查、整批失敗之包裝與遮罩、count、withCollections 之關閉時點
// spec 來源:src/dedup/openCollection.mjs、createSeenStore.mjs、idProblem.mjs、src/fetch/runListFetch.mjs 之 JSDoc;規則帳本 R1、R15～R17
// 一律用記錄式替身 ORM(可指定各函數之回傳),不開真實資料庫;真實 w-orm-lmdb 之行為見 unit-open-collection.test.mjs
// 執行:npx mocha --no-parallel test/unit-collection-write.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { mkLog, defer, errOf, runInline } from './tools/testKit.mjs'

const { openCollection, withCollections, createSeenStore, createFetcherRegistry, runListFetch, ContractError } = WDataPipeline

const OK_NEW = { n: 1, nInserted: 1, ok: 1 }
const OK_DUP = { n: 1, nInserted: 0, ok: 1 }

//替身 ORM:log 記錄每次呼叫;over 可覆寫 insert／save／del／select／selectByPk;自檢探針集合以記憶體實作合格之 merge:false
function mkOrm(over = {}) {
    const log = []
    const W = (opt) => {
        const probe = opt.cl === '__wdp_probe__'
        const mem = new Map()
        const base = {
            select: async () => [],
            selectByPk: async (id) => mem.get(id),
            insert: async (recs) => recs.map(() => OK_NEW),
            save: async (recs) => recs.map((r) => {
                mem.set(r.id, r)
                return { n: 1, nInserted: 0, nModified: 1, ok: 1 }
            }),
            del: async () => [{ n: 1, nDeleted: 1, ok: 1 }],
            close: async () => {},
        }
        const use = probe ? base : { ...base, ...over }
        const wo = {}
        for (const k of Object.keys(use)) {
            wo[k] = (...args) => {
                if (!probe) log.push({ op: k, args })
                return use[k](...args)
            }
        }
        return wo
    }
    const col = openCollection({ WOrm: W, path: './test/_tmp/unused', db: 'd', cl: 'c1' })
    return { col, W, log, writes: () => log.filter((x) => ['insert', 'save', 'del'].includes(x.op)).length }
}

//斷言為契約錯誤且訊息逐字
function isContract(e, message) {
    assert.ok(e instanceof ContractError, `${e.name}: ${e.message}`)
    assert.equal(e.message, message)
}

const TWO = [{ id: 'a', v: 1 }, { id: 'b', v: 2 }]

//emoji 切在中間所剩之孤立前半
const HIGH = '\u{1F600}'[0]


describe('unit-collection-write', function() {

    describe('insertNew:逐筆結果', function() {

        it('[insert:成功] nInserted 1 為新增、0 為重複,次序同輸入;以 returnList:true 送出已 trim 之 id(對照)', async () => {
            const m = mkOrm({ insert: async () => [OK_NEW, OK_DUP, OK_NEW] })
            const r = await m.col.insertNew([{ id: ' a ', v: 1 }, { id: 'b', v: 2 }, { id: 3, v: 3 }])
            assert.deepEqual(r, { added: [{ id: 'a', v: 1 }, { id: '3', v: 3 }], addCount: 2, dupCount: 1 })
            assert.deepEqual(m.log, [{ op: 'insert', args: [[{ id: 'a', v: 1 }, { id: 'b', v: 2 }, { id: '3', v: 3 }], { returnList: true }] }])
        })

        for (const [label, bad, why] of [
            ['ok:0 帶 err', { ok: 0, nInserted: 0, err: 'disk full' }, 'disk full'],
            ['ok:0 無 err', { ok: 0, nInserted: 0 }, 'ok 非 1'],
            ['ok:0 之 err 為空字串', { ok: 0, err: '' }, 'ok 非 1'],
            ['ok:0 之 err 為 Error', { ok: 0, err: new Error('E-err') }, 'E-err'],
            ['ok:0 之 err 為空訊息之 AggregateError', { ok: 0, err: new AggregateError([new Error('refused mongodb://u:pw@h/db')], '') }, 'refused mongodb://***@h/db'],
            ['ok:0 之 err 為空訊息之 Error', { ok: 0, err: new Error('') }, '未知原因'],
            [`ok:'1'`, { ok: '1', nInserted: 1 }, 'ok 非 1'],
            ['ok:true', { ok: true, nInserted: 1 }, 'ok 非 1'],
            ['元素 undefined', undefined, '逐筆結果缺漏'],
            ['元素 null', null, '逐筆結果缺漏'],
            ['元素為陣列', [1], '逐筆結果缺漏'],
            ['nInserted:true', { ok: 1, nInserted: true }, 'nInserted 非 0 或 1'],
            ['nInserted 缺', { ok: 1 }, 'nInserted 非 0 或 1'],
            ['nInserted:2', { ok: 1, nInserted: 2 }, 'nInserted 非 0 或 1'],
        ]) {
            it(`[insert:逐筆失敗 ${label}] reject,訊息逐字;added 為已確認新增者,failed 列失敗者`, async () => {
                const m = mkOrm({ insert: async () => [OK_NEW, bad] })
                const e = await errOf(() => m.col.insertNew(TWO))
                assert.equal(e.message, `insertNew 寫入失敗（cl=c1，2 筆中 1 筆，首筆 id=b）：${why}`)
                assert.deepEqual(e.added, [{ id: 'a', v: 1 }])
                assert.deepEqual(e.failed, [{ id: 'b', err: why }])
            })
        }

        it('[insert:多筆失敗] 首筆為失敗中最前者;已存在者不列入 added 亦不列入 failed', async () => {
            const m = mkOrm({ insert: async () => [OK_DUP, { ok: 0, err: 'E1' }, OK_NEW, { ok: 0, err: 'E2' }] })
            const e = await errOf(() => m.col.insertNew(['a', 'b', 'c', 'd'].map((id) => ({ id }))))
            assert.equal(e.message, 'insertNew 寫入失敗（cl=c1，4 筆中 2 筆，首筆 id=b）：E1')
            assert.deepEqual(e.added, [{ id: 'c' }])
            assert.deepEqual(e.failed, [{ id: 'b', err: 'E1' }, { id: 'd', err: 'E2' }])
        })

        for (const [label, ret] of [['聚合物件', { n: 2, nInserted: 2, ok: 1 }], ['undefined', undefined], ['null', null], ['空陣列', []], ['短一筆', [OK_NEW]], ['多一筆', [OK_NEW, OK_NEW, OK_NEW]], ['類陣列', { length: 2, 0: OK_NEW, 1: OK_NEW }]]) {
            it(`[insert:形狀不合 ${label}] reject「無從判定」,不帶 added／failed`, async () => {
                const m = mkOrm({ insert: async () => ret })
                const e = await errOf(() => m.col.insertNew(TWO))
                assert.equal(e.message, 'insertNew 寫入結果無從判定（cl=c1，2 筆）：WOrm 須回傳與輸入等長之逐筆陣列')
                assert.equal('added' in e, false)
                assert.equal('failed' in e, false)
            })
        }
    })

    describe('輸入檢查先於任何寫入', function() {

        it('[input:insertNew] undefined、null、[] 視為空,不呼叫 ORM(對照)', async () => {
            const m = mkOrm()
            for (const v of [undefined, null, []]) assert.deepEqual(await m.col.insertNew(v), { added: [], addCount: 0, dupCount: 0 })
            assert.equal(m.log.length, 0)
        })

        it('[input:insertNew] 非陣列、元素非物件(含稀疏陣列之洞)、缺 id、id 為物件 → ContractError,寫入 0 次', async () => {
            const m = mkOrm()
            for (const v of ['x', {}, 5, true, new Set([{ id: 'a' }]), Promise.resolve([])]) {
                isContract(await errOf(() => m.col.insertNew(v)), 'invalid items: must be an array')
            }
            for (const v of [null, undefined, 'x', 5, [1], () => 1]) {
                isContract(await errOf(() => m.col.insertNew([{ id: 'a' }, v])), 'invalid items[1]: must be an object')
            }
            const holed = [{ id: 'a' }]
            holed.length = 2
            isContract(await errOf(() => m.col.insertNew(holed)), 'invalid items[1]: must be an object')
            const noId = 'insertNew(c1)：記錄缺少非空字串 id（會被指派隨機 id 而永遠無法去重）'
            for (const id of [undefined, null, '', '  ', {}, { '#text': 'g1' }, ['g1'], true, NaN]) {
                isContract(await errOf(() => m.col.insertNew([{ id: 'a' }, { id }])), noId)
            }
            isContract(await errOf(() => m.col.insertNew([{ id: 'x'.repeat(1001) }])), 'insertNew(c1)：id 超過 1000 bytes，請改用雜湊')
            assert.equal(m.writes(), 0)
        })

        it('[input:主鍵無法入庫] 含 NUL 或孤立代理字元 → 各函數皆拋 ContractError,寫入 0 次', async () => {
            const m = mkOrm()
            const ops = [
                ['insertNew', (id) => m.col.insertNew([{ id: 'a' }, { id }])],
                ['patch', (id) => m.col.patch(id, {})],
                ['replace', (id) => m.col.replace({ id })],
                ['del', (id) => m.col.del(id)],
            ]
            for (const [op, call] of ops) {
                isContract(await errOf(() => call('a\u{0}b')), `${op}(c1)：id 無法入庫（string contains NUL）`)
                isContract(await errOf(() => call(`a${HIGH}`)), `${op}(c1)：id 無法入庫（string contains lone surrogate）`)
            }
            assert.equal(m.writes(), 0)
        })

        it('[input:主鍵長度] 以 UTF-8 位元組計:1000 bytes 與 333 個中文字(999 bytes)可收;334 個中文字(1002 bytes)拒收', async () => {
            const m = mkOrm()
            const ok = ['x'.repeat(1000), '中'.repeat(333)]
            assert.deepEqual((await m.col.insertNew(ok.map((id) => ({ id })))).added.map((x) => x.id), ok)
            for (const id of ok) assert.equal(await m.col.del(id), true)
            assert.equal(m.writes(), 3)
            isContract(await errOf(() => m.col.insertNew([{ id: '中'.repeat(334) }])), 'insertNew(c1)：id 超過 1000 bytes，請改用雜湊')
            isContract(await errOf(() => m.col.del('中'.repeat(334))), 'del(c1)：id 超過 1000 bytes，請改用雜湊')
            assert.equal(m.writes(), 3)
        })

        it('[input:patch] fields 非物件 → ContractError,寫入 0 次;{} 允許;id 無效先拒', async () => {
            const m = mkOrm()
            for (const v of [undefined, null, 'ab', 5, [1], true]) {
                isContract(await errOf(() => m.col.patch('p', v)), 'invalid fields: must be an object')
            }
            isContract(await errOf(() => m.col.patch({}, { a: 1 })), 'patch(c1)：記錄缺少非空字串 id（會被指派隨機 id 而永遠無法去重）')
            assert.equal(m.writes(), 0)
            await m.col.patch('p', {})
            await m.col.patch(' p ', { id: 'other', a: 1 })
            assert.deepEqual(m.log.map((x) => x.args), [[[{ id: 'p' }]], [[{ id: 'p', a: 1 }]]])
        })

        it('[input:replace] rec 非物件 → ContractError,先於自檢(ORM 一次都未建立探針);id 無效亦先拒', async () => {
            let built = 0
            const m = mkOrm()
            const col = openCollection({
                WOrm: (opt) => {
                    built++
                    return m.W(opt)
                },
                path: './test/_tmp/unused',
                db: 'd',
                cl: 'c1'
            })
            for (const v of [undefined, null, 'ab', 5, [1]]) {
                isContract(await errOf(() => col.replace(v)), 'invalid rec: must be an object')
            }
            isContract(await errOf(() => col.replace({ a: 1 })), 'replace(c1)：記錄缺少非空字串 id（會被指派隨機 id 而永遠無法去重）')
            assert.equal(built, 1, '只有業務集合本身')
            assert.equal(m.writes(), 0)
        })

        it('[input:del] undefined、null、空白、物件、過長 → ContractError,刪除 0 次;前後空白者 trim 後刪除', async () => {
            const m = mkOrm()
            for (const v of [undefined, null, '', '  ', {}, [], true]) {
                isContract(await errOf(() => m.col.del(v)), 'del(c1)：記錄缺少非空字串 id（會被指派隨機 id 而永遠無法去重）')
            }
            isContract(await errOf(() => m.col.del('x'.repeat(1001))), 'del(c1)：id 超過 1000 bytes，請改用雜湊')
            assert.equal(m.writes(), 0)
            assert.equal(await m.col.del(' d3 '), true)
            assert.deepEqual(m.log, [{ op: 'del', args: [{ id: 'd3' }] }])
        })

        it('[del:nDeleted] 1 為 true、0 為 false;其他值(缺漏、布林、字串、2)無從得知有沒有刪掉 → 拋錯', async () => {
            const del = (nDeleted) => mkOrm({ del: async () => [{ n: 1, nDeleted, ok: 1 }] }).col.del('p')
            assert.equal(await del(1), true)
            assert.equal(await del(0), false)
            for (const v of [undefined, null, true, false, '1', 2, -1, NaN]) {
                assert.equal((await errOf(() => del(v))).message, 'del 寫入結果無從判定（cl=c1，id=p）：nDeleted 非 0 或 1')
            }
        })

        it('[input:get] 未給、null、空字串照舊查詢空鍵而回 null;字串 trim、數字轉字串;物件等 → ContractError,不查詢', async () => {
            const m = mkOrm({ selectByPk: async () => undefined })
            for (const v of [undefined, null, '', ' a ', 5]) assert.equal(await m.col.get(v), null)
            assert.deepEqual(m.log.map((x) => x.args[0]), ['', '', '', 'a', '5'])
            for (const v of [{}, { '#text': 'g1' }, ['g1'], true, new Date(0)]) {
                isContract(await errOf(() => m.col.get(v)), 'get(c1)：記錄缺少非空字串 id（會被指派隨機 id 而永遠無法去重）')
            }
            assert.equal(m.log.length, 5)
        })
    })

    describe('整批失敗(reject 或同步拋錯)', function() {

        const OPS = [
            ['insertNew', 'insert', 'cl=c1，2 筆', (col) => col.insertNew(TWO)],
            ['patch', 'save', 'cl=c1，id=p', (col) => col.patch('p', { a: 1 })],
            ['replace', 'save', 'cl=c1，id=p', (col) => col.replace({ id: 'p', a: 1 })],
            ['del', 'del', 'cl=c1，id=p', (col) => col.del('p')],
        ]

        for (const [op, fn, at, call] of OPS) {

            it(`[batch:${op}] 訊息帶定位與原訊息;cause 為原錯(同一物件);code 帶出;不帶 added`, async () => {
                const orig = Object.assign(new Error('env closed'), { code: 'ECLOSED' })
                for (const f of [async () => {
                    throw orig
                }, () => {
                    throw orig
                }]) {
                    const e = await errOf(() => call(mkOrm({ [fn]: f }).col))
                    assert.equal(e.message, `${op} 寫入失敗（${at}）：env closed`)
                    assert.equal(e.cause, orig)
                    assert.equal(e.code, 'ECLOSED')
                    assert.equal('added' in e, false)
                }
            })

            it(`[batch:${op}] 含憑證之錯誤:訊息與 cause 皆遮罩`, async () => {
                const e = await errOf(() => call(mkOrm({
                    [fn]: async () => {
                        throw Object.assign(new Error('連線 mongodb://u:pw@h/db 失敗'), { code: 'EX' })
                    }
                }).col))
                assert.equal(e.message, `${op} 寫入失敗（${at}）：連線 mongodb://***@h/db 失敗`)
                assert.equal(e.cause.message, '連線 mongodb://***@h/db 失敗')
                assert.equal(e.code, 'EX')
            })

            it(`[batch:${op}] code 含憑證者亦遮罩;訊息為空之 AggregateError 依序取 errors 各項、code、「未知原因」`, async () => {
                const thrown = async (orig) => errOf(() => call(mkOrm({
                    [fn]: async () => {
                        throw orig
                    }
                }).col))
                assert.equal((await thrown(Object.assign(new Error('x'), { code: 'mongodb://u:pw@h/db' }))).code, 'mongodb://***@h/db')
                const agg = (errors, code) => Object.assign(new AggregateError(errors, ''), code === undefined ? {} : { code })
                for (const [orig, why] of [
                    [agg([new Error('連線 mongodb://u:pw@h/db 被拒'), new Error('second')], 'ECONNREFUSED'), '連線 mongodb://***@h/db 被拒; second'],
                    [agg([], 'ECONNREFUSED'), 'ECONNREFUSED'],
                    [agg([new Error('')], 5), '未知原因'],
                    [undefined, '未知原因'],
                ]) {
                    assert.equal((await thrown(orig)).message, `${op} 寫入失敗（${at}）：${why}`)
                }
            })
        }

        it('[batch:code] 只帶非空字串之自身 code:數字、空字串、只在 cause 上者皆無 code 鍵', async () => {
            for (const orig of [Object.assign(new Error('x'), { code: 5 }), Object.assign(new Error('x'), { code: '' }), new Error('x', { cause: Object.assign(new Error('y'), { code: 'EY' }) }), 'x', undefined, null]) {
                const e = await errOf(() => mkOrm({
                    insert: async () => {
                        throw orig
                    }
                }).col.insertNew(TWO))
                assert.equal('code' in e, false)
                assert.ok(e.message.startsWith('insertNew 寫入失敗（cl=c1，2 筆）：'))
                assert.equal(e.cause, orig)
            }
        })

        it('[batch:非錯誤物件] reject 字串者訊息含該文字', async () => {
            const e = await errOf(() => mkOrm({
                del: async () => {
                    throw 'plain text' // eslint-disable-line no-throw-literal
                }
            }).col.del('p'))
            assert.equal(e.message, 'del 寫入失敗（cl=c1，id=p）：plain text')
        })

        it('[row:遮罩] 逐筆 err 含憑證者遮罩(insertNew 之 message 與 failed、patch、replace、del)', async () => {
            const row = [{ ok: 0, err: 'mongodb://u:pw@h/db 拒絕' }]
            const want = 'mongodb://***@h/db 拒絕'
            const m = mkOrm({ insert: async () => row, save: async () => row, del: async () => row })
            const e = await errOf(() => m.col.insertNew([{ id: 'a' }]))
            assert.equal(e.message, `insertNew 寫入失敗（cl=c1，1 筆中 1 筆，首筆 id=a）：${want}`)
            assert.deepEqual(e.failed, [{ id: 'a', err: want }])
            for (const [op, call] of [['patch', () => m.col.patch('p', {})], ['replace', () => m.col.replace({ id: 'p' })], ['del', () => m.col.del('p')]]) {
                assert.equal((await errOf(call)).message, `${op} 寫入失敗（cl=c1，id=p）：${want}`)
            }
        })

        it('[row:原因] patch 之逐筆結果缺漏與 ok 非 1:訊息逐字', async () => {
            assert.equal((await errOf(() => mkOrm({ save: async () => undefined }).col.patch('p', {}))).message, 'patch 寫入失敗（cl=c1，id=p）：逐筆結果缺漏')
            assert.equal((await errOf(() => mkOrm({ save: async () => [{ ok: 2 }] }).col.patch('p', {}))).message, 'patch 寫入失敗（cl=c1，id=p）：ok 非 1')
        })

        it('[probe:遮罩] replace 自檢失敗之訊息亦遮罩,非 Error 之拋出值亦有文字;業務集合寫入 0 次', async () => {
            for (const [thrown, want] of [[new Error('mongodb://u:pw@h/db down'), 'mongodb://***@h/db down'], ['text-only', 'text-only'], [new AggregateError([new Error('refused')], ''), 'refused']]) {
                const m = mkOrm()
                const W = (opt) => (opt.cl === 'c1'
                    ? m.W(opt)
                    : {
                        ...m.W(opt),
                        save: async () => {
                            throw thrown
                        }
                    })
                const col = openCollection({ WOrm: W, path: './test/_tmp/unused', db: 'd', cl: 'c1' })
                const e = await errOf(() => col.replace({ id: 'a' }))
                assert.equal(e.message, `replace 無法確認 WOrm 是否支援 merge:false（自檢失敗：${want}）；replace 需要 w-orm-lmdb >= 1.0.41，未確認前不寫入`)
                assert.equal(m.writes(), 0)
            }
        })

        it('[read:原樣] select、get、count 之 reject 原樣外拋,不包裝(對照)', async () => {
            const orig = new Error('read-x')
            const f = async () => {
                throw orig
            }
            const m = mkOrm({ select: f, selectByPk: f })
            for (const call of [() => m.col.select({}), () => m.col.get('a'), () => m.col.count()]) assert.equal(await errOf(call), orig)
        })
    })

    describe('count', function() {

        it('[count] select 回非陣列 → 拋錯,不回 0;陣列回筆數且 find 原樣轉交', async () => {
            for (const v of [undefined, null, {}, 'ab']) {
                const e = await errOf(() => mkOrm({ select: async () => v }).col.count())
                assert.equal(e.message, 'count 讀取結果無從判定（cl=c1）：WOrm.select 須回傳陣列')
            }
            const m = mkOrm({ select: async () => [1, 2, 3] })
            const find = { a: 1 }
            assert.equal(await m.col.count(find), 3)
            assert.equal(m.log[0].args[0], find)
            assert.equal(await mkOrm().col.count(), 0)
        })
    })

    describe('withCollections', function() {

        //各集合之 close 記錄;failAt 指定開啟即拋錯之集合
        const mkW = (closed, failAt) => (opt) => {
            if (opt.cl === failAt) throw new Error('open-boom')
            return {
                close: async () => {
                    closed.push(opt.cl)
                }
            }
        }
        const base = { path: './test/_tmp/unused', db: 'd' }

        it('[with:開到一半失敗] 拋原錯,已開者各關一次,fn 未呼叫', async () => {
            const closed = []
            let called = 0
            const e = await errOf(() => withCollections({ ...base, WOrm: mkW(closed, 'c'), cls: { x: 'a', y: 'b', z: 'c' } }, async () => {
                called++
            }))
            assert.equal(e.message, 'open-boom')
            assert.deepEqual(closed, ['a', 'b'])
            assert.equal(called, 0)
        })

        it('[with:正常與 fn 拋錯] 回 fn 之回傳值;皆於其後依序關閉(對照)', async () => {
            const closed = []
            const opt = { ...base, WOrm: mkW(closed), cls: { x: 'a', y: 'b' } }
            assert.equal(await withCollections(opt, async (cols) => `${Object.keys(cols)}:${closed.length}`), 'x,y:0')
            assert.deepEqual(closed, ['a', 'b'])
            assert.equal((await errOf(() => withCollections(opt, async () => {
                throw new Error('fn-boom')
            }))).message, 'fn-boom')
            assert.deepEqual(closed, ['a', 'b', 'a', 'b'])
            assert.equal(await withCollections({ ...base, WOrm: mkW(closed) }, async (cols) => Object.keys(cols).length), 0)
        })

        it('[with:關閉時點] fn 為非同步者,其寫入全部完成後才關閉;返回前關閉已完成(close 延後完成者亦等)', async () => {
            const order = []
            const gate = defer()
            const W = (opt) => ({
                save: async (recs) => {
                    order.push(`save:${opt.cl}`)
                    return recs.map(() => ({ ok: 1 }))
                },
                close: async () => {
                    order.push(`close:${opt.cl}`)
                    if (opt.cl === 'a') await gate.promise
                    order.push(`closed:${opt.cl}`)
                },
            })
            const turn = () => new Promise((resolve) => setImmediate(resolve))
            const pm = withCollections({ ...base, WOrm: W, cls: { x: 'a', y: 'b' } }, async (cols) => {
                await turn()
                await cols.x.patch('p', {})
                await turn()
                await cols.y.patch('p', {})
                return 'v'
            }).then((r) => {
                order.push('returned')
                return r
            })
            for (let i = 0; i < 5; i++) await turn()
            assert.deepEqual(order, ['save:a', 'save:b', 'close:a'], '第一個集合之關閉未完成:不關下一個,亦不返回')
            gate.resolve()
            assert.equal(await pm, 'v')
            assert.deepEqual(order, ['save:a', 'save:b', 'close:a', 'closed:a', 'close:b', 'closed:b', 'returned'])
        })

        it('[with:cols 被改寫] fn 換掉 cols 之成員時,仍關閉原本開啟者', async () => {
            const closed = []
            await withCollections({ ...base, WOrm: mkW(closed), cls: { x: 'a' } }, async (cols) => {
                cols.x = null
            })
            assert.deepEqual(closed, ['a'])
        })
    })

    describe('關閉失敗:不拋,由日誌與回傳值告知', function() {

        const FD = './test/_tmp/unused/secret-dir'
        const OK = { ok: true, message: '' }
        //close 之行為由 fn 決定;closed 記各集合關閉之次序
        const mkW = (fn, closed = []) => ({ cl }) => ({
            close: () => {
                closed.push(cl)
                return fn(cl)
            }
        })
        const boom = (v) => () => {
            throw v
        }
        const busy = () => Object.assign(new Error(`EBUSY: resource busy, unlink '${FD}/data.mdb'`), { code: 'EBUSY' })
        const base = { path: FD, db: 'd' }

        it('[close:失敗] reject 與同步拋錯皆不外拋:回 { ok:false, message },日誌恰一則 warn 且文字相同;只含集合名與錯誤類別,不含路徑與原訊息', async () => {
            for (const [fail, brief] of [
                [async () => boom(busy())(), 'Error EBUSY'], [boom(busy()), 'Error EBUSY'],
                [boom(new TypeError(`x ${FD}`)), 'TypeError'], [() => Promise.reject(), 'undefined'],
                [boom(Object.assign(new Error('x'), { code: 'MDB_BAD_TXN' })), 'Error MDB_BAD_TXN'],
            ]) {
                const L = mkLog()
                const want = `集合未能正常關閉（cl=c1，${brief}）`
                const col = openCollection({ ...base, WOrm: mkW(fail), cl: 'c1', log: L.log })
                assert.deepEqual(await col.close(), { ok: false, message: want })
                assert.deepEqual(L.lines, [{ level: 'warn', msg: want }])
                assert.deepEqual(await openCollection({ ...base, WOrm: mkW(fail), cl: 'c1' }).close(), { ok: false, message: want }, '沒有 log 者仍由回傳值得知')
            }
        })

        it('[close:成功] 回 { ok:true, message:\'\' },不記日誌(對照)', async () => {
            const L = mkLog()
            assert.deepEqual(await openCollection({ ...base, WOrm: mkW(async () => {}), cl: 'c1', log: L.log }).close(), OK)
            assert.deepEqual(L.lines, [])
        })

        it('[close:檢測器] 自行開啟之集合:以檢測器之 log 記一次,回傳集合之結果;lmdb 自帶 log 者用它;外部傳入之集合不代關,回 ok:true', async () => {
            const lmdb = { ...base, WOrm: mkW(boom(busy())), cl: 'c1' }
            const want = { ok: false, message: '集合未能正常關閉（cl=c1，Error EBUSY）' }
            const a = mkLog()
            assert.deepEqual(await createSeenStore({ lmdb, keyOf: 'raw', log: a.log }).close(), want)
            assert.deepEqual(a.of('warn'), [want.message])
            const b = mkLog()
            assert.deepEqual(await createSeenStore({ lmdb: { ...lmdb, log: b.log }, keyOf: 'raw', log: a.log }).close(), want)
            assert.deepEqual([a.lines.length, b.of('warn')], [1, [want.message]])
            const closed = []
            const collection = openCollection({ ...base, WOrm: mkW(async () => {}, closed), cl: 'c1' })
            assert.deepEqual(await createSeenStore({ collection, keyOf: 'raw', log: a.log }).close(), OK)
            assert.deepEqual([closed, a.lines.length], [[], 1])
        })

        it('[close:withCollections] 前一個關閉失敗者仍逐一關閉其餘,各記一次;fn 之回傳值與拋錯不受影響', async () => {
            const L = mkLog()
            const closed = []
            const WOrm = mkW((cl) => (cl === 'b' ? undefined : boom(busy())()), closed)
            const opt = { ...base, WOrm, cls: { x: 'a', y: 'b', z: 'c' }, log: L.log }
            assert.equal(await withCollections(opt, async () => 'v'), 'v')
            assert.deepEqual(closed, ['a', 'b', 'c'])
            assert.deepEqual(L.of('warn'), ['a', 'c'].map((cl) => `集合未能正常關閉（cl=${cl}，Error EBUSY）`))
            assert.equal((await errOf(() => withCollections(opt, boom(new Error('fn'))))).message, 'fn')
        })
    })

    describe('replace 之自檢:多個集合同時進行', function() {

        const PROBE = '__wdp_probe__'
        //bad 為自檢寫入即失敗之位置(`path|db`),可於其間增減;merge 為是否支援 merge:false。probes、saved 記自檢與業務寫入之位置
        const mkP = (bad, merge = true) => {
            const st = { bad: new Set(bad), probes: [], saved: [], busy: 0, maxBusy: 0 }
            st.W = ({ url, db, cl }) => {
                const at = `${url}|${db}`
                if (cl !== PROBE) {
                    return {
                        save: async (rs) => {
                            st.saved.push(at)
                            return rs.map(() => ({ ok: 1 }))
                        }
                    }
                }
                st.probes.push(at)
                st.maxBusy = Math.max(st.maxBusy, ++st.busy)
                const mem = new Map()
                return {
                    save: async (rs) => {
                        await new Promise((resolve) => setImmediate(resolve))
                        if (st.bad.has(at)) throw new Error('denied')
                        for (const r of rs) mem.set(r.id, merge ? r : { ...mem.get(r.id), ...r })
                        return rs.map(() => ({ ok: 1 }))
                    },
                    selectByPk: async (id) => mem.get(id),
                    del: async () => [],
                    close: async () => {
                        st.busy--
                    },
                }
            }
            //對各位置同時各做一次 replace;回傳依序之結果('ok' 或錯誤)
            st.go = async (list) => (await Promise.allSettled(list.map((at) => {
                const [path, db] = at.split('|')
                return openCollection({ WOrm: st.W, path, db, cl: 'c1' }).replace({ id: 'a' })
            }))).map((x) => x.reason ?? 'ok')
            return st
        }
        const FAILED = 'replace 無法確認 WOrm 是否支援 merge:false（自檢失敗：denied）；replace 需要 w-orm-lmdb >= 1.0.41，未確認前不寫入'
        const texts = (rs) => rs.map((x) => (x === 'ok' ? x : `${x.name}:${x.message}`))

        it('[probe:一處失敗] 五個集合同時首次 replace,先自檢者之位置打不開 → 只有同位置者失敗;其餘由自己之位置重做一次後照常寫入,共自檢 2 次', async () => {
            const st = mkP(['p1|d'])
            assert.deepEqual(texts(await st.go(['p1|d', 'p2|d', 'p3|d', 'p1|d', 'p4|d'])), [`Error:${FAILED}`, 'ok', 'ok', `Error:${FAILED}`, 'ok'])
            assert.deepEqual(st.probes, ['p1|d', 'p2|d'])
            assert.deepEqual(st.saved.sort(), ['p2|d', 'p3|d', 'p4|d'])
            assert.deepEqual(texts(await st.go(['p1|d'])), ['ok'], '支援與否為建構函數之性質,判定後不再自檢')
            assert.equal(st.probes.length, 2)
        })

        it('[probe:全部失敗] 各位置各自檢恰一次(同位置者共用),依序進行而不同時開啟;皆不寫入;排除後下一次重試即成功', async () => {
            const at = ['p1|d', 'p2|d', 'p3|d']
            const st = mkP(at)
            assert.deepEqual(texts(await st.go([...at, ...at])), Array(6).fill(`Error:${FAILED}`))
            assert.deepEqual([st.probes, st.saved, st.maxBusy], [at, [], 1])
            st.bad.clear()
            assert.deepEqual(texts(await st.go(at)), ['ok', 'ok', 'ok'])
            assert.deepEqual(st.probes, [...at, 'p1|d'])
        })

        it('[probe:只差 db] path 相同而 db 不同者視為不同位置', async () => {
            const st = mkP(['p|d1'])
            assert.deepEqual(texts(await st.go(['p|d1', 'p|d2'])), [`Error:${FAILED}`, 'ok'])
            assert.deepEqual(st.probes, ['p|d1', 'p|d2'])
        })

        it('[probe:判定共用] 判定為支援或不支援者,各位置共用同一次自檢(對照)', async () => {
            const at = ['p1|d', 'p2|d', 'p3|d']
            const yes = mkP([])
            assert.deepEqual([texts(await yes.go(at)), yes.probes], [['ok', 'ok', 'ok'], ['p1|d']])
            const no = mkP([], false)
            assert.ok((await no.go(at)).every((e) => e instanceof ContractError))
            assert.deepEqual([no.probes, no.saved], [['p1|d'], []])
        })
    })

    describe('去重檢測器與 runListFetch:寫入失敗不算重複', function() {

        const items = [{ url: 'http://a.com/1' }, { url: 'http://a.com/2' }]
        const seenOf = (insert) => createSeenStore({ collection: mkOrm({ insert }).col, keyOf: 'asis' })

        it('[seen:admit／mark] 逐筆失敗照集合層之錯誤外拋(added 可取得);成功時 dup 只計已存在者', async () => {
            const bad = seenOf(async (recs) => recs.map((r, i) => (i === recs.length - 1 ? { ok: 0, err: 'E' } : OK_NEW)))
            const e = await errOf(() => bad.admit(items))
            assert.deepEqual(e.added.map((r) => r.id), ['http://a.com/1'])
            assert.equal((await errOf(() => bad.mark('http://a.com/9'))).message, 'insertNew 寫入失敗（cl=c1，1 筆中 1 筆，首筆 id=http://a.com/9）：E')
            const good = seenOf(async () => [OK_DUP, OK_NEW])
            const r = await good.admit(items)
            assert.equal(r.dup, 1)
            assert.deepEqual(r.fresh.map((x) => x.id), ['http://a.com/2'])
        })

        //檢測器接記錄式替身 ORM:可驗送出之內容與「一筆都未寫」
        const mk = (over, keyOf = 'asis') => {
            const m = mkOrm(over)
            return { ...m, seen: createSeenStore({ collection: m.col, keyOf }) }
        }

        it('[seen:清單] admit 與 peek:字串、Promise、Set 等非陣列,或元素非物件(字串、null、陣列、稀疏之洞)→ ContractError,不查詢亦不寫入;未給視為空', async () => {
            const m = mk()
            for (const fn of ['admit', 'peek']) {
                for (const v of ['http://a.com/1', Promise.resolve(items), new Set(items), items[0], 5, false]) {
                    isContract(await errOf(() => m.seen[fn](v)), 'invalid items: must be an array')
                }
                const holed = [items[0]]
                holed.length = 2
                for (const v of [[items[0], 'http://a.com/2'], [items[0], null], [items[0], undefined], [items[0], [1]], [items[0], Promise.resolve({})], holed]) {
                    isContract(await errOf(() => m.seen[fn](v)), 'invalid items[1]: must be an object')
                }
            }
            assert.equal(m.log.length, 0)
            for (const v of [undefined, null, []]) {
                assert.deepEqual(await m.seen.admit(v), { fresh: [], dup: 0, invalid: [] })
                assert.deepEqual(await m.seen.peek(v), { fresh: [], dup: [], invalid: [] })
            }
        })

        it('[seen:toRecord] 回傳非物件(Promise、undefined、null、字串、數字、陣列)→ ContractError 帶原清單之索引,一筆都不寫;回物件者 id 由主鍵覆寫(對照)', async () => {
            const m = mk()
            const list = [{ title: '無鍵' }, ...items]
            for (const v of [Promise.resolve({ a: 1 }), undefined, null, 'x', 5, [1]]) {
                const e = await errOf(() => m.seen.admit(list, { toRecord: (it) => (it === items[1] ? v : { ...it }) }))
                isContract(e, 'invalid toRecord result (items[2]): must be an object')
            }
            assert.equal(m.writes(), 0)
            const r = await m.seen.admit(list, { toRecord: (it) => ({ t: it.url, id: 'own' }) })
            assert.deepEqual(r.fresh, items.map((x) => ({ t: x.url, id: x.url })))
            assert.equal(r.invalid.length, 1)
        })

        it('[seen:mark] x 為字串或物件、fields 為物件;其他 → ContractError,寫入 0 次;fields 一併寫入,id 不受其改寫', async () => {
            const m = mk()
            for (const v of [undefined, null, 5, true, ['k'], Promise.resolve('k')]) isContract(await errOf(() => m.seen.mark(v)), 'invalid x: must be a string or an object')
            for (const v of [null, 'ab', 5, [1], Promise.resolve({})]) isContract(await errOf(() => m.seen.mark('k', v)), 'invalid fields: must be an object')
            isContract(await errOf(() => m.seen.mark({})), 'mark 無法取得自然鍵')
            isContract(await errOf(() => m.seen.mark('a\u{0}b')), 'insertNew(c1)：id 無法入庫（string contains NUL）')
            assert.equal(m.writes(), 0)
            assert.equal(await m.seen.mark('k1', { status: 'black', id: 'other' }), true)
            assert.equal(await m.seen.mark({ url: 'http://a.com/1', v: 1 }, { v: 2 }), true)
            assert.equal(await m.seen.mark('k2'), true)
            assert.deepEqual(m.log.map((x) => x.args[0]), [
                [{ key: 'k1', status: 'black', id: 'k1' }],
                [{ url: 'http://a.com/1', v: 2, id: 'http://a.com/1' }],
                [{ key: 'k2', id: 'k2' }],
            ])
        })

        it('[seen:主鍵無法入庫] admit 與 peek 列入 invalid 並附原因,其餘照常;無自然鍵者之原因不變(對照)', async () => {
            const m = mk()
            const bad = [{ key: 'x'.repeat(1001) }, { key: 'a\u{0}b' }, { key: `a${HIGH}` }, { title: 't' }]
            const why = ['id 超過 1000 bytes，請改用雜湊', 'id 無法入庫（string contains NUL）', 'id 無法入庫（string contains lone surrogate）', '無法取得自然鍵（key／canonicalUrl／url 皆空）']
            const r = await m.seen.admit([items[0], ...bad, items[1]])
            assert.deepEqual(r.fresh.map((x) => x.id), items.map((x) => x.url))
            assert.deepEqual(r.invalid, bad.map((item, i) => ({ item, reason: why[i] })))
            const p = await m.seen.peek([items[0], ...bad])
            assert.deepEqual([p.fresh, p.dup, p.invalid], [[items[0]], [], r.invalid])
        })

        it('[seen:雜湊算不出] 雜湊類策略下自然鍵含孤立代理字元者:admit、peek 之原因與 mark 之訊息皆為該字元,不是沒有自然鍵,一筆都不寫', async () => {
            const LONE = 'id 無法入庫（string contains lone surrogate）'
            for (const keyOf of ['raw', 'normalized']) {
                const m = mk({}, keyOf)
                const bad = { key: `a${HIGH}` }
                for (const fn of ['admit', 'peek']) assert.deepEqual((await m.seen[fn]([bad])).invalid, [{ item: bad, reason: LONE }], keyOf)
                isContract(await errOf(() => m.seen.mark(bad.key)), `mark：${LONE}`)
                isContract(await errOf(() => m.seen.mark({ title: 't' })), 'mark 無法取得自然鍵')
                assert.equal(m.writes(), 0)
            }
        })

        const KEY_MSG = 'invalid return value of keyOf: must be a string or a finite number'

        it('[seen:keyOf 不是鍵] 自訂策略回傳 Promise 或物件 → admit、peek、has、mark 皆拋 ContractError,不查詢亦不寫入;runListFetch 該來源記為失敗並帶此訊息,不是整批無效而成功', async () => {
            for (const v of [Promise.resolve('k'), { k: 1 }]) {
                const m = mk({}, () => v)
                for (const f of [() => m.seen.admit(items), () => m.seen.peek(items), () => m.seen.has('a'), () => m.seen.mark('a')]) isContract(await errOf(f), KEY_MSG)
                const L = mkLog()
                const registry = createFetcherRegistry([{ id: 'f', kinds: ['k'], fetch: async () => items }])
                const r = await runListFetch({ sources: [{ id: 's1', kind: 'k' }], registry, seen: m.seen, log: L.log })
                assert.deepEqual([r.results[0].ok, r.results[0].reason, r.results[0].message], [false, 'throw', KEY_MSG])
                assert.deepEqual(L.of('warn'), [`來源[s1] 抓取失敗：${KEY_MSG}`])
                assert.equal(m.log.length, 0)
            }
        })

        it('[seen:rejection] 遭拒收之 Promise 其後 reject → 皆只得 ContractError,不留下未處理之 rejection(子行程離開碼 0、標準錯誤為空)', async () => {
            const r = await runInline(`
                const orm = () => ({ insert: async (rs) => rs.map(() => ({ ok: 1, nInserted: 1 })), selectByPk: async () => undefined, close: async () => {} })
                const col = WDP.openCollection({ WOrm: orm, path: './test/_tmp/unused', db: 'd', cl: 'c1' })
                const seen = WDP.createSeenStore({ collection: col, keyOf: 'asis' })
                const lost = WDP.createSeenStore({ collection: col, keyOf: async () => { throw new Error('keyOf') } })
                const bad = async () => { throw new Error('查表失敗') }
                const late = () => new Promise((_, reject) => setImmediate(() => reject(new Error('晚到'))))
                const it = { url: 'http://a.com/1' }
                const run = (filter) => WDP.runListFetch({
                    sources: [{ id: 's', kind: 'k' }],
                    registry: WDP.createFetcherRegistry([{ id: 'f', kinds: ['k'], fetch: async () => [it] }]),
                    seen,
                    filter,
                }).then((r) => { throw r.results[0].error })
                const cases = {
                    toRecord: () => seen.admit([it], { toRecord: bad }),
                    'toRecord 晚到': () => seen.admit([it], { toRecord: late }),
                    'admit 清單': () => seen.admit(bad()),
                    'peek 清單': () => seen.peek(late()),
                    'admit 元素': () => seen.admit([bad(), it, late()]),
                    'insertNew 清單': () => col.insertNew(bad()),
                    'insertNew 元素': () => col.insertNew([{ id: 'a' }, bad(), late()]),
                    keyOf: () => lost.admit([it]),
                    'filter 回傳非同步函數之陣列': () => run((xs) => xs.map(bad)),
                }
                for (const [name, f] of Object.entries(cases)) await f().then(() => console.log(name, '未拋錯'), (e) => console.log(name + '|' + e.name + '|' + e.message))
                await new Promise((r) => setTimeout(r, 20))
                console.log('done')
            `)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.deepEqual(r.out.trim().split('\n').map((x) => x.split('|')), [
                ['toRecord', 'ContractError', 'invalid toRecord result (items[0]): must be an object'],
                ['toRecord 晚到', 'ContractError', 'invalid toRecord result (items[0]): must be an object'],
                ['admit 清單', 'ContractError', 'invalid items: must be an array'],
                ['peek 清單', 'ContractError', 'invalid items: must be an array'],
                ['admit 元素', 'ContractError', 'invalid items[0]: must be an object'],
                ['insertNew 清單', 'ContractError', 'invalid items: must be an array'],
                ['insertNew 元素', 'ContractError', 'invalid items[1]: must be an object'],
                ['keyOf', 'ContractError', KEY_MSG],
                ['filter 回傳非同步函數之陣列', 'ContractError', 'invalid items[0]: must be an object'],
                ['done'],
            ])
        })

        const run = async (insert) => {
            const L = mkLog()
            const got = []
            const registry = createFetcherRegistry([{ id: 'f', kinds: ['k'], fetch: async (src) => (src.id === 's1' ? items : [{ url: 'http://b.com/1' }]) }])
            const r = await runListFetch({
                sources: [{ id: 's1', kind: 'k' }, { id: 's2', kind: 'k' }],
                registry,
                seen: seenOf(insert),
                log: L.log,
                onSource: (x) => {
                    got.push(x)
                }
            })
            return { r, got, L }
        }

        it('[list:部分失敗] 該來源 ok:false、reason:throw,fresh 恰為已確認新增者;onSource 收到同一份;他來源不受影響', async () => {
            const { r, got, L } = await run(async (recs) => recs.map((x) => (x.id === 'http://a.com/2' ? { ok: 0, err: 'E' } : OK_NEW)))
            const msg = 'insertNew 寫入失敗（cl=c1，2 筆中 1 筆，首筆 id=http://a.com/2）：E'
            const s1 = r.results[0]
            assert.equal(s1.ok, false)
            assert.equal(s1.reason, 'throw')
            assert.equal(s1.message, msg)
            assert.equal(s1.source.id, 's1')
            assert.deepEqual(s1.fresh.map((x) => x.id), ['http://a.com/1'])
            assert.deepEqual([s1.items, s1.invalid, s1.dupCount, s1.filtered, s1.fetcherId], [[], [], 0, 0, ''])
            assert.equal(typeof s1.ms, 'number')
            assert.deepEqual(got[0], s1)
            assert.equal(r.results[1].ok, true)
            assert.deepEqual(r.fresh.map((x) => x.id), ['http://a.com/1', 'http://b.com/1'])
            assert.deepEqual(r.stats, { sources: 2, ok: 1, failed: 1, items: 1, filtered: 0, fresh: 2, dup: 0, invalid: 0 })
            assert.deepEqual(L.of('warn'), [`來源[s1] 抓取失敗：${msg}`])
        })

        it('[list:整批失敗] fresh 為空,訊息帶原因', async () => {
            const { r, got } = await run(async (recs) => {
                if (recs.length === 2) throw new Error('env closed')
                return [OK_NEW]
            })
            assert.equal(r.results[0].message, 'insertNew 寫入失敗（cl=c1，2 筆）：env closed')
            assert.deepEqual(r.results[0].fresh, [])
            assert.deepEqual(got[0].fresh, [])
            assert.equal(r.results[1].ok, true)
        })

        it('[list:added 非陣列] 使用端函數拋出之錯誤自帶非陣列之 added 者不採用(對照)', async () => {
            const registry = createFetcherRegistry([{ id: 'f', kinds: ['k'], fetch: async () => items }])
            const r = await runListFetch({
                sources: [{ id: 's1', kind: 'k' }],
                registry,
                filter: () => {
                    throw Object.assign(new Error('x'), { added: 3 })
                }
            })
            assert.deepEqual(r.results[0].fresh, [])
            assert.deepEqual(r.fresh, [])
        })

        it('[list:added 之來源] filter 內自行寫入他集合而部分失敗:其 added 與本來源無關,fresh 為空;results 與 onSource 一致', async () => {
            const other = mkOrm({ insert: async () => [OK_NEW, { ok: 0, err: 'E' }] }).col
            const got = []
            let thrown = null
            const registry = createFetcherRegistry([{ id: 'f', kinds: ['k'], fetch: async () => items }])
            const m = mk()
            const r = await runListFetch({
                sources: [{ id: 's1', kind: 'k' }],
                registry,
                seen: m.seen,
                filter: async () => {
                    thrown = await errOf(() => other.insertNew(TWO))
                    throw thrown
                },
                onSource: (x) => {
                    got.push(x)
                },
            })
            assert.deepEqual(thrown.added, [{ id: 'a', v: 1 }], '前提:該錯誤確實帶 added')
            assert.equal(r.results[0].error, thrown)
            assert.deepEqual([r.results[0].reason, r.results[0].fresh, r.fresh, got[0].fresh], ['throw', [], [], []])
            assert.equal(m.writes(), 0)
        })
    })
})
