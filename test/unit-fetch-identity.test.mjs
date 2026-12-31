// unit-fetch-identity.test.mjs — 契約層與檢測層之身分一致:網址設定逐鍵取自身分之 keyOpt、opt.identity 與 opt.seen 不同者拒絕、
//   檢測層判為無效者併入該來源之 invalid 且各數相符、契約參數之合併、清單有洞、normalizeUrl 一次篩完查詢參數
// spec 來源:src/fetch/itemContract.mjs、runListFetch.mjs、runDetailFetch.mjs、src/dedup/identity.mjs、src/util/normalizeUrl.mjs 之 JSDoc;
//   README〈數值設定與主鍵策略之判讀〉;規則帳本 R15、R16、R21
// 一律用記憶體替身 ORM,不開真實資料庫
// 執行:npx mocha --no-parallel test/unit-fetch-identity.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { mkLog, errOf } from './tools/testKit.mjs'

const {
    createFetcherRegistry, createIdentity, createSeenStore, defineFetcher, openCollection, normalizeItem, normalizeItems, normalizeUrl, unwrapRedirectUrl,
    keyStrategies, runListFetch, runDetailFetch, definePipeline, runPipeline, normalizeLogger, nullLogger, ContractError, DEFAULT_UNWRAP_RULES,
} = WDataPipeline

//以 Map 為庫之檢測器:insert 為「不存在才寫入」;回傳 { seen, db }
function memSeen(spec) {
    const db = new Map()
    const WOrm = () => ({
        insert: async (rs) => rs.map((r) => {
            const isNew = !db.has(r.id)
            if (isNew) db.set(r.id, r)
            return { ok: 1, nInserted: isNew ? 1 : 0 }
        }),
        selectByPk: async (id) => db.get(id),
        close: async () => {},
    })
    const collection = openCollection({ WOrm, path: './test/_tmp/unused', db: 'd', cl: 'c1' })
    return { db, seen: createSeenStore({ collection, ...spec }) }
}

//一個來源回傳 raws;over 併入 runListFetch 之 opt,contract 為抓取器自身之契約參數
const listOnce = (raws, over = {}, contract = undefined) => runListFetch({
    sources: [{ id: 's', kind: 'k' }],
    registry: createFetcherRegistry([{ id: 'f', kinds: ['k'], fetch: async () => raws, contract }]),
    ...over,
})

//挖去第 at 個元素之複本(稀疏陣列)
const holed = (xs, at) => {
    const r = [...xs]
    delete r[at]
    return r
}

const isContract = (e, message) => {
    assert.ok(e instanceof ContractError, `${e?.name}: ${e?.message}`)
    assert.equal(e.message, message)
}

const KEEP = { dropParams: [] } //一律不剝除
const REF = 'https://example.com/a?ref=1&id=2#h'
const REF_KEPT = 'https://example.com/a?ref=1&id=2'
const REF_CUT = 'https://example.com/a?id=2'
const RULES = [{ host: 'agg.example.com', path: '/go', param: 'u' }]
const AGG = 'https://agg.example.com/go?u=https%3A%2F%2Fexample.com%2Fp%3Fref%3D1%26x%3D2'
const BING = 'https://www.bing.com/news/apiclick.aspx?ref=x&url=https%3A%2F%2Fexample.com%2Fn'


describe('unit-fetch-identity', function() {

    describe('網址設定逐鍵取自身分之 keyOpt', function() {

        for (const keyOf of ['raw', 'asis', 'normalized', 'unwrapped']) {
            it(`[setting:${keyOf}] 只於 keyOpt 給 normalizeUrlOpt:normalizeItem、normalizeItems、runListFetch 入庫之主鍵皆與以原網址查詢者相同,再抓一次為重複`, async () => {
                const { seen, db } = memSeen({ keyOf, keyOpt: { normalizeUrlOpt: KEEP } })
                const want = keyOf === 'asis' ? REF_KEPT : keyStrategies.raw(REF_KEPT)
                assert.equal(seen.idOf(REF), want)
                const one = normalizeItem({ url: REF }, { identity: seen.identity }).item
                assert.deepEqual([one.id, one.canonicalUrl, one.url], [want, REF_KEPT, REF])
                const { items } = normalizeItems([{ url: REF }], { identity: seen.identity })
                assert.deepEqual([items[0].id, items[0].canonicalUrl], [want, REF_KEPT])
                const r1 = await listOnce([{ url: REF }], { seen })
                assert.deepEqual([...db.keys()], [want])
                assert.equal(r1.results[0].items[0].canonicalUrl, REF_KEPT)
                assert.equal(await seen.has(REF), true)
                assert.equal(await seen.has({ url: REF }), true)
                assert.deepEqual((await listOnce([{ url: REF }], { seen })).stats, { sources: 1, ok: 1, failed: 0, items: 1, filtered: 0, fresh: 0, dup: 1, invalid: 0 })
            })
        }

        it('[setting:批內去重] keyOpt 保留之參數不同者為兩個項目,不在批內互相擋掉;只給 opt.identity(無 seen)者亦同', async () => {
            const raws = [{ url: 'https://example.com/a?ref=1' }, { url: 'https://example.com/a?ref=2' }]
            const spec = { keyOf: 'raw', keyOpt: { normalizeUrlOpt: KEEP } }
            for (const over of [{ seen: memSeen(spec).seen }, { identity: createIdentity(spec) }]) {
                const r = (await listOnce(raws, over)).results[0]
                assert.deepEqual([r.items.length, r.dupInBatch, r.fresh.length], [2, 0, 2])
            }
            assert.equal((await listOnce(raws, { seen: memSeen({ keyOf: 'raw' }).seen })).results[0].dupInBatch, 1, '未給 keyOpt 者照預設剝除(對照)')
        })

        it('[setting:unwrapRules] 只於 keyOpt 給 unwrapRules:入庫之網址依該規則解轉址,以原網址查得到', async () => {
            const { seen, db } = memSeen({ keyOf: 'asis', keyOpt: { unwrapRules: RULES } })
            await listOnce([{ url: AGG }], { seen })
            assert.deepEqual([...db.keys()], ['https://example.com/p?x=2'])
            assert.equal(await seen.has(AGG), true)
        })

        it('[setting:逐鍵] contract 只給其中一鍵者,另一鍵仍取自 keyOpt;contract 與抓取器之 contract 之該鍵為 undefined、null 者視為未給', async () => {
            const identity = createIdentity({ keyOf: 'asis', keyOpt: { unwrapRules: RULES, normalizeUrlOpt: KEEP } })
            const urlOf = (contract) => normalizeItem({ url: AGG }, { identity, ...contract }).item.canonicalUrl
            assert.equal(urlOf({}), 'https://example.com/p?ref=1&x=2')
            assert.equal(urlOf({ normalizeUrlOpt: { dropParams: /^x$/ } }), 'https://example.com/p?ref=1')
            assert.equal(urlOf({ unwrapRules: [] }), AGG)
            for (const v of [undefined, null]) {
                assert.equal(urlOf({ normalizeUrlOpt: v, unwrapRules: v }), 'https://example.com/p?ref=1&x=2')
                const r = await listOnce([{ url: AGG }], { identity, contract: { normalizeUrlOpt: v } }, { unwrapRules: v })
                assert.equal(r.results[0].items[0].canonicalUrl, 'https://example.com/p?ref=1&x=2')
            }
        })

        it('[setting:兩者皆給而不同] canonicalUrl 依 contract,以原網址查詢者依 keyOpt,兩者不同主鍵(使用端明示之差異);給同一份者相同', async () => {
            const keyOpt = { normalizeUrlOpt: KEEP }
            const a = memSeen({ keyOf: 'asis', keyOpt })
            await listOnce([{ url: REF }], { seen: a.seen, contract: { normalizeUrlOpt: {} } })
            assert.deepEqual([...a.db.keys()], [REF_CUT])
            assert.equal(await a.seen.has(REF), false)
            const b = memSeen({ keyOf: 'asis', keyOpt })
            await listOnce([{ url: REF }], { seen: b.seen, contract: keyOpt })
            assert.deepEqual([...b.db.keys()], [REF_KEPT])
            assert.equal(await b.seen.has(REF), true)
        })

        it('[setting:unwrap] contract.unwrap 為 false 者不解轉址,不論 keyOpt 有無 unwrapRules', () => {
            for (const keyOpt of [undefined, { unwrapRules: RULES }]) {
                const identity = createIdentity({ keyOf: 'asis', keyOpt })
                assert.equal(normalizeItem({ url: AGG }, { identity, unwrap: false }).item.canonicalUrl, AGG)
            }
        })

        it('[setting:讀取時點] keyOpt 之內容於算主鍵時才讀,契約層與查詢側讀到的是同一份', () => {
            const keyOpt = {}
            const identity = createIdentity({ keyOf: 'asis', keyOpt })
            const idOf = () => normalizeItem({ url: REF }, { identity }).item.id
            assert.deepEqual([idOf(), identity.of(REF)], [REF_CUT, REF_CUT])
            keyOpt.normalizeUrlOpt = KEEP
            assert.deepEqual([idOf(), identity.of(REF)], [REF_KEPT, REF_KEPT])
        })

        it('[setting:預設不變] 未給 keyOpt、給空物件、沒有 identity,與自製之身分物件:canonicalUrl 皆為預設規則之結果(對照)', () => {
            const own = { naturalKeyOf: (it) => it.canonicalUrl, of: (it) => it.canonicalUrl }
            for (const identity of [undefined, createIdentity({ keyOf: 'asis' }), createIdentity({ keyOf: 'asis', keyOpt: {} }), createIdentity({ keyOf: 'asis', keyOpt: null }), own]) {
                const urlOf = (url) => normalizeItem({ url }, { identity }).item.canonicalUrl
                assert.equal(urlOf(REF), REF_CUT)
                assert.equal(urlOf(BING), 'https://example.com/n')
                assert.equal(urlOf(AGG), AGG)
            }
        })

        it('[setting:沿用舊主鍵] 已有資料庫而要維持改版前之主鍵者:contract 明給預設值,入庫之主鍵與未給 keyOpt 時相同', async () => {
            const { seen, db } = memSeen({ keyOf: 'raw', keyOpt: { normalizeUrlOpt: KEEP, unwrapRules: RULES } })
            await listOnce([{ url: REF }, { url: BING }], { seen, contract: { normalizeUrlOpt: {}, unwrapRules: DEFAULT_UNWRAP_RULES } })
            assert.deepEqual([...db.keys()], [keyStrategies.raw(REF_CUT), keyStrategies.raw('https://example.com/n')])
        })

        it('[setting:空值之 unwrapRules] keyOpt.unwrapRules 為 null 者視為未給,查詢側與入庫側皆用預設規則;unwrapRedirectUrl 之 rules 為 null 者亦同,空陣列為不解(對照)', () => {
            for (const keyOf of ['asis', 'normalized', 'unwrapped']) {
                const identity = createIdentity({ keyOf, keyOpt: { unwrapRules: null } })
                assert.equal(identity.of(BING), createIdentity({ keyOf }).of(BING), keyOf)
                assert.equal(normalizeItem({ url: BING }, { identity }).item.id, identity.of(BING), keyOf)
            }
            assert.equal(keyStrategies.unwrapped(BING, { unwrapRules: null }), keyStrategies.raw('https://example.com/n'))
            assert.equal(unwrapRedirectUrl(BING, null), 'https://example.com/n')
            assert.equal(unwrapRedirectUrl(BING, []), BING)
        })
    })

    describe('opt.seen 與 opt.identity', function() {

        const MSG = 'invalid opt.identity: must be the same object as opt.seen.identity when both are given'

        it('[both:不同] 開工前拋 ContractError,抓取函數一次都未呼叫;定義相同而不是同一物件者亦同', async () => {
            let calls = 0
            const { seen, db } = memSeen({ keyOf: 'raw' })
            for (const identity of [createIdentity({ keyOf: 'asis' }), createIdentity({ keyOf: 'raw' })]) {
                const e = await errOf(() => runListFetch({
                    sources: [{ id: 's', kind: 'k' }],
                    registry: createFetcherRegistry([{
                        id: 'f',
                        kinds: ['k'],
                        fetch: async () => {
                            calls++
                            return []
                        }
                    }]),
                    seen,
                    identity,
                }))
                isContract(e, MSG)
            }
            assert.deepEqual([calls, db.size], [0, 0])
        })

        it('[both:相同或只給其一] 同一物件、只給 seen、只給 identity、identity 為 null、沒有 identity 之自製檢測器 → 照常執行(對照)', async () => {
            const { seen } = memSeen({ keyOf: 'asis' })
            const other = createIdentity({ keyOf: 'asis' })
            const own = { admit: async (items) => ({ fresh: items, dup: 0 }) }
            for (const over of [{ seen, identity: seen.identity }, { seen }, { seen, identity: null }, { identity: other }, { seen: own, identity: other }]) {
                const r = await listOnce([{ url: REF }], over)
                assert.equal(r.results[0].ok, true, r.results[0].message)
                assert.equal(r.results[0].items[0].id, REF_CUT)
            }
        })
    })

    describe('檢測層判為無效者與各數相符', function() {

        const NO_KEY = '無法取得自然鍵（key／canonicalUrl／url 皆空）'
        const wipe = (it) => ({ ...it, key: '', url: '', canonicalUrl: '' })

        it('[invalid:併入] filter 改寫後沒有識別欄位者:列入該來源之 invalid(排在契約層所列者之後)與 stats.invalid,onSource 收到同一份', async () => {
            const { seen } = memSeen({ keyOf: 'asis' })
            const got = []
            const bad = { title: '無識別' }
            const r = await listOnce([{ url: 'https://a.com/1' }, bad, { url: 'https://a.com/2' }], {
                seen,
                filter: (xs) => xs.map((x) => (x.url.endsWith('1') ? wipe(x) : x)),
                onSource: (x) => {
                    got.push(x.invalid)
                },
            })
            const s = r.results[0]
            assert.deepEqual(s.invalid, [{ reason: '缺少 key 與 url（無法識別）', raw: bad }, { reason: NO_KEY, raw: wipe(s.items[0]) }])
            assert.deepEqual(got, [s.invalid])
            assert.deepEqual(r.stats, { sources: 1, ok: 1, failed: 0, items: 2, filtered: 0, fresh: 1, dup: 0, invalid: 2 })
        })

        it('[invalid:不變式] 批內重複、契約層無效、業務過濾、已抓過、新增、檢測層無效任意組合:原始項目數恰為六者之和,items 恰為後四者之和', async () => {
            const url = (n) => `https://a.com/${n}`
            const kinds = {
                batch: () => ({ url: url('same') }),
                contract: () => ({ title: 't' }),
                cut: (n) => ({ url: url(`cut${n}`) }),
                dup: (n) => ({ url: url(`old${n}`) }),
                fresh: (n) => ({ url: url(`new${n}`) }),
                wipe: (n) => ({ url: url(`wipe${n}`) }),
            }
            const names = Object.keys(kinds)
            for (let mask = 0; mask < 2 ** names.length; mask++) {
                const on = names.filter((_, i) => mask & (1 << i))
                const { seen } = memSeen({ keyOf: 'asis' })
                await seen.admit([0, 1, 2].map((n) => kinds.dup(n)))
                const raws = on.flatMap((k) => [0, 1, 2].map((n) => kinds[k](n)))
                const { results, stats } = await listOnce(raws, {
                    seen,
                    filter: (xs) => xs.filter((x) => !x.url.includes('/cut')).map((x) => (x.url.includes('/wipe') ? wipe(x) : x)),
                })
                const s = results[0]
                const n = (k) => (on.includes(k) ? 3 : 0)
                const inDetect = s.invalid.filter((x) => x.reason === NO_KEY).length
                assert.equal(raws.length, s.dupInBatch + s.filtered + s.dupCount + s.fresh.length + s.invalid.length, on.join())
                assert.equal(s.items.length, s.filtered + s.dupCount + s.fresh.length + inDetect, on.join())
                assert.deepEqual(
                    [s.filtered, s.dupCount, s.fresh.length, inDetect, stats.invalid],
                    [n('cut'), n('dup'), n('fresh') + (on.includes('batch') ? 1 : 0), n('wipe'), n('wipe') + n('contract')],
                    on.join()
                )
            }
        })

        it('[invalid:警告] 同一批只印一次:有 opt.log 者由其印出(只有 info 者亦同),檢測器自己之日誌不印;沒有可用之 opt.log 者由檢測器之日誌印', async () => {
            const own = '去重檢測：1 項無法識別而未放行'
            const mine = `來源[s] 有 1 項無法識別而未放行：${NO_KEY}`
            const run = async (pick) => {
                const a = mkLog()
                const b = mkLog()
                const { seen } = memSeen({ keyOf: 'asis', log: b.log })
                await listOnce([{ url: REF }], { seen, log: pick(a.log), filter: (xs) => xs.map(wipe) })
                return [a, b].map((L) => L.lines.map((x) => x.msg).filter((m) => m.includes('無法識別')))
            }
            assert.deepEqual(await run((log) => log), [[mine], []])
            assert.deepEqual(await run(({ info }) => ({ info })), [[mine], []])
            assert.deepEqual(await run(({ warn }) => ({ warn })), [[mine], []])
            for (const log of [undefined, null, {}]) assert.deepEqual(await run(() => log), [[], [own]])
        })

        it('[invalid:警告之誰印] 原始、正規化一次與兩次、管道內之 ctx.log × 有無 warn、info:恰印一次,有其一者由 opt.log 印,皆無者由檢測器印', async () => {
            const own = '去重檢測：1 項無法識別而未放行'
            const mine = `來源[s] 有 1 項無法識別而未放行：${NO_KEY}`
            const forms = {
                原始: (log, go) => go(log),
                正規化一次: (log, go) => go(normalizeLogger(log)),
                正規化兩次: (log, go) => go(normalizeLogger(normalizeLogger(log))),
                管道內之ctxLog: async (log, go) => {
                    const r = await runPipeline(definePipeline({ name: 'p', log, stages: [{ name: 's', run: (ctx) => go(ctx.log) }] }))
                    assert.equal(r.ok, true)
                },
            }
            for (const [form, use] of Object.entries(forms)) {
                for (const has of [['warn', 'info'], ['warn'], ['info'], ['error', 'debug'], []]) {
                    const a = mkLog()
                    const b = mkLog()
                    const { seen } = memSeen({ keyOf: 'asis', log: b.log })
                    const log = Object.fromEntries(has.map((k) => [k, (msg) => a.log.info(msg)]))
                    await use(log, (given) => listOnce([{ url: REF }], { seen, log: given, filter: (xs) => xs.map(wipe) }))
                    const got = [a, b].map((L) => L.lines.map((x) => x.msg).filter((m) => m.includes('無法識別')))
                    assert.deepEqual(got, has.includes('warn') || has.includes('info') ? [[mine], []] : [[], [own]], `${form} ${has}`)
                }
            }
            //nullLogger 亦印不出東西
            const b = mkLog()
            const { seen } = memSeen({ keyOf: 'asis', log: b.log })
            await listOnce([{ url: REF }], { seen, log: nullLogger(), filter: (xs) => xs.map(wipe) })
            assert.deepEqual(b.of('warn'), [own])
        })

        it('[invalid:警告文字] 各項之原因以「；」相連,逾 200 字者截去並補 ...', async () => {
            const run = async (n) => {
                const L = mkLog()
                const { seen } = memSeen({ keyOf: 'asis' })
                await listOnce(Array.from({ length: n }, (_, i) => ({ url: `https://a.com/${i}` })), { seen, log: L.log, filter: (xs) => xs.map(wipe) })
                return L.of('warn')
            }
            assert.deepEqual(await run(2), [`來源[s] 有 2 項無法識別而未放行：${NO_KEY}；${NO_KEY}`])
            assert.deepEqual(await run(20), [`來源[s] 有 20 項無法識別而未放行：${Array(20).fill(NO_KEY).join('；').slice(0, 200)}...`])
        })

        it('[invalid:沒有者不印] 全部可識別者兩處皆不印;直接呼叫 admit 者照舊由檢測器之日誌印一次(對照)', async () => {
            const L = mkLog()
            const { seen } = memSeen({ keyOf: 'asis', log: L.log })
            await listOnce([{ url: REF }], { seen, log: L.log })
            assert.deepEqual(L.of('warn'), [])
            await seen.admit([{ title: 't' }])
            assert.deepEqual(L.of('warn'), ['去重檢測：1 項無法識別而未放行'])
        })

        it('[record:脈絡] toRecord 收到正規化後之項目與 { source, fetcher, id }:來源為原物件,id 為入庫之主鍵(對照)', async () => {
            const got = []
            const { db, seen } = memSeen({ keyOf: 'asis' })
            const toRecord = (item, meta) => {
                got.push([item, meta])
                return { url: item.url }
            }
            const r = await listOnce([{ url: REF }], { seen, toRecord })
            assert.equal(got.length, 1)
            const [item, meta] = got[0]
            assert.equal(item, r.results[0].items[0])
            assert.deepEqual(Object.keys(meta).sort(), ['fetcher', 'id', 'source'])
            assert.equal(meta.source, r.results[0].source)
            assert.deepEqual([meta.source.id, meta.fetcher.id, meta.id], ['s', 'f', [...db.keys()][0]])
        })

        it('[invalid:自製檢測器] admit 之回傳沒有 invalid 者視為沒有無效項目', async () => {
            const r = await listOnce([{ url: REF }], { seen: { admit: async (items) => ({ fresh: items, dup: 0 }) } })
            assert.deepEqual([r.results[0].ok, r.results[0].invalid], [true, []])
        })
    })

    describe('抓取器之 contract 與 opt.contract 之合併', function() {

        const raws = [1, 2, 3].map((n) => ({ url: `https://a.com/${n}`, text: 'abcdef' }))

        it('[contract:未給之鍵] 抓取器之 contract 有該鍵而值為 undefined、null 者,用 opt.contract 之值(maxItems、maxTextChars、unwrap、normalizeUrlOpt)', async () => {
            const contract = { maxItems: 2, maxTextChars: 3, unwrap: false, normalizeUrlOpt: KEEP }
            for (const v of [undefined, null]) {
                const own = { maxItems: v, maxTextChars: v, unwrap: v, normalizeUrlOpt: v }
                const a = (await listOnce(raws, { contract }, own)).results[0].items
                assert.deepEqual(a.map((x) => x.text), ['abc', 'abc'])
                assert.equal((await listOnce([{ url: BING }], { contract }, own)).results[0].items[0].canonicalUrl, BING)
            }
        })

        it('[contract:有給之鍵] 抓取器之 contract 優先,0 與 false 是有給;normalizeUrlOpt 整包取代,不逐層合併(對照)', async () => {
            assert.equal((await listOnce(raws, { contract: { maxItems: 2 } }, { maxItems: 1 })).results[0].items.length, 1)
            assert.equal((await listOnce(raws, { contract: { maxItems: 2 } }, { maxItems: 0 })).results[0].items.length, 3)
            assert.equal((await listOnce([{ url: BING }], { contract: { unwrap: true } }, { unwrap: false })).results[0].items[0].canonicalUrl, 'https://www.bing.com/news/apiclick.aspx?url=https%3A%2F%2Fexample.com%2Fn')
            const r = await listOnce([{ url: REF }], { contract: { normalizeUrlOpt: KEEP } }, { normalizeUrlOpt: {} })
            assert.equal(r.results[0].items[0].canonicalUrl, REF_CUT)
        })

        it('[contract:沒有此欄] 以展開改寫 defineFetcher 之產出而 contract 為 undefined、null 者,照用 opt.contract,不視為抓取失敗(對照)', async () => {
            for (const v of [undefined, null]) {
                const f = { ...defineFetcher({ id: 'f', kinds: ['k'], fetch: async () => raws }), contract: v }
                const { ok, items } = (await listOnce(raws, { registry: createFetcherRegistry([f]), contract: { maxItems: 2 } })).results[0]
                assert.deepEqual([ok, items.length], [true, 2])
            }
        })

        it('[contract:兩個流程一致] runDetailFetch 之 minTextChars 同此規則(對照)', async () => {
            for (const v of [undefined, null]) {
                const registry = createFetcherRegistry([{ id: 'd', role: 'detail', kinds: ['k'], contract: { minTextChars: v }, fetch: async () => ({ ok: true, text: 'ab' }) }])
                const r = await runDetailFetch({ items: [{ url: REF, kind: 'k' }], registry, minTextChars: 3 })
                assert.equal(r.results[0].reason, 'too-short')
            }
        })
    })

    describe('清單有洞(稀疏陣列)', function() {

        const list = { id: 'f', kinds: ['k'], fetch: async () => [{ url: REF }] }
        const detail = { id: 'd', role: 'detail', kinds: ['k'], fetch: async () => ({ ok: true, text: 't' }) }
        const three = ['x', 'y', 'z'].map((id) => ({ id, kind: 'k', url: `https://a.com/${id}` }))

        it('[hole:sources] 洞視為 undefined 之來源:開工前拋 ContractError 並列其索引;strictUnhandled 為 false 者記為失敗,其餘照抓', async () => {
            const registry = createFetcherRegistry([list])
            const sources = holed(three, 1)
            isContract(await errOf(() => runListFetch({ sources, registry })), 'invalid opt.sources: every source must be handled by a registered fetcher (unhandled index: 1; registered: f(list:k))')
            const r = await runListFetch({ sources, registry, strictUnhandled: false })
            assert.deepEqual(r.results.map((x) => [x.source?.id, x.ok, x.reason]), [['x', true, ''], [undefined, false, 'no-fetcher'], ['z', true, '']])
        })

        it('[hole:items] 洞視為 undefined 之項目:開工前拋 ContractError 並列其索引;strictUnhandled 為 false 者記為失敗,其餘照抓', async () => {
            const registry = createFetcherRegistry([detail])
            const items = holed(three, 0)
            isContract(await errOf(() => runDetailFetch({ items, registry })), 'invalid opt.items: every item must be handled by a registered detail fetcher (unhandled index: 0; registered: d(detail:k))')
            const r = await runDetailFetch({ items, registry, strictUnhandled: false })
            assert.deepEqual(r.results.map((x) => [x.item?.id, x.ok, x.reason]), [[undefined, false, 'no-fetcher'], ['y', true, ''], ['z', true, '']])
        })

        it('[hole:定義期] definePipeline 之 stages、createFetcherRegistry 之清單有洞者,與該位置為 undefined 者拋同一 ContractError', () => {
            const stage = { name: 'a', run: () => 1 }
            assert.throws(() => definePipeline({ name: 'p', stages: holed([stage, stage], 1) }), (e) => e instanceof ContractError && e.message === '階段缺少 name')
            assert.throws(() => createFetcherRegistry(holed([list, list], 1)), (e) => e instanceof ContractError && e.message === '抓取器缺少 id')
        })

        it('[hole:dropParams] 正規式陣列有洞者拒收,不當成少一個樣式', () => {
            for (const at of [0, 1]) {
                assert.throws(() => normalizeUrl(REF, { dropParams: holed([/^a/, /^b/], at) }), (e) => e instanceof ContractError && e.message === 'invalid opt.dropParams: must be a RegExp or an array of RegExp')
            }
        })
    })

    describe('normalizeUrl 剝除參數', function() {

        it('[params:輸出] 剝除者全數去掉,留下者依原次序(含重複名、空名、空值);沒有可剝除者查詢字串原樣不動;全數剝除者不留問號', () => {
            for (const [url, want] of [
                ['https://a.com/p?utm_source=1&x=1&utm_source=2&y=%20a&x=2', 'https://a.com/p?x=1&y=+a&x=2'],
                ['https://a.com/p?y=%20a&&z', 'https://a.com/p?y=%20a&&z'],
                ['https://a.com/p?=1&ref=2&&z', 'https://a.com/p?=1&z='],
                ['https://a.com/p?ref=2&n=%E4%B8%AD\'(b)', 'https://a.com/p?n=%E4%B8%AD%27%28b%29'],
                ['https://a.com/p/?utm_a=1&ref=2', 'https://a.com/p'],
                ['https://a.com/?ref=1', 'https://a.com/'],
                ['mailto:a@b.c?ref=1&x=2', 'mailto:a@b.c?x=2'],
            ]) assert.equal(normalizeUrl(url), want, url)
            assert.equal(normalizeUrl('https://a.com/?a1=1&b=2&a2=3&c=4', { dropParams: [/^a/gy, /^C$/i] }), 'https://a.com/?b=2')
        })

        it('[params:耗時] 一萬個不同名之追蹤參數於 1.5 秒內完成(逐個刪除者耗時隨個數平方成長,約需 5 秒)', () => {
            const n = 10000
            const url = `https://a.com/p?${Array.from({ length: n }, (_, i) => `utm_${i}=1`).join('&')}&id=7`
            const t0 = performance.now()
            assert.equal(normalizeUrl(url), 'https://a.com/p?id=7')
            assert.ok(performance.now() - t0 < 1500)
        })
    })
})
