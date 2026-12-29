// unit-fetch-inputs.test.mjs — 抓取層:match 只認同步之 true／false、清單參數非陣列即拒、timeoutMs 明給 0 與單次時限之決定、
//   非 Error 拋出值與空訊息之 AggregateError 之訊息、回調失敗之呈報、抓取器與 filter 回傳之元素、內文之 links 含 Promise、
//   來源記錄之欄位與日誌標籤轉不出文字
// spec 來源:src/fetch/ 各檔與 src/util/listOf.mjs、errText.mjs、labelOf.mjs 之 JSDoc;規則帳本 R9、R12、R15、R16、R17
// 執行:npx mocha --no-parallel test/unit-fetch-inputs.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import { attemptFetch, attemptTimeoutOf } from '../src/fetch/attemptFetch.mjs'
import { errText } from '../src/util/errText.mjs'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { mkLog, defer, errOf, runInline } from './tools/testKit.mjs'

const { defineFetcher, createFetcherRegistry, runListFetch, runDetailFetch, mapLimit, normalizeItems, normalizeContent, ContractError } = WDataPipeline

const fetcher = (over) => ({ id: 'f', fetch: async () => [], ...over })
const MATCH_MSG = 'invalid return value of fetcher[f].match: must be a boolean (not a promise)'
const throwing = (v) => () => {
    throw v
}


describe('unit-fetch-inputs', function() {

    describe('match 只認同步之 true／false(R12)', function() {

        for (const [label, match] of [
            ['async () => false', async () => false], ['async () => true', async () => true],
            ['undefined', () => undefined], ['null', () => null], ['0', () => 0], ['1', () => 1], [`'y'`, () => 'y'], ['{}', () => ({})],
        ]) {
            it(`[match:${label}] resolve 拋 ContractError,訊息逐字`, () => {
                const reg = createFetcherRegistry([fetcher({ match })])
                assert.throws(() => reg.resolve('list', { url: 'x' }), (e) => e instanceof ContractError && e.message === MATCH_MSG)
            })
        }

        it('[match:rejection] 非同步拋錯者:resolve 拋 ContractError,且不留下未處理之 rejection(子行程離開碼 0、標準錯誤為空)', async () => {
            const r = await runInline(`
                const reg = WDP.createFetcherRegistry([{ id: 'f', fetch: async () => [], match: async () => { throw new Error('x') } }])
                let msg = ''
                try { reg.resolve('list', { url: 'x' }) } catch (e) { msg = e.message }
                await new Promise((r) => setImmediate(r))
                console.log(msg)
            `)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.equal(r.out.trim(), MATCH_MSG)
        })

        it('[match:次序] 前者 false 看下一個、後者 true 中選;皆 false 或未宣告者回 null;收到 target 與 ctx(對照)', () => {
            const seen = []
            const reg = createFetcherRegistry([
                fetcher({ id: 'none' }),
                fetcher({
                    id: 'a',
                    match: (t, c) => {
                        seen.push([t, c])
                        return false
                    }
                }),
                fetcher({ id: 'b', match: (t) => t.url === 'hit' }),
            ])
            const t = { url: 'hit' }
            const c = {}
            assert.equal(reg.resolve('list', t, c).id, 'b')
            assert.equal(seen[0][0], t)
            assert.equal(seen[0][1], c)
            assert.equal(reg.resolve('list', { url: 'miss' }), null)
        })

        it('[match:兩個流程] runListFetch 之來源、runDetailFetch 之項目,連同 opt.ctx 原樣交給 match', async () => {
            const ctx = { tag: 'c' }
            const got = []
            const registry = createFetcherRegistry(['list', 'detail'].map((role) => fetcher({
                id: role,
                role,
                match: (t, c) => {
                    got.push([role, t, c])
                    return true
                },
                fetch: async () => (role === 'list' ? [] : { ok: true, text: 'x' }),
            })))
            const src = { id: 's' }
            const item = { id: 'i' }
            await runListFetch({ registry, ctx, sources: [src] })
            await runDetailFetch({ registry, ctx, items: [item] })
            assert.deepEqual(got.map((x) => x[0]), ['list', 'detail'])
            assert.ok(got[0][1] === src && got[1][1] === item && got.every((x) => x[2] === ctx))
        })

        it('[match:同步拋錯] 原錯外拋(對照)', () => {
            const orig = new Error('m')
            const reg = createFetcherRegistry([fetcher({ match: throwing(orig) })])
            assert.throws(() => reg.resolve('list', {}), (e) => e === orig)
        })

        it('[match:定義期] 非函數 → ContractError,訊息為固定格式', () => {
            for (const match of ['x', 1, {}, null]) {
                assert.throws(() => defineFetcher(fetcher({ match })), (e) => e instanceof ContractError && e.message === 'invalid fetcher[f].match: must be a function')
            }
        })
    })

    describe('清單參數:未給視為空,非陣列即拒(R16)', function() {

        const registry = createFetcherRegistry([fetcher({}), fetcher({ id: 'd', role: 'detail' })])
        const FNS = [
            ['runListFetch', 'opt.sources', (v) => runListFetch({ sources: v, registry }), (r) => r.results],
            ['runDetailFetch', 'opt.items', (v) => runDetailFetch({ items: v, registry }), (r) => r.results],
            ['mapLimit', 'items', (v) => mapLimit(v, async (x) => x), (r) => r],
        ]
        for (const [name, param, call, listIn] of FNS) {
            it(`[list:${name}] Promise、Set、物件、字串、數字、false → ContractError;undefined、null、[] 為空清單`, async () => {
                for (const v of [Promise.resolve([1]), new Set([1]), { length: 1, 0: 1 }, 'ab', 5, false, '']) {
                    const e = await errOf(() => call(v))
                    assert.ok(e instanceof ContractError)
                    assert.equal(e.message, `invalid ${param}: must be an array`)
                }
                for (const v of [undefined, null, []]) assert.deepEqual(listIn(await call(v)), [])
            })
        }

        it('[list:rejection] 漏寫 await 而交入之 Promise 其後 reject → 只得 ContractError,不留下未處理之 rejection(子行程離開碼 0、標準錯誤為空)', async () => {
            const r = await runInline(`
                const registry = WDP.createFetcherRegistry([{ id: 'f', fetch: async () => [] }])
                const bad = async () => { throw new Error('查表失敗') }
                for (const f of [() => WDP.runListFetch({ sources: bad(), registry }), () => WDP.runDetailFetch({ items: bad(), registry }), () => WDP.mapLimit(bad(), async (x) => x)]) {
                    await f().then(() => console.log('未拋錯'), (e) => console.log(e.message))
                }
                await new Promise((r) => setImmediate(r))
                console.log('done')
            `)
            assert.equal(r.err, '')
            assert.equal(r.code, 0)
            assert.deepEqual(r.out.trim().split('\n'), [...FNS.map(([, param]) => `invalid ${param}: must be an array`), 'done'])
        })
    })

    describe('抓取器與 filter 回傳之元素(R16)', function() {

        const NOT_OBJ = [
            ['null', null], ['undefined', undefined], ['字串', 'http://a.com/2'], ['數字', 5], ['陣列', [{ url: 'http://a.com/2' }]],
            ['Map', new Map([['url', 'http://a.com/2']])], ['URL 實例', new URL('http://a.com/2')], ['函數', () => ({})], ['Promise', Promise.resolve({ url: 'http://a.com/2' })],
        ]
        const ok = { url: 'http://a.com/1' }
        //第一個來源回傳 list,第二個來源正常;回傳兩個來源之結果
        const runWith = async (list, over) => {
            const registry = createFetcherRegistry([{ id: 'a', kinds: ['a'], fetch: async () => list }, { id: 'b', kinds: ['b'], fetch: async () => [{ url: 'http://b.com/1' }] }])
            const r = await runListFetch({ sources: [{ id: 's1', kind: 'a' }, { id: 's2', kind: 'b' }], registry, ...over })
            return r.results.map((x) => [x.ok, x.reason, x.message, x.error?.name, x.fresh.length])
        }
        const failed = (msg) => [[false, 'throw', msg, 'ContractError', 0], [true, '', '', undefined, 1]]
        const throwingThen = {
            url: 'http://a.com/2',
            get then() {
                throw new Error('讀取即拋錯')
            }
        }

        //期望值即 1.0.91 之結果:原因字串,或受理者之網址
        const NOT_ITEM = '項目非物件'
        const NO_KEY = '缺少 key 與 url（無法識別）'
        const BY_ITEM = [
            ['null', null, NOT_ITEM], ['undefined', undefined, NOT_ITEM], ['字串', 'http://a.com/2', NOT_ITEM], ['空字串', '', NOT_ITEM], ['數字', 5, NOT_ITEM],
            ['布林', true, NOT_ITEM], ['BigInt', 5n, NOT_ITEM], ['Symbol', Symbol('s'), NOT_ITEM], ['函數', () => ({}), NOT_ITEM],
            ['空陣列', [], NO_KEY], ['字串陣列', ['http://a.com/2'], NO_KEY], ['物件陣列', [{ url: 'http://a.com/2' }], NO_KEY],
            ['Map', new Map([['url', 'http://a.com/2']]), NO_KEY], ['Set', new Set([1]), NO_KEY], ['Date', new Date(0), NO_KEY], ['正規式', /a/, NO_KEY],
            ['URL 實例', new URL('http://a.com/2'), null], ['then 非函數之物件', { url: 'http://a.com/2', then: 'x' }, null], ['讀取 then 即拋錯之物件', throwingThen, null],
        ]

        it('[element:抓取器] 陣列含非物件元素 → 只有該項列入 invalid(原值帶回)或照常受理,前後項目與其他來源不受影響', async () => {
            const ok3 = { url: 'http://a.com/3' }
            for (const [label, v, reason] of BY_ITEM) {
                const r = normalizeItems([ok, v, ok3])
                assert.deepEqual(r.items.map((x) => x.url), reason === null ? [ok.url, 'http://a.com/2', ok3.url] : [ok.url, ok3.url], label)
                assert.equal(r.invalid.length, reason === null ? 0 : 1, label)
                if (reason !== null) {
                    assert.equal(r.invalid[0].reason, reason, label)
                    assert.equal(r.invalid[0].raw, v, label)
                }
                assert.deepEqual(await runWith([ok, v, ok3]), [[true, '', '', undefined, reason === null ? 3 : 2], [true, '', '', undefined, 1]], label)
            }
            assert.deepEqual(normalizeItems([ok, , ok3]).invalid, [{ reason: NOT_ITEM, raw: undefined }], '稀疏陣列之洞') // eslint-disable-line no-sparse-arrays
        })

        it('[element:抓取器 Promise] 元素有可呼叫之 then(Promise、自製者、函數)→ 整批拒收:該來源記為失敗並指出第一個之索引,其他來源不受影響;normalizeItems 直接呼叫者拋 ContractError', async () => {
            const msg = (at) => `invalid rawItems[${at}]: must not be a Promise`
            const then = () => {}
            for (const [label, v] of [['Promise', Promise.resolve(ok)], ['自製者', { url: 'http://a.com/2', then }], ['函數', Object.assign(() => {}, { then })]]) {
                assert.deepEqual(await runWith([ok, v, v]), failed(msg(1)), label)
                assert.deepEqual(await runWith([null, ok, v]), failed(msg(2)), label)
                assert.throws(() => normalizeItems([v, ok]), (e) => e instanceof ContractError && e.message === msg(0), label)
            }
        })

        it('[element:filter] 未給 seen 者亦逐一檢查 filter 回傳之元素,不把 undefined 等當成新增', async () => {
            for (const [label, v] of NOT_OBJ) {
                const filter = (xs) => (xs[0].url === ok.url ? [...xs, v] : xs)
                assert.deepEqual(await runWith([ok], { filter }), failed('invalid items[1]: must be an object'), label)
            }
        })

        it('[element:物件] 一般物件、類別實例、無原型物件照收;空陣列為 0 筆(對照)', async () => {
            class Row {
                constructor(url) {
                    this.url = url
                }
            }
            const list = [ok, new Row('http://a.com/2'), Object.assign(Object.create(null), { url: 'http://a.com/3' })]
            assert.deepEqual((await runWith(list, { filter: (xs) => [...xs] }))[0], [true, '', '', undefined, 3])
            assert.deepEqual((await runWith([], { filter: (xs) => xs }))[0], [true, '', '', undefined, 0])
        })
    })

    describe('內文抓取器回傳之 links 含 Promise(R16)', function() {

        const MSG = 'links 含 Promise（漏寫 await 或 Promise.all）'
        const link = { url: 'http://a.com/l' }
        const BAD_RETURN = { ok: false, text: '', title: '', links: [], contentLength: 0, reason: 'bad-return', message: MSG }

        it('[links:Promise] 任一元素為 Promise → bad-return 與固定字樣,extra 照帶;不論正文是否足夠、其他欄位能否轉為文字、是否自報失敗', () => {
            const extra = { status: 200 }
            const v = Promise.resolve(link)
            for (const raw of [
                { ok: true, text: '正文', links: [v] }, { ok: true, text: '正文', title: 'T', links: [link, v, null] }, { status: 'success', content: '正文', links: [link, { ...link, then: () => {} }] },
                { ok: true, text: Object.create(null), title: Object.create(null), links: [v] }, { ok: false, reason: 'blocked', links: [v] },
            ]) assert.deepEqual(normalizeContent({ ...raw, extra }), { ...BAD_RETURN, extra })
        })

        it('[links:其他元素] null、undefined、字串、稀疏之洞、讀取 then 即拋錯者、壞連結照舊剔除或受理(對照);links 非陣列視為沒有', () => {
            const odd = {
                url: 'http://a.com/o',
                get then() {
                    throw new Error('讀取即拋錯')
                }
            }
            const r = normalizeContent({ ok: true, text: '正文', links: [null, link, undefined, , 'http://a.com/s', odd, { url: 'mailto:x' }] }) // eslint-disable-line no-sparse-arrays
            assert.deepEqual(r, { ok: true, text: '正文', title: '', links: [{ url: 'http://a.com/l', text: '' }, { url: 'http://a.com/o', text: '' }], contentLength: 2, reason: '', message: '', extra: {} })
            for (const links of [undefined, null, 'x', {}]) assert.deepEqual(normalizeContent({ ok: true, text: '正文', links }).links, [])
        })

        it('[links:runDetailFetch] 該篇記為失敗並記 warn,其他篇照常', async () => {
            const L = mkLog()
            const registry = createFetcherRegistry([{ id: 'd', role: 'detail', kinds: ['k'], fetch: async (x) => ({ ok: true, text: '正文', links: x.links }) }])
            const r = await runDetailFetch({ items: [{ title: '甲', kind: 'k', links: [Promise.resolve(link)] }, { title: '乙', kind: 'k', links: [link] }], registry, log: L.log })
            assert.deepEqual(r.results.map((x) => [x.ok, x.reason, x.message, x.links.length]), [[false, 'bad-return', MSG, 0], [true, '', '', 1]])
            assert.deepEqual(r.stats, { total: 2, ok: 1, failed: 1, chars: 2, links: 1 })
            assert.deepEqual(L.of('warn'), [`內文[甲] 失敗（bad-return：${MSG}）`])
        })
    })

    describe('來源記錄之欄位轉不出文字(R15)', function() {

        const BAD = Object.create(null) //無原型物件:轉文字即拋錯
        const MSG = 'Cannot convert object to primitive value'
        const good = { id: 's2', name: '乙', kind: 'k' }
        //回傳 [各來源之結果, onSource 收到者, 日誌];list 為抓取器回傳之項目
        const runWith = async (src, list = [{ url: 'http://a.com/1' }, { url: 'http://a.com/2' }]) => {
            const L = mkLog()
            const got = []
            const registry = createFetcherRegistry([{ id: 'f', kinds: ['k'], fetch: async () => list }])
            const r = await runListFetch({
                sources: [src, good],
                registry,
                log: L.log,
                onSource: (x) => {
                    got.push([x.ok, x.message])
                },
            })
            return [r.results.map((x) => [x.ok, x.reason, x.message, x.fresh.length, x.invalid.length]), got, L.of('warn')]
        }

        it('[source:欄位] id、name、lang 與指名抓取器者之 kind → 該來源記為失敗並帶原因,不逐項列入 invalid 而仍為成功;其他來源照常放行', async () => {
            for (const [over, label] of [[{ id: BAD }, '甲'], [{ name: BAD }, 'http://s1'], [{ lang: BAD }, '甲'], [{ fetcher: 'f', kind: BAD }, '甲']]) {
                const [res, got, warn] = await runWith({ id: 's1', name: '甲', url: 'http://s1', kind: 'k', ...over })
                assert.deepEqual(res, [[false, 'throw', MSG, 0, 0], [true, '', '', 2, 0]], label)
                assert.deepEqual(got.sort(), [[false, MSG], [true, '']])
                assert.deepEqual(warn, [`來源[${label}] 抓取失敗：${MSG}`])
            }
        })

        it('[source:0 項] 抓取器回傳空陣列者亦為失敗,不因當輪有無項目而異', async () => {
            const [res] = await runWith({ id: 's1', name: BAD, kind: 'k' }, [])
            assert.deepEqual(res, [[false, 'throw', MSG, 0, 0], [true, '', '', 0, 0]])
        })

        it('[source:日誌標籤] 依序取 name、url、id,轉不出文字者改用下一個,皆無為「未命名來源」;標籤不使整輪失敗', async () => {
            for (const [src, label] of [[{ name: BAD, url: BAD, id: 's1' }, 's1'], [{ name: BAD, url: BAD, id: BAD }, '未命名來源'], [{ name: BAD }, '未命名來源']]) {
                const [res, , warn] = await runWith({ kind: 'k', ...src })
                assert.deepEqual(res.map((x) => x[0]), [false, true])
                assert.deepEqual(warn, [`來源[${label}] 抓取失敗：${MSG}`])
            }
        })

        it('[source:日誌標籤之各處] onSource 拋錯、無抓取器(strictUnhandled:false)、欄位讀取即拋錯:標籤改用下一個欄位,兩個來源之結果皆在', async () => {
            const run = async (src, over) => {
                const L = mkLog()
                const registry = createFetcherRegistry([{ id: 'f', kinds: ['k'], fetch: async () => [{ url: 'http://a.com/1' }] }])
                const r = await runListFetch({ sources: [src, good], registry, log: L.log, ...over })
                return [r.results.map((x) => [x.ok, x.reason, x.message, x.fresh.length]), L.of('warn'), L.of('error')]
            }
            const OK = [true, '', '', 1]
            const onSource = throwing(new Error('CB'))
            assert.deepEqual(await run({ kind: 'k', name: BAD, url: BAD, id: 's1' }, { onSource }), [
                [[false, 'throw', MSG, 0], OK],
                [`來源[s1] 抓取失敗：${MSG}`],
                ['來源[s1] 的 onSource 回調失敗（統計未寫回）：CB', '來源[乙] 的 onSource 回調失敗（統計未寫回）：CB'],
            ])
            const none = '來源[http://s1] 無可用抓取器（kind=zz）'
            assert.deepEqual(await run({ kind: 'zz', name: BAD, url: 'http://s1' }, { strictUnhandled: false }), [[[false, 'no-fetcher', none, 0], OK], [`來源[http://s1] 抓取失敗（no-fetcher）：${none}`], []])
            const trap = {
                kind: 'k',
                id: 's1',
                get name() {
                    throw new Error('G')
                }
            }
            assert.deepEqual(await run(trap), [[[false, 'throw', 'G', 0], OK], ['來源[s1] 抓取失敗：G'], []])
        })

        it('[source:sourceName] 來源未給 name(undefined、null)者取項目之 from;給了者(含空字串)以來源為準,皆無者為空字串', () => {
            const nameOf = (source, item) => normalizeItems([{ url: 'http://a.com/1', ...item }], { source }).items[0].sourceName
            for (const source of [{ id: 's' }, { id: 's', name: undefined }, { id: 's', name: null }]) {
                assert.equal(nameOf(source, { from: ' 作者甲 ' }), '作者甲')
                assert.equal(nameOf(source, {}), '')
            }
            assert.equal(nameOf({ name: '來源乙' }, { from: '作者甲' }), '來源乙')
            assert.equal(nameOf({ name: '' }, { from: '作者甲' }), '')
        })

        it('[source:normalizeItems] 來源欄位與 fetcherId 皆於逐項之前轉換:有無項目皆拋出原錯誤;項目自己之欄位轉不出文字者只該筆無效(對照)', () => {
            for (const opt of [{ source: { id: BAD } }, { source: { name: BAD } }, { source: { kind: BAD } }, { source: { lang: BAD } }, { fetcherId: BAD }]) {
                for (const list of [[], [{ url: 'http://a.com/1' }]]) assert.throws(() => normalizeItems(list, opt), { name: 'TypeError', message: MSG })
            }
            const r = normalizeItems([{ url: 'http://a.com/1', title: BAD }, { url: 'http://a.com/2' }], { source: { id: 's', name: 'n', kind: 'k', lang: 'zh' }, fetcherId: 'f' })
            assert.equal(r.invalid.length, 1)
            assert.deepEqual(r.items.map((x) => [x.url, x.sourceId, x.sourceName, x.sourceKind, x.lang, x.fetcherId]), [['http://a.com/2', 's', 'n', 'k', 'zh', 'f']])
        })
    })

    describe('runDetailFetch 之日誌標籤轉不出文字(R15)', function() {

        const BAD = Object.create(null) //無原型物件:轉文字即拋錯
        const run = async (item, over) => {
            const L = mkLog()
            const registry = createFetcherRegistry([{ id: 'd', role: 'detail', kinds: ['k'], fetch: async () => ({ ok: true, text: '正文' }) }])
            const r = await runDetailFetch({ items: [item, { title: '乙', kind: 'k' }], registry, log: L.log, ...over })
            return [r.results.map((x) => [x.ok, x.reason, x.message, x.text]), L.of('info'), L.of('warn'), L.of('error')]
        }
        const OK = [true, '', '', '正文']
        const okLog = (label) => `內文[${label}] 成功（2 字，d）`

        it('[label:完成日誌] 依序取 title、url,空值、讀取即拋錯與轉不出文字者改用下一個,皆不行為「未命名項目」;該篇與其他篇之結果皆在', async () => {
            const trap = {
                url: 'http://u',
                get title() {
                    throw new Error('G')
                }
            }
            for (const [item, label] of [
                [{ title: BAD, url: 'http://u' }, 'http://u'], [{ title: BAD, url: BAD }, '未命名項目'], [{ title: [BAD] }, '未命名項目'], [trap, 'http://u'],
                [{ title: '甲', url: 'http://u' }, '甲'], [{ title: '甲', url: BAD }, '甲'], [{ title: '', url: 'http://u' }, 'http://u'], [{ key: 'k1' }, '未命名項目'],
            ]) assert.deepEqual(await run(Object.defineProperties({ kind: 'k' }, Object.getOwnPropertyDescriptors(item))), [[OK, OK], [okLog(label), okLog('乙')], [], []], label)
        })

        it('[label:無抓取器] strictUnhandled:false 之訊息用同一標籤,其他篇照常', async () => {
            const none = '項目[http://u] 無可用內文抓取器（kind=zz）'
            assert.deepEqual(await run({ title: BAD, url: 'http://u', kind: 'zz' }, { strictUnhandled: false }), [[[false, 'no-fetcher', none, ''], OK], [okLog('乙')], [`內文[http://u] 失敗（no-fetcher：${none}）`], []])
        })

        it('[label:onItem 拋錯] 回調失敗之日誌用同一標籤,結果不遺失', async () => {
            assert.deepEqual(await run({ title: BAD, url: BAD, kind: 'k' }, { onItem: throwing(new Error('CB')) }), [
                [OK, OK], [okLog('未命名項目'), okLog('乙')], [], ['未命名項目', '乙'].map((x) => `內文[${x}] 的 onItem 回調失敗（狀態未寫回）：CB`),
            ])
        })
    })

    describe('timeoutMs 明給 0 為不設限,不套用全域值(R9)', function() {

        //全域 20 毫秒;抓取工作於 ms 毫秒後完成。預期逾時者取遠大於時限之值(LONG):主機忙碌而整個行程停頓時,兩個計時器同時到期會分不出先後
        const LONG = 10000
        const timers = []
        const slow = (v, ms = 60) => () => new Promise((resolve) => {
            timers.push(setTimeout(() => resolve(v), ms))
        })
        afterEach(function() {
            for (const t of timers.splice(0)) clearTimeout(t)
        })
        const runOne = async (role, over, ms) => {
            const f = { id: 'f', role, kinds: ['k'], fetch: slow(role === 'list' ? [] : { ok: true, text: 't' }, ms), ...over }
            const registry = createFetcherRegistry([f])
            const target = [{ kind: 'k', url: 'http://a.com' }]
            const r = role === 'list' ? await runListFetch({ sources: target, registry, timeoutMs: 20 }) : await runDetailFetch({ items: target, registry, timeoutMs: 20 })
            return r.results[0].reason
        }

        for (const role of ['list', 'detail']) {
            it(`[timeout:${role}] 明給 0、'0' → 不逾時;未給、undefined、null → 套用全域而逾時;自身較長 → 不逾時`, async () => {
                assert.equal(await runOne(role, { timeoutMs: 0 }), '')
                assert.equal(await runOne(role, { timeoutMs: '0' }), '')
                assert.equal(await runOne(role, {}, LONG), 'timeout')
                assert.equal(await runOne(role, { timeoutMs: undefined }, LONG), 'timeout')
                assert.equal(await runOne(role, { timeoutMs: null }, LONG), 'timeout')
                assert.equal(await runOne(role, { timeoutMs: 5000 }), '')
            })
        }

        it('[timeout:展開改寫] 以 { ...抓取器, timeoutMs } 改寫者以改寫值為準;未給者回傳物件之 timeoutMs 仍為 0(對照)', async () => {
            const base = defineFetcher({ id: 'f', kinds: ['k'], fetch: slow([], LONG) })
            assert.equal(base.timeoutMs, 0)
            const registry = createFetcherRegistry([{ ...base, timeoutMs: 20 }])
            const r = await runListFetch({ sources: [{ kind: 'k' }], registry })
            assert.equal(r.results[0].reason, 'timeout')
        })

        it('[timeout:attemptFetch] 第 4 參數照值使用,不看抓取器自身之宣告:宣告 90000 而給 30 者逾時;宣告 20 而給 0 者不逾時', async () => {
            const w = defer()
            const e = await errOf(() => attemptFetch(defineFetcher({ id: 'f', timeoutMs: 90000, fetch: () => w.promise }), {}, null, 30))
            assert.equal(e.code, 'TIMEOUT')
            w.resolve()
            assert.equal(await attemptFetch(defineFetcher({ id: 'f', timeoutMs: 20, fetch: slow('v') }), {}, null, 0), 'v')
        })

        it('[timeout:attemptTimeoutOf] 抓取器有給者(含 0)以其為準,未給者用全域值;展開後改寫者以改寫值為準', () => {
            const of = (timeoutMs) => defineFetcher({ id: 'f', fetch: () => 1, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
            for (const [fetcher, want] of [[of(50), 50], [of(0), 0], [of('0'), 0], [of(undefined), 7], [{ ...of(undefined), timeoutMs: 9 }, 9]]) {
                assert.equal(attemptTimeoutOf(fetcher, 7), want)
            }
            assert.equal(attemptTimeoutOf(of(undefined), 0), 0)
        })
    })

    describe('非 Error 之拋出值不遺失訊息(R17)', function() {

        it('[message:runListFetch] 抓取、filter、onSource 拋字串:結果之 message 與日誌皆帶原文,error 為原值', async () => {
            const L = mkLog()
            const got = []
            const registry = createFetcherRegistry([
                { id: 'bad', kinds: ['bad'], fetch: throwing('HTTP 429') },
                { id: 'ok', kinds: ['ok'], fetch: async () => [{ url: 'http://a.com' }] },
            ])
            const r = await runListFetch({
                sources: [{ id: 's1', kind: 'bad' }, { id: 's2', kind: 'ok' }],
                registry,
                log: L.log,
                filter: throwing('F-text'),
                onSource: (x) => {
                    got.push(x.message)
                    throw 'CB-text' // eslint-disable-line no-throw-literal
                },
            })
            assert.deepEqual(r.results.map((x) => [x.reason, x.message, x.error]), [['fetch-error', 'HTTP 429', 'HTTP 429'], ['throw', 'F-text', 'F-text']])
            assert.deepEqual(got, ['HTTP 429', 'F-text'])
            assert.deepEqual(L.of('warn'), ['來源[s1] 抓取失敗（fetch-error）：HTTP 429', '來源[s2] 抓取失敗：F-text'])
            assert.deepEqual(L.of('error'), ['來源[s1] 的 onSource 回調失敗（統計未寫回）：CB-text', '來源[s2] 的 onSource 回調失敗（統計未寫回）：CB-text'])
        })

        it('[message:runDetailFetch] 抓取、契約檢查、onItem 拋字串:結果之 message 與日誌皆帶原文', async () => {
            const L = mkLog()
            const got = []
            //讀 text 即拋字串之回傳值:於契約檢查時拋出(非抓取本身失敗)
            const trap = {
                ok: true,
                get text() {
                    throw 'G-text' // eslint-disable-line no-throw-literal
                }
            }
            const registry = createFetcherRegistry([
                { id: 'bad', role: 'detail', kinds: ['bad'], fetch: throwing('HTTP 429') },
                { id: 'trap', role: 'detail', kinds: ['trap'], fetch: async () => trap },
            ])
            const r = await runDetailFetch({
                items: [{ title: 't1', kind: 'bad' }, { title: 't2', kind: 'trap' }],
                registry,
                log: L.log,
                onItem: (x) => {
                    got.push(x.message)
                    throw 'CB-text' // eslint-disable-line no-throw-literal
                },
            })
            assert.deepEqual(r.results.map((x) => [x.reason, x.message, x.error]), [['fetch-error', 'HTTP 429', 'HTTP 429'], ['throw', 'G-text', 'G-text']])
            assert.deepEqual(got, ['HTTP 429', 'G-text'])
            assert.deepEqual(L.of('warn'), ['內文[t1] 失敗（fetch-error：HTTP 429）', '內文[t2] 失敗：G-text'])
            assert.deepEqual(L.of('error'), ['內文[t1] 的 onItem 回調失敗（狀態未寫回）：CB-text', '內文[t2] 的 onItem 回調失敗（狀態未寫回）：CB-text'])
        })

        it('[callback:同一份內容] runDetailFetch 交給 onItem 者與 results 該項之鍵與值皆相同:成功、抓取失敗、無抓取器、契約檢查時拋錯四種;拋錯者 fetcherId 為空字串', async () => {
            const trap = {
                ok: true,
                get text() {
                    throw new Error('G')
                }
            }
            const registry = createFetcherRegistry([
                { id: 'good', role: 'detail', kinds: ['good'], fetch: async () => ({ ok: true, text: '正文' }) },
                { id: 'bad', role: 'detail', kinds: ['bad'], fetch: throwing(new Error('E')) },
                { id: 'trap', role: 'detail', kinds: ['trap'], fetch: async () => trap },
            ])
            const items = ['good', 'bad', 'none', 'trap'].map((kind) => ({ kind }))
            const got = new Map()
            const { results, stats } = await runDetailFetch({ items, registry, strictUnhandled: false, onItem: (x) => got.set(x.item, x) })
            assert.deepEqual(results.map((x) => [x.reason, x.fetcherId]), [['', 'good'], ['fetch-error', 'bad'], ['no-fetcher', ''], ['throw', '']])
            for (const x of results) {
                assert.deepEqual(Object.keys(got.get(x.item)), Object.keys(x), x.reason)
                assert.deepEqual(got.get(x.item), x, x.reason)
            }
            assert.deepEqual(Object.keys(results[3]), ['item', 'fetcherId', 'ok', 'reason', 'message', 'error', 'text', 'title', 'links', 'contentLength', 'ms'])
            const { text, title, links, contentLength } = results[3]
            assert.deepEqual({ text, title, links, contentLength }, { text: '', title: '', links: [], contentLength: 0 })
            assert.equal(stats.chars, 2, '失敗之項不計入字數')
        })

        it('[errText] 依序取自身訊息、errors 各項之訊息(以「; 」相連)、非空字串之 code,皆無者為「未知原因」;不為空字串', () => {
            const agg = (errors, over) => Object.assign(new AggregateError(errors, ''), over)
            for (const [v, want] of [
                [new Error('m'), 'm'], ['text', 'text'], [{ message: 'o' }, 'o'], [0, '0'], [false, 'false'],
                [agg([new Error('e0'), new Error('e1')], { code: 'C' }), 'e0; e1'],
                [Object.assign(new AggregateError([new Error('e0')], 'own'), { code: 'C' }), 'own'],
                [agg([new Error('')], { code: 'C' }), 'C'], [agg([], { code: 'C' }), 'C'], [agg(['s0'], {}), 's0'],
                [Object.assign(new Error(''), { code: 'C' }), 'C'], [Object.assign(new Error(''), { errors: 'x', code: 'C' }), 'C'],
                [agg([], {}), '未知原因'], [Object.assign(new Error(''), { code: 5 }), '未知原因'], [new Error(''), '未知原因'],
                [undefined, '未知原因'], [null, '未知原因'], ['', '未知原因'],
            ]) {
                assert.equal(errText(v), want)
            }
        })

        it('[message:AggregateError] 連線失敗之空訊息 AggregateError:兩個 runner 之 message 與日誌皆帶首筆原因', async () => {
            const L = mkLog()
            const err = Object.assign(new AggregateError([new Error('connect ECONNREFUSED ::1:9')], ''), { code: 'ECONNREFUSED' })
            const registry = createFetcherRegistry([{ id: 'a', kinds: ['k'], fetch: throwing(err) }, { id: 'b', role: 'detail', kinds: ['k'], fetch: throwing(err) }])
            const r1 = await runListFetch({ sources: [{ id: 's', kind: 'k' }], registry, log: L.log })
            const r2 = await runDetailFetch({ items: [{ title: 't', kind: 'k' }], registry, log: L.log })
            assert.deepEqual([r1.results[0].message, r2.results[0].message], ['connect ECONNREFUSED ::1:9', 'connect ECONNREFUSED ::1:9'])
            assert.deepEqual(L.of('warn'), ['來源[s] 抓取失敗（fetch-error）：connect ECONNREFUSED ::1:9', '內文[t] 失敗（fetch-error：connect ECONNREFUSED ::1:9）'])
        })

        it('[message:空拋出值] filter 與契約檢查拋出 undefined 者,message 與日誌為「未知原因」', async () => {
            const L = mkLog()
            const trap = {
                get text() {
                    throw undefined // eslint-disable-line no-throw-literal
                }
            }
            const registry = createFetcherRegistry([{ id: 'a', kinds: ['k'], fetch: async () => [] }, { id: 'b', role: 'detail', kinds: ['k'], fetch: async () => trap }])
            const got = []
            const see = (x) => {
                got.push(x.message)
            }
            const r1 = await runListFetch({ sources: [{ id: 's', kind: 'k' }], registry, log: L.log, filter: throwing(undefined), onSource: see })
            const r2 = await runDetailFetch({ items: [{ title: 't', kind: 'k' }], registry, log: L.log, onItem: see })
            assert.deepEqual([r1.results[0].message, r2.results[0].message, ...got], Array(4).fill('未知原因'))
            assert.deepEqual(L.of('warn'), ['來源[s] 抓取失敗：未知原因', '內文[t] 失敗：未知原因'])
        })

        it('[callback:拋出值] onSource、onItem 以 undefined、null、空字串、0、false 或 Error 拋出或 reject:一律記 error;正常完成者不記(對照)', async () => {
            const registry = createFetcherRegistry([{ id: 'a', kinds: ['k'], fetch: async () => [] }, { id: 'b', role: 'detail', kinds: ['k'], fetch: async () => ({ ok: true, text: 't' }) }])
            const run = async (cb) => {
                const L = mkLog()
                await runListFetch({ sources: [{ id: 's', kind: 'k' }], registry, log: L.log, onSource: cb })
                await runDetailFetch({ items: [{ title: 't', kind: 'k' }], registry, log: L.log, onItem: cb })
                return L.of('error')
            }
            for (const [v, why] of [[undefined, '未知原因'], [null, '未知原因'], ['', '未知原因'], [0, '0'], [false, 'false'], [new Error('E'), 'E']]) {
                const want = [`來源[s] 的 onSource 回調失敗（統計未寫回）：${why}`, `內文[t] 的 onItem 回調失敗（狀態未寫回）：${why}`]
                assert.deepEqual(await run(throwing(v)), want)
                assert.deepEqual(await run(() => Promise.reject(v)), want)
            }
            assert.deepEqual(await run(() => undefined), [])
            assert.deepEqual(await run(async () => null), [])
        })

        it('[message:逾時之 signal] 抓取逾時照舊以 signal 通知(對照)', async () => {
            const w = defer()
            let sig = null
            const registry = createFetcherRegistry([{
                id: 'f',
                kinds: ['k'],
                timeoutMs: 10,
                fetch: (s, c, o) => {
                    sig = o.signal
                    return w.promise
                }
            }])
            const r = await runListFetch({ sources: [{ kind: 'k' }], registry })
            assert.equal(r.results[0].reason, 'timeout')
            assert.equal(sig.aborted, true)
            w.resolve([])
        })
    })
})
