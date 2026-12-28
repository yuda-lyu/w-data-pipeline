// unit-key-convert.test.mjs — 鍵之轉換(物件不得變成 '[object Object]',單一元素之陣列取其元素)、主鍵能否入庫之判準、
//   文字欄位之孤立代理字元、dropParams 之檢查、isHttpUrl 之判定與主鍵不受其影響
//   自訂 keyOf 與 identityOf 之回傳、單一項目轉不出文字
// spec 來源:src/dedup/keyOf.mjs、keyText.mjs、idProblem.mjs、identity.mjs、src/fetch/itemContract.mjs、src/util/normalizeUrl.mjs 之 JSDoc;規則帳本 R10、R15
// 執行:npx mocha --no-parallel test/unit-key-convert.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { idProblem } from '../src/dedup/idProblem.mjs'
import { keyText } from '../src/dedup/keyText.mjs'
import WDataPipeline from '../src/WDataPipeline.mjs'
import { runInline } from './tools/testKit.mjs'

const { createIdentity, createSeenStore, normalizeItem, normalizeItems, normalizeContent, normalizeUrl, isHttpUrl, keyStrategies, resolveKeyOf, ContractError } = WDataPipeline

const sha1 = (s) => createHash('sha1').update(s).digest('hex')
const strategies = keyStrategies ?? Object.fromEntries(['raw', 'asis', 'normalized', 'unwrapped'].map((k) => [k, resolveKeyOf(k)]))

//無法當鍵之值:轉換後須為空字串
const NOT_KEY = [
    ['{}', {}], [`{'#text':'g1'}`, { '#text': 'g1' }], ['[]', []], ['true', true], ['Date', new Date(0)],
    ['NaN', NaN], ['無原型物件', Object.create(null)], ['函數', () => 1], ['自帶 toString 之物件', { toString: () => 'k1' }],
    ['多元素陣列', ['g1', 'g2']], ['元素為物件之陣列', [{ '#text': 'g1' }]], ['元素為布林之陣列', [true]], ['巢狀陣列', [['g1']]],
    ['元素為 null 之陣列', [null]], ['元素為 NaN 之陣列', [NaN]], ['元素為空字串之陣列', ['']],
]
//可當鍵之值:轉換後之文字(字串與數字逐字同 String)
const KEYS = [['g1', 'g1'], [' g1 ', 'g1'], [5, '5'], [1.5, '1.5'], [1e21, '1e+21'], [2 ** 53 + 2, '9007199254740994'], [12n, '12']]
//只含一個字串或數字之陣列:取其元素。期望值即改前以 String(陣列) 轉成者,既有資料庫之主鍵才不變
const ARRAY_KEYS = [[['g1'], 'g1'], [[' g1 '], 'g1'], [['a,b'], 'a,b'], [[5], '5'], [[0], '0'], [[1.5], '1.5'], [[1e21], '1e+21']]


describe('unit-key-convert', function() {

    describe('項目契約:key 為物件', function() {

        it('[item:有 url] key 視為沒有,改以網址識別;不同之兩筆皆保留', () => {
            const identity = createIdentity({ keyOf: 'asis' })
            const r = normalizeItems([
                { key: { '#text': 'g1' }, url: 'http://a.com/1' },
                { key: { '#text': 'g2' }, url: 'http://a.com/2' },
            ], { identity })
            assert.deepEqual(r.items.map((x) => [x.key, x.id]), [['', 'http://a.com/1'], ['', 'http://a.com/2']])
            assert.equal(r.dupInBatch, 0)
            assert.deepEqual(r.invalid, [])
        })

        it('[item:無 url] 判無效並回固定原因,不當成重複', () => {
            for (const [label, key] of NOT_KEY) {
                const r = normalizeItem({ key })
                assert.equal(r.ok, false, label)
                assert.equal(r.reason, '缺少 key 與 url（無法識別）')
            }
        })

        it('[item:字串與數字] key 逐字不變(對照);-0 為 0', () => {
            for (const [key, want] of [...KEYS, [0, '0'], [-0, '0']]) assert.equal(normalizeItem({ key }).item.key, want)
        })

        it('[item:單一元素陣列] key 取其元素,主鍵與直接給該字串或數字者相同;url 同法', () => {
            const identity = createIdentity({ keyOf: 'raw' })
            for (const [key, want] of ARRAY_KEYS) {
                const { item } = normalizeItem({ key }, { identity })
                assert.deepEqual([item.key, item.id], [want, sha1(want)], want)
                assert.equal(String(key).trim(), want, '期望值即 String(陣列)')
            }
            const { item } = normalizeItem({ guid: ['g1'], link: ['http://a.com/1?utm_source=x'] }, { identity })
            assert.deepEqual([item.key, item.url, item.canonicalUrl, item.id], ['', 'http://a.com/1?utm_source=x', 'http://a.com/1', sha1('http://a.com/1')])
        })

        it('[item:url 為其他陣列] 多元素、空陣列、元素為物件者視為沒有 url:有 key 者照收,皆無者判無效;URL 實例照舊可用(對照)', () => {
            for (const url of [['http://a.com/1', 'http://a.com/2'], [], [{ href: 'http://a.com/1' }], [new URL('http://a.com/1')]]) {
                const { item } = normalizeItem({ key: 'k', url })
                assert.deepEqual([item.key, item.url, item.canonicalUrl], ['k', '', ''])
                assert.equal(normalizeItem({ url }).reason, '缺少 key 與 url（無法識別）')
            }
            assert.equal(normalizeItem({ url: new URL('http://a.com/1') }).item.url, 'http://a.com/1')
        })

        it('[item:其他欄位] time 為 Date 者仍得日期文字,title 為物件者照舊(對照)', () => {
            const d = new Date(0)
            const it = normalizeItem({ key: 'k', time: d, title: 5 }).item
            assert.equal(it.time, String(d))
            assert.equal(it.title, '5')
        })
    })

    describe('單一項目不得使整批入不了庫', function() {

        //emoji 為代理對;切在中間即剩孤立之前半
        const E = '\u{1F600}'
        const HIGH = E[0]
        const LOW = E[1]
        const FFFD = '\u{FFFD}'

        it('[text:截斷] 依 maxTextChars 截斷時不從 emoji 中間切開:去掉剩下之前半;剛好切在 emoji 之後或一般字元者長度即上限(對照)', () => {
            const cut = (text, maxTextChars) => {
                const { item } = normalizeItem({ key: 'k', text, summary: text }, { maxTextChars })
                assert.equal(item.summary, item.text)
                return item.text
            }
            assert.equal(cut(`ab${E}cd`, 3), 'ab')
            assert.equal(cut(`ab${E}cd`, 4), `ab${E}`)
            assert.equal(cut(`ab${E}cd`, 5), `ab${E}c`)
            assert.equal(cut(`${E}${E}`, 3), E)
            assert.equal(cut(E, 1), '')
            assert.equal(cut(`ab${E}`, 4), `ab${E}`)
            assert.equal(cut('中文字', 2), '中文')
        })

        it('[text:孤立代理字元] 各文字欄位換成 U+FFFD,項目照收;成對之 emoji 與 NUL 不變;extra 原樣(對照)', () => {
            const bad = `a${HIGH}b${LOW}`
            const want = `a${FFFD}b${FFFD}`
            const extra = { note: bad }
            const names = ['kind', 'fetcher', 'title', 'time', 'author', 'lang', 'summary', 'text']
            const raw = Object.fromEntries(names.map((k) => [k, bad]))
            const { ok, item } = normalizeItem({ key: 'k', extra, ...raw }, { source: { id: bad, name: bad, kind: bad }, fetcherId: bad, identity: createIdentity({ keyOf: 'raw' }) })
            assert.equal(ok, true)
            for (const k of [...names, 'sourceId', 'sourceName', 'sourceKind', 'fetcherId']) assert.equal(item[k], want, k)
            assert.equal(item.extra, extra)
            assert.equal(item.extra.note, bad)
            const same = normalizeItem({ key: 'k', title: `x${E}y`, text: 'a\u{0}b' }).item
            assert.deepEqual([same.title, same.text], [`x${E}y`, 'a\u{0}b'])
        })

        it('[id:判準] 1000 bytes 可收、1001 bytes 與 334 個中文字(1002 bytes)拒收;含 NUL、孤立代理字元、空者拒收;原因為固定詞彙', () => {
            const LONG = 'id 超過 1000 bytes，請改用雜湊'
            const NONE = '記錄缺少非空字串 id（會被指派隨機 id 而永遠無法去重）'
            for (const id of ['a', 'x'.repeat(1000), '中'.repeat(333), ` ${'x'.repeat(1000)} `, E, 5]) assert.equal(idProblem(id), '')
            for (const id of ['x'.repeat(1001), '中'.repeat(334)]) assert.equal(idProblem(id), LONG)
            for (const id of ['', '  ', undefined, null, {}, ['a'], true]) assert.equal(idProblem(id), NONE)
            assert.equal(idProblem('a\u{0}b'), 'id 無法入庫（string contains NUL）')
            for (const id of [`a${HIGH}`, `${LOW}a`]) assert.equal(idProblem(id), 'id 無法入庫（string contains lone surrogate）')
        })

        it('[id:無法入庫] 主鍵不合格之項目列入 invalid 並附原因、不拋錯,同批其餘項目照收;原因與集合層同一詞彙', () => {
            const identity = createIdentity({ keyOf: 'asis' })
            const keys = ['x'.repeat(1001), 'a\u{0}b', `a${HIGH}`]
            const r = normalizeItems([{ key: 'ok1' }, ...keys.map((key) => ({ key })), { key: 'ok2' }], { identity })
            assert.deepEqual(r.items.map((x) => x.id), ['ok1', 'ok2'])
            assert.deepEqual(r.invalid, keys.map((key) => ({ reason: idProblem(key), raw: { key } })))
            assert.equal(r.invalid.every((x) => x.reason !== ''), true)
        })

        it('[id:雜湊算不出] 自然鍵含孤立代理字元而用雜湊類策略者,原因為該字元,不是沒有自然鍵(自然鍵過長者亦同);含 NUL 者算得出雜湊而照收;自訂策略回空值者原因不變(對照)', () => {
            const LONE = 'id 無法入庫（string contains lone surrogate）'
            for (const keyOf of ['raw', 'normalized', 'unwrapped']) {
                const identity = createIdentity({ keyOf })
                const keys = [`a${HIGH}`, `${LOW}a`, `${'x'.repeat(1001)}${HIGH}`]
                const r = normalizeItems([...keys.map((key) => ({ key })), { key: 'a\u{0}b' }, { key: 'ok' }], { identity })
                assert.deepEqual(r.invalid, keys.map((key) => ({ reason: LONE, raw: { key } })), keyOf)
                assert.deepEqual(r.items.map((x) => x.id), [sha1('a\u{0}b'), sha1('ok')], keyOf)
                assert.equal(normalizeItem({ key: keys[0] }, { identity }).reason, LONE, keyOf)
            }
            const none = normalizeItem({ key: 'x'.repeat(1001) }, { identity: createIdentity({ keyOf: () => '' }) })
            assert.equal(none.reason, '無法由 identity 取得自然鍵')
        })

        it('[text:轉不出文字] 某項之欄位值轉不出文字(無原型物件、含之之陣列、讀取即拋錯)→ 只有該項列入 invalid,原因固定,其餘照收;單獨呼叫 normalizeItem 仍拋原錯誤', () => {
            const bare = Object.assign(Object.create(null), { _: 'T' })
            const bads = [
                { url: 'http://a.com/2', title: [bare] },
                { key: 'k3', time: bare },
                {
                    key: 'k4',
                    get text() {
                        throw new TypeError('讀取失敗')
                    }
                },
            ]
            for (const identity of [undefined, createIdentity({ keyOf: 'asis' })]) {
                const r = normalizeItems([{ key: 'k1' }, ...bads, { key: 'k5' }], { identity })
                assert.deepEqual(r.items.map((x) => x.key), ['k1', 'k5'])
                assert.deepEqual(r.invalid.map((x) => x.reason), bads.map(() => '項目欄位無法轉為文字'))
                r.invalid.forEach((x, i) => assert.equal(x.raw, bads[i]))
                for (const raw of bads) assert.throws(() => normalizeItem(raw, { identity }), TypeError)
            }
        })

        it('[text:設定寫錯] dropParams 無效、自訂 identityOf 拋錯者不算某一項之問題:normalizeItems 照拋原錯誤(對照)', () => {
            assert.throws(() => normalizeItems([{ url: 'http://a.com/1' }], { normalizeUrlOpt: { dropParams: 'utm_' } }), (e) => e instanceof ContractError && /dropParams/.test(e.message))
            const boom = new TypeError('identityOf 寫錯')
            const identity = createIdentity({
                keyOf: 'raw',
                identityOf: () => {
                    throw boom
                }
            })
            assert.throws(() => normalizeItems([{ key: 'k' }], { identity }), (e) => e === boom)
        })

        it('[key:入庫] key 未參與主鍵(自訂 identityOf)而含孤立代理字元者,該欄換成 U+FFFD;主鍵仍由原值算出', () => {
            const got = []
            const identity = createIdentity({
                keyOf: 'asis',
                identityOf: (x) => {
                    got.push(x.key)
                    return 'id1'
                }
            })
            const { item } = normalizeItem({ key: `k${HIGH}` }, { identity })
            assert.deepEqual([item.id, item.key], ['id1', `k${FFFD}`])
            assert.deepEqual(got, [`k${HIGH}`])
        })
    })

    describe('身分與主鍵策略', function() {

        it('[keyText] 純量同 cstr 而不修剪;單一字串或數字之陣列取其元素;其餘為空字串', () => {
            for (const v of ['g1', ' g1 ', 5, -0, 12n]) assert.equal(keyText(v), String(v))
            assert.equal(keyText([' g1 ']), ' g1 ')
            for (const [v, want] of ARRAY_KEYS) assert.equal(keyText(v).trim(), want)
            for (const [label, v] of [...NOT_KEY, ['undefined', undefined], ['null', null], ['元素為 BigInt 之陣列', [12n]]]) assert.equal(keyText(v), '', label)
        })

        it('[identity:單一元素陣列] key、canonicalUrl、url 與自訂 identityOf 之回傳皆取其元素,主鍵與直接給該字串者相同', () => {
            const id = createIdentity({ keyOf: 'raw' })
            for (const [key, want] of ARRAY_KEYS) {
                assert.equal(id.of({ key, canonicalUrl: 'c' }), sha1(want), want)
                assert.equal(id.of({ canonicalUrl: key, url: 'http://a.com/u' }), sha1(want), want)
                assert.equal(createIdentity({ keyOf: 'raw', identityOf: () => key }).of({ any: 1 }), sha1(want), want)
            }
            assert.equal(id.of({ url: ['http://a.com/u?utm_source=x'] }), sha1('http://a.com/u'))
            for (const url of [['http://a.com/1', 'http://a.com/2'], [], [{}]]) assert.equal(id.of({ url }), '')
        })

        it('[identity:物件 key] 有 canonicalUrl 或 url 者落到下一順位,皆無者為空(不算出共用之主鍵)', () => {
            const id = createIdentity({ keyOf: 'raw' })
            for (const [label, key] of NOT_KEY) {
                assert.equal(id.naturalKeyOf({ key, canonicalUrl: 'http://a.com/c' }), 'http://a.com/c', label)
                assert.equal(id.naturalKeyOf({ key, url: 'http://a.com/u?utm_source=x' }), 'http://a.com/u', label)
                assert.equal(id.of({ key }), '', label)
            }
        })

        it('[identity:物件 canonicalUrl／url] canonicalUrl 為物件者改用 url;url 為物件者為空;url 為 URL 實例者照舊可用(對照)', () => {
            const id = createIdentity({ keyOf: 'asis' })
            assert.equal(id.of({ canonicalUrl: {}, url: 'http://a.com/u' }), 'http://a.com/u')
            assert.equal(id.of({ url: { href: 'http://a.com/u' } }), '')
            assert.equal(id.of({ url: new URL('http://a.com/u#h') }), 'http://a.com/u')
        })

        it('[identity:空值次序] key 為 false、空字串、純空白、null、undefined 者落到下一順位;canonicalUrl 為純空白、0 者改用 url;皆無者為空', () => {
            const id = createIdentity({ keyOf: 'asis' })
            for (const key of [false, '', '  ', '\t\n', '　', ['  '], null, undefined]) {
                assert.equal(id.of({ key, canonicalUrl: 'c' }), 'c', JSON.stringify(key))
                assert.equal(id.of({ key }), '')
            }
            for (const canonicalUrl of ['', '  ', ['  '], 0, 0n]) assert.equal(id.of({ canonicalUrl, url: 'http://a.com/u' }), 'http://a.com/u', String(canonicalUrl))
        })

        it('[identity:兩路徑同鍵] 未經契約層之原始項目,與 normalizeItem 入庫時所寫之主鍵相同:key 為 0、-0、0n 者為 "0",純空白者改用 url', () => {
            const U = 'http://a.com/u'
            for (const [key, want] of [[0, '0'], [-0, '0'], [0n, '0'], ['0', '0'], [[0], '0'], ['  ', U], ['　', U], [['  '], U], [false, U], [NaN, U], [' g1 ', 'g1']]) {
                for (const keyOf of ['asis', 'raw', 'normalized', 'unwrapped']) {
                    const identity = createIdentity({ keyOf })
                    const raw = { key, url: U }
                    const { item } = normalizeItem(raw, { identity })
                    assert.equal(identity.naturalKeyOf(raw), want, `${String(key)}／${keyOf}`)
                    assert.equal(identity.of(raw), item.id, `${String(key)}／${keyOf}`)
                    assert.equal(identity.of(item), item.id, '對入庫後之項目再算一次亦同')
                }
            }
        })

        it('[identity:查得到自己] key 為 0 或純空白之項目入庫後,以原始項目查詢為已見過;直接占位與經契約層者為同一筆', async () => {
            const rows = new Map()
            const collection = {
                get: async (id) => rows.get(id) ?? null,
                insertNew: async (recs) => {
                    const added = recs.filter((x) => !rows.has(x.id))
                    for (const x of added) rows.set(x.id, x)
                    return { added, addCount: added.length, dupCount: recs.length - added.length }
                },
            }
            const seen = await createSeenStore({ collection, keyOf: 'raw' })
            const raws = [{ key: 0, url: 'http://a.com/1' }, { key: '  ', url: 'http://a.com/2' }]
            const { items } = normalizeItems(raws, { identity: seen.identity })
            assert.equal((await seen.admit(items)).fresh.length, 2)
            for (const raw of raws) assert.equal(await seen.has(raw), true, JSON.stringify(raw))
            const again = await seen.admit(raws)
            assert.deepEqual([again.fresh.length, again.dup, again.invalid.length], [0, 2, 0])
        })

        it('[identity:keyOpt] 未給 identityOf 時,keyOpt 亦用於由 url 導出之自然鍵:dropParams 與 unwrapRules 皆生效', () => {
            const url = 'http://a.com/u?id=1&utm_source=x'
            assert.equal(createIdentity({ keyOf: 'asis' }).of({ url }), 'http://a.com/u?id=1')
            assert.equal(createIdentity({ keyOf: 'asis', keyOpt: { normalizeUrlOpt: { dropParams: [] } } }).of({ url }), url)
            const unwrapRules = [{ host: 'r.com', path: '/go', param: 'to' }]
            const wrapped = `http://r.com/go?to=${encodeURIComponent('http://a.com/t')}`
            assert.equal(createIdentity({ keyOf: 'asis' }).of({ url: wrapped }), wrapped)
            assert.equal(createIdentity({ keyOf: 'asis', keyOpt: { unwrapRules } }).of({ url: wrapped }), 'http://a.com/t')
        })

        it('[identity:describe] 摘要於建立時定下:其後改動傳入之 spec 不影響 describe 與主鍵', () => {
            const spec = { keyOf: 'asis' }
            const id = createIdentity(spec)
            const want = 'keyOf=asis／identityOf=key→canonicalUrl→url'
            assert.equal(id.describe(), want)
            spec.keyOf = 'raw'
            spec.identityOf = () => 'x'
            assert.equal(id.describe(), want)
            assert.equal(id.of({ key: 'g1' }), 'g1')
            assert.equal(createIdentity({ keyOf: (k) => k, identityOf: (x) => x.k }).describe(), 'keyOf=(自訂函數)／identityOf=(自訂函數)')
        })

        it('[identity:自訂 identityOf] 回傳不是鍵者(物件、true、多元素陣列、Promise、NaN、Infinity)→ 拋 ContractError,不列入 invalid', () => {
            const msg = 'invalid return value of identityOf: must be a string or a finite number'
            const isBad = (e) => e instanceof ContractError && e.message === msg
            const bad = NOT_KEY.filter(([label]) => label !== '元素為空字串之陣列')
            assert.equal(bad.length, NOT_KEY.length - 1)
            for (const [label, v] of [...bad, ['元素為 false 之陣列', [false]], ['Promise', Promise.resolve('k')], ['Infinity', Infinity], ['元素為 Infinity 之陣列', [Infinity]]]) {
                const identity = createIdentity({ keyOf: 'asis', identityOf: () => v })
                assert.throws(() => identity.naturalKeyOf({ any: 1 }), isBad, label)
                assert.throws(() => identity.of({ any: 1 }), isBad, label)
                assert.throws(() => normalizeItem({ key: 'a' }, { identity }), isBad, label)
                assert.throws(() => normalizeItems([{ key: 'a' }], { identity }), isBad, label)
            }
        })

        it('[identity:自訂 identityOf 之空值] undefined、null、false、空字串、純空白、只含一個空字串之陣列 → 沒有自然鍵,該筆判無效而不拋錯;字串與數字逐字不變(對照)', () => {
            for (const v of [undefined, null, false, '', '  ', ['']]) {
                const identity = createIdentity({ keyOf: 'asis', identityOf: () => v })
                assert.equal(identity.of({ any: 1 }), '')
                assert.deepEqual(normalizeItems([{ key: 'a' }], { identity }).invalid.map((x) => x.reason), ['無法由 identity 取得自然鍵'])
            }
            for (const [v, want] of [...KEYS, [0, '0']]) assert.equal(createIdentity({ keyOf: 'asis', identityOf: () => v }).of({ any: 1 }), want)
        })

        it('[identity:短路寫法] (it) => 有值 && 值:有值者照常取用,沒有者只該筆判無效', () => {
            const identity = createIdentity({ keyOf: 'asis', identityOf: (it) => typeof it.extra.guid === 'string' && it.extra.guid })
            const r = normalizeItems([{ url: 'http://a.com/1' }, { url: 'http://a.com/2', extra: { guid: 'g2' } }, { url: 'http://a.com/3', extra: { guid: 'g3' } }], { identity })
            assert.deepEqual(r.items.map((x) => x.id), ['g2', 'g3'])
            assert.deepEqual(r.invalid.map((x) => [x.raw.url, x.reason]), [['http://a.com/1', '無法由 identity 取得自然鍵']])
        })

        describe('自訂 keyOf 之回傳', function() {

            const MSG = 'invalid return value of keyOf: must be a string or a finite number'
            const NOT_ID = [
                ...NOT_KEY, ['Promise', Promise.resolve('k')], ['async 函數之回傳', (async () => 'k')()], ['字串陣列', ['k']], ['Infinity', Infinity], ['元素為 false 之陣列', [false]],
            ]
            const isBad = (e) => e instanceof ContractError && e.message === MSG

            it('[keyOf:不是鍵] 回傳轉不出文字者(Promise、物件、陣列、true、函數)與 NaN、Infinity → 拋 ContractError,不列入 invalid', () => {
                for (const [label, v] of NOT_ID) {
                    const identity = createIdentity({ keyOf: () => v })
                    assert.throws(() => identity.of({ key: 'a' }), isBad, label)
                    assert.throws(() => identity.of('a'), isBad, label)
                    assert.throws(() => normalizeItem({ key: 'a' }, { identity }), isBad, label)
                    assert.throws(() => normalizeItems([{ key: 'a' }], { identity }), isBad, label)
                }
            })

            it('[keyOf:空值] undefined、null、false、空字串、純空白 → 沒有主鍵,該筆判無效,不拋錯(對照);沒有自然鍵者不呼叫策略函數', () => {
                for (const v of [undefined, null, false, '', '  ']) {
                    const identity = createIdentity({ keyOf: () => v })
                    assert.equal(identity.of({ key: 'a' }), '')
                    assert.equal(normalizeItem({ key: 'a' }, { identity }).reason, '無法由 identity 取得自然鍵')
                }
                let n = 0
                assert.equal(createIdentity({ keyOf: () => n++ }).of({ title: 't' }), '')
                assert.equal(n, 0)
            })

            it('[keyOf:可用] 字串逐字不變;有限數字(含 0)與 BigInt 以其文字為主鍵;過長與含不能入庫之字元者仍列為無效並附原因(對照)', () => {
                for (const [v, want] of [['k', 'k'], [' k ', ' k '], [5, '5'], [0, '0'], [-0, '0'], [1.5, '1.5'], [12n, '12']]) {
                    const identity = createIdentity({ keyOf: () => v })
                    assert.equal(identity.of({ key: 'a' }), want)
                    assert.equal(normalizeItem({ key: 'a' }, { identity }).item.id, want)
                }
                for (const v of ['x'.repeat(1001), 'a\u{0}b', 'a\u{D83D}']) {
                    const r = normalizeItem({ key: 'a' }, { identity: createIdentity({ keyOf: () => v }) })
                    assert.equal(r.reason, idProblem(v))
                    assert.notEqual(r.reason, '')
                }
            })

            it('[keyOf:rejection] 誤寫成非同步而其後 reject 者:拋 ContractError,且不留下未處理之 rejection(子行程離開碼 0、標準錯誤為空)', async () => {
                const r = await runInline(`
                    const identity = WDP.createIdentity({ keyOf: async () => { throw new Error('查表失敗') } })
                    for (const f of [() => identity.of('a'), () => WDP.normalizeItems([{ key: 'a' }], { identity })]) {
                        try { f() } catch (e) { console.log(e.name, e.message) }
                    }
                    await new Promise((r) => setImmediate(r))
                    console.log('done')
                `)
                assert.equal(r.err, '')
                assert.equal(r.code, 0)
                assert.deepEqual(r.out.trim().split('\n'), [`ContractError ${MSG}`, `ContractError ${MSG}`, 'done'])
            })
        })

        it('[strategy] 4 種策略:物件等得空字串(不得為共用之雜湊);字串與數字之主鍵逐字不變', () => {
            for (const [name, fn] of Object.entries(strategies)) {
                for (const [label, v] of [...NOT_KEY, ['undefined', undefined], ['null', null]]) assert.equal(fn(v), '', `${name} ${label}`)
                assert.equal(fn(['g1']), '', '陣列之取元素只在身分層與契約層,策略只收自然鍵之文字')
                for (const [v, want] of KEYS) assert.equal(fn(v), name === 'asis' ? want : sha1(want), `${name} ${String(v)}`)
            }
        })

        it('[strategy:選項] normalized 與 unwrapped 將 normalizeUrlOpt、unwrapRules 轉交;未給者取預設(對照)', () => {
            const keep = { normalizeUrlOpt: { dropParams: [] } }
            const url = 'https://a.com/p?ref=1&x=2'
            for (const name of ['normalized', 'unwrapped']) {
                assert.equal(strategies[name](url), sha1('https://a.com/p?x=2'), name)
                assert.equal(strategies[name](url, keep), sha1(url), name)
            }
            const wrapped = `https://go.example.com/jump?to=${encodeURIComponent(url)}`
            const unwrapRules = [{ host: 'go.example.com', path: '/jump', param: 'to' }]
            assert.equal(strategies.unwrapped(wrapped, { unwrapRules }), sha1('https://a.com/p?x=2'))
            assert.equal(strategies.unwrapped(wrapped, { unwrapRules, ...keep }), sha1(url))
            assert.equal(strategies.unwrapped(wrapped, keep), sha1(wrapped))
        })
    })

    describe('dropParams', function() {

        const U = 'http://a.com/x?utm_a=1&utm_b=2&utm_c=3&refid=4&k=5&k2=6'
        const MSG = 'invalid opt.dropParams: must be a RegExp or an array of RegExp'

        it('[drop:無效] 字串、數字、布林、物件、含非正規式之陣列 → ContractError,訊息固定;無法解析之網址亦先拒', () => {
            for (const v of ['utm_', '', 0, false, true, {}, ['utm_'], [/a/, 'b'], [null]]) {
                for (const u of [U, 'not a url']) {
                    assert.throws(() => normalizeUrl(u, { dropParams: v }), (e) => e instanceof ContractError && e.message === MSG, JSON.stringify(v))
                }
            }
        })

        it('[drop:未給] undefined、null 取預設:以前綴比對,refid 亦被剝除(對照)', () => {
            for (const v of [undefined, null]) assert.equal(normalizeUrl(U, { dropParams: v }), 'http://a.com/x?k=5&k2=6')
            assert.equal(normalizeUrl('http://a.com/x?sourceId=1&reference=2&FBCLID=3&gclid=4&other=5'), 'http://a.com/x?other=5')
        })

        it('[drop:旗標] 帶 g、y 旗標者不因 lastIndex 而漏刪;重複呼叫結果相同', () => {
            for (const re of [/^utm_/, /^utm_/g, /utm_/y, /^utm_/gy]) {
                for (let i = 0; i < 3; i++) assert.equal(normalizeUrl(U, { dropParams: re }), 'http://a.com/x?refid=4&k=5&k2=6', String(re))
            }
        })

        it('[drop:陣列] 任一命中即剝除;空陣列一律不剝除', () => {
            assert.equal(normalizeUrl(U, { dropParams: [/^utm_/, /^k$/] }), 'http://a.com/x?refid=4&k2=6')
            assert.equal(normalizeUrl(U, { dropParams: [] }), U)
        })
    })

    describe('normalizeUrl:結尾之斜線', function() {

        //期望值即既有資料庫之主鍵所依之文字,不可更改;規則見 normalizeUrl 之 JSDoc:整串以 / 結尾且路徑不是 / 者去掉一個
        const CASES = [
            ['http://a.com', 'http://a.com/'],
            ['http://a.com/x/', 'http://a.com/x'],
            ['http://a.com/x//', 'http://a.com/x/'],
            ['http://a.com/x/?id=1', 'http://a.com/x/?id=1'], //有查詢字串者,路徑之尾斜線保留
            ['http://a.com/x/?utm_source=1', 'http://a.com/x'], //追蹤參數剝除後已無查詢字串
            ['http://a.com/s?next=/foo/', 'http://a.com/s?next=/foo'], //去掉的是參數值結尾之 /
            ['http://a.com/?next=/foo/', 'http://a.com/?next=/foo/'], //路徑為 / 者不去
            ['http://a.com/x/#h/', 'http://a.com/x'],
        ]

        it('[slash:輸出] 看整串網址之結尾,不看路徑之結尾(對照)', () => {
            for (const [url, want] of CASES) assert.equal(normalizeUrl(url), want, url)
        })

        it('[slash:抓取用原網址] 契約層之 url 保留原樣,只有 canonicalUrl 為正規化之結果(對照)', () => {
            for (const [url, want] of CASES) {
                const { item } = normalizeItem({ url })
                assert.deepEqual([item.url, item.canonicalUrl], [url, want])
            }
        })
    })

    describe('isHttpUrl:須可解析', function() {

        const GOOD = ['http://a.com', 'HTTPS://A.com/x', ' http://a.com/x ', 'http://a.com/a b', 'http://a.com/a\tb  c', 'http://a.com/中文?q=字', 'http://a.com/%zz', 'http://[::1]:8080/x', 'http://u:p@a.com/']
        const BAD = ['http://', 'http://a b', 'http://a.com:99999', 'http:///a.com', 'http://a.com/\u0000']
        const NOT = ['ftp://a.com', '//a.com', 'a.com', '', undefined, null, 5, {}]

        it('[http:可抓] 路徑含空白、中文、%zz、IPv6、帶帳密者為 true(對照)', () => {
            for (const u of GOOD) assert.equal(isHttpUrl(u), true, u)
        })

        it('[http:無法解析] 只有前綴而無法解析者為 false', () => {
            for (const u of BAD) assert.equal(isHttpUrl(u), false, JSON.stringify(u))
        })

        it('[http:非 http] 其他值為 false(對照)', () => {
            for (const u of NOT) assert.equal(isHttpUrl(u), false, String(u))
        })

        it('[http:生效處] 項目契約判無效(原因字串不變);內文連結剔除', () => {
            for (const url of BAD) {
                const r = normalizeItem({ url })
                assert.equal(r.ok, false)
                assert.equal(r.reason, 'invalid url: must be an http or https URL')
            }
            assert.deepEqual(normalizeContent({ ok: true, text: 't', links: [{ url: 'http://' }, { url: 'http://a.com/a b' }] }).links, [{ url: 'http://a.com/a b', text: '' }])
        })

        it('[http:主鍵不變] 鬆散字串仍以前綴決定包成 url 或 key:自然鍵與主鍵逐字同改前(對照)', () => {
            const id = createIdentity({ keyOf: 'raw' })
            // 期望值:以 http(s):// 起首者包成 url 而經 normalizeUrl(無法解析者原樣 trim);其餘包成 key 原樣
            const cases = [
                ['http://', 'http://'],
                ['http://a b', 'http://a b'],
                ['http://a.com:99999', 'http://a.com:99999'],
                [' http://a.com/x/?utm_source=1#h ', 'http://a.com/x'],
                ['HTTP://A.com/x', 'http://a.com/x'],
                ['http:///a.com/?ref=1', 'http://a.com/'],
                ['ftp://a.com/?ref=1#h', 'ftp://a.com/?ref=1#h'],
                ['x http://a.com/?ref=1', 'x http://a.com/?ref=1'],
                ['arxiv:1', 'arxiv:1'],
            ]
            for (const [s, want] of cases) {
                assert.equal(id.naturalKeyOf(s), want, s)
                assert.equal(id.of(s), sha1(want), s)
            }
        })
    })
})
