// unit-rejected-promise.test.mjs — 使用端漏寫 await(或漏了 Promise.all)而遭拒收之 Promise,其後 reject 者不得成為未處理之拒絕:逐站表列
// spec 來源:src/util/muteReject.mjs、listOf.mjs 之 JSDoc;規則帳本 R15、R16;README〈數值設定與主鍵策略之判讀〉[漏寫 await]一則
// 整表於同一個子行程依序執行:Node 遇未處理之拒絕即以離開碼 1 結束,輸出停在漏掉之那一站
// 執行:npx mocha --no-parallel test/unit-rejected-promise.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import { runInline } from './tools/testKit.mjs'
import { listOf } from '../src/util/listOf.mjs'
import { muteReject } from '../src/util/muteReject.mjs'

//各站共用之前置:bad 為其後 reject 之 Promise;wrote 計寫入次數
const HEAD = `
    let wrote = 0
    const put = (rs) => {
        wrote++
        return rs.map(() => ({ ok: 1, nInserted: 1 }))
    }
    const orm = () => ({ insert: async (rs) => put(rs), save: async (rs) => put(rs), del: async () => put([1]), selectByPk: async () => undefined, close: async () => {} })
    const col = WDP.openCollection({ WOrm: orm, path: './test/_tmp/unused', db: 'd', cl: 'c1' })
    const seenOf = (o) => WDP.createSeenStore({ collection: col, keyOf: 'asis', ...o })
    const bad = async () => { throw new Error('查表失敗') }
    const it = { url: 'http://a.com/1' }
    const src = { id: 's', kind: 'k' }
    const later = () => new Promise((r) => setTimeout(r, 5))
    const reg = (out = () => [it], page = () => ({ ok: true, text: 't' })) => WDP.createFetcherRegistry([
        { id: 'f', kinds: ['k'], fetch: async () => out() },
        { id: 'slow', kinds: ['slow'], fetch: () => later().then(() => [it]) },
        { id: 'd', role: 'detail', kinds: ['k'], fetch: () => later().then(page) },
    ])
    const last = (r) => {
        const x = r.results.at(-1)
        throw x.error ?? new Error(x.reason)
    }
    const list = ({ out, ...o }) => WDP.runListFetch({ sources: [src], registry: reg(out), ...o }).then(last)
    const detail = ({ page, ...o }) => WDP.runDetailFetch({ registry: reg(undefined, page), ...o }).then(last)
    const links = (o) => { throw new Error(WDP.normalizeContent({ ok: true, text: 't', ...o }).reason) }
    const run = async (name, f) => {
        let got = '未拋錯'
        try { await f() } catch (e) { got = e.name + ': ' + e.message }
        console.log(JSON.stringify([name, got]))
        await new Promise((r) => setTimeout(r, 0))
    }
`
const contract = (s) => `ContractError: ${s}`
const NO_ID = '記錄缺少非空字串 id（會被指派隨機 id 而永遠無法去重）'
const NOT_KEY = 'invalid return value of identityOf: must be a string or a finite number'
const NOT_ID = 'invalid return value of keyOf: must be a string or a finite number'
const RAW1 = 'invalid rawItems[1]: must not be a Promise'
const BOTH = 'invalid opt.identity: must be the same object as opt.seen.identity when both are given'
const REG = 'registered: f(list:k) / slow(list:slow) / d(detail:k)'
const NOPE = contract('目標指名了未註冊的抓取器：nope（已註冊：f、slow、d）')

//站點 → [執行式, 結果]。清單類另含「較前之元素因別的原因拋錯」
const SITES = {
    'sources 元素': [`list({ sources: [src, bad(), bad()] })`, contract(`invalid opt.sources: every source must be handled by a registered fetcher (unhandled index: 1, 2; ${REG})`)],
    'sources 前一元素先拋錯': [`list({ sources: [{ fetcher: 'nope' }, bad()] })`, NOPE],
    'sources 元素(strictUnhandled:false)': [`list({ strictUnhandled: false, sources: [{ kind: 'slow' }, bad()] })`, 'Error: no-fetcher'],
    'detail items 元素': [`detail({ items: [src, bad(), bad()] })`, contract(`invalid opt.items: every item must be handled by a registered detail fetcher (unhandled index: 1, 2; ${REG})`)],
    'detail items 前一元素先拋錯': [`detail({ items: [{ fetcher: 'nope' }, bad()] })`, NOPE],
    'detail items 元素(strictUnhandled:false)': [`detail({ strictUnhandled: false, items: [src, bad()] })`, 'Error: no-fetcher'],
    'identity 與 seen 不同(sources 元素)': [`list({ sources: [src, bad(), bad()], seen: seenOf(), identity: WDP.createIdentity({ keyOf: 'asis' }) })`, contract(BOTH)],
    'identity 本身': [`list({ seen: seenOf(), identity: bad() })`, contract(BOTH)],
    'filter 之回傳(無 seen)': [`list({ filter: (xs) => [...xs, bad(), bad()] })`, contract('invalid items[1]: must be an object')],
    'filter 之回傳(有 seen)': [`list({ filter: (xs) => [...xs, bad(), bad()], seen: seenOf() })`, contract('invalid items[1]: must be an object')],
    '抓取器回傳之陣列': [`list({ out: () => [it, bad(), bad()] })`, contract(RAW1)],
    'normalizeItems 元素': [`WDP.normalizeItems([it, bad(), bad()])`, contract(RAW1)],
    'normalizeItems 元素而來源名稱轉不出文字(先檢查元素)': [`WDP.normalizeItems([bad(), bad()], { source: { name: Object.create(null) } })`, contract('invalid rawItems[0]: must not be a Promise')],
    'normalizeItems 前一元素之 keyOf 寫錯': [`WDP.normalizeItems([it, bad(), bad()], { identity: WDP.createIdentity({ keyOf: () => true }) })`, contract(RAW1)],
    'normalizeItems 清單': [`WDP.normalizeItems(bad())`, 'TypeError: 抓取器[?] 必須回傳陣列，實得 object'],
    '內文之 links': [`detail({ items: [src], page: () => ({ ok: true, text: 't', links: [it, bad(), bad()] }) })`, 'Error: bad-return'],
    'normalizeContent 之 links(正文轉不出文字)': [`links({ text: Object.create(null), links: [bad(), bad()] })`, 'Error: bad-return'],
    'normalizeContent 之 links(標題轉不出文字)': [`links({ title: Object.create(null), links: [bad(), bad()] })`, 'Error: bad-return'],
    'normalizeContent 之 links(自報失敗)': [`links({ ok: false, links: [bad(), bad()] })`, 'Error: bad-return'],
    'insertNew 前一元素缺 id': [`col.insertNew([{ v: 1 }, bad(), bad()])`, contract('invalid items[1]: must be an object')],
    'admit 前一元素之 keyOf 寫錯': [`seenOf({ keyOf: () => true }).admit([it, bad(), bad()])`, contract('invalid items[1]: must be an object')],
    'peek 前一元素之 keyOf 寫錯': [`seenOf({ keyOf: () => true }).peek([it, bad(), bad()])`, contract('invalid items[1]: must be an object')],
    'mark(x)': [`seenOf().mark(bad())`, contract('invalid x: must be a string or an object')],
    'mark(x, y) 之 y': [`seenOf().mark('k', bad())`, contract('invalid fields: must be an object')],
    'mark(x, y) 兩者': [`seenOf().mark(bad(), bad())`, contract('invalid x: must be a string or an object')],
    'patch 之 fields': [`col.patch('a', bad())`, contract('invalid fields: must be an object')],
    'patch 之 id': [`col.patch(bad(), {})`, contract(`patch(c1)：${NO_ID}`)],
    'patch 兩者': [`col.patch(bad(), bad())`, contract(`patch(c1)：${NO_ID}`)],
    'replace 之 rec': [`col.replace(bad())`, contract('invalid rec: must be an object')],
    'replace 之 rec.id': [`col.replace({ id: bad() })`, contract(`replace(c1)：${NO_ID}`)],
    'get 之 id': [`col.get(bad())`, contract(`get(c1)：${NO_ID}`)],
    'del 之 id': [`col.del(bad())`, contract(`del(c1)：${NO_ID}`)],
    'identityOf 於 admit': [`seenOf({ identityOf: bad }).admit([it])`, contract(NOT_KEY)],
    'identityOf 於 peek': [`seenOf({ identityOf: bad }).peek([it])`, contract(NOT_KEY)],
    'identityOf 於 has': [`seenOf({ identityOf: bad }).has('k')`, contract(NOT_KEY)],
    'identityOf 於 mark': [`seenOf({ identityOf: bad }).mark('k')`, contract(NOT_KEY)],
    'identityOf 於 runListFetch': [`list({ seen: seenOf({ identityOf: bad }) })`, contract(NOT_KEY)],
    'identityOf 回傳陣列之元素': [`seenOf({ identityOf: () => [bad(), bad()] }).admit([it])`, contract(NOT_KEY)],
    'identityOf 回傳巢狀陣列之元素': [`seenOf({ identityOf: () => ['a', [bad(), bad()]] }).admit([it])`, contract(NOT_KEY)],
    'keyOf 之回傳': [`seenOf({ keyOf: bad }).admit([it])`, contract(NOT_ID)],
    'keyOf 回傳陣列之元素': [`seenOf({ keyOf: () => [bad()] }).admit([it])`, contract(NOT_ID)],
    'keyOf 回傳巢狀陣列之元素': [`seenOf({ keyOf: () => [[bad()], bad()] }).admit([it])`, contract(NOT_ID)],
    'reserveMsOf 之函數回傳': [`WDP.reserveMsOf(bad, 'w')({})`, 'Error: invalid w function result: must be a non-negative number (milliseconds)'],
    'createLogger 之 clock.stamp8()': [`WDP.createLogger('n', { dir: './test/_tmp/unused', clock: { stamp8: bad, iso8: () => '' } })`, 'Error: invalid opt.clock.stamp8(): must return a non-empty string'],
}


describe('unit-rejected-promise', function() {

    it('[mute:逐站] 每一站皆只得自己之錯誤,一筆都不寫;不留下未處理之拒絕(子行程離開碼 0、標準錯誤為空)', async () => {
        const calls = Object.entries(SITES).map(([name, [code]]) => `await run(${JSON.stringify(name)}, () => ${code})`)
        const r = await runInline([HEAD, ...calls, `console.log(JSON.stringify(['寫入次數', wrote]))`].join('\n'))
        assert.deepEqual(r.out.trim().split('\n').map((x) => JSON.parse(x)), [...Object.entries(SITES).map(([name, [, want]]) => [name, want]), ['寫入次數', 0]])
        assert.equal(r.err, '')
        assert.equal(r.code, 0)
    })

    it('[mute:只有 then 之物件] 不呼叫其 then(如查詢物件,呼叫即執行該查詢);任何值皆不拋錯,回傳 undefined', async () => {
        let n = 0
        const query = {
            then: () => {
                n++
            }
        }
        const hostile = Object.defineProperty({}, 'then', {
            get: () => {
                throw new Error('x')
            }
        })
        const revoked = Proxy.revocable({}, {})
        revoked.revoke()
        for (const v of [query, hostile, revoked.proxy, undefined, null, 0, '', () => {}, Promise.resolve(1)]) assert.equal(muteReject(v), undefined)
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(n, 0)
        // 拒收之站同此:清單須為陣列,誤給查詢物件者拋錯而不執行它
        assert.throws(() => listOf(query, 'items'), { name: 'ContractError' })
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(n, 0)
    })

    it('[mute:對照] 同一前置下,無人處理之 Promise 會使子行程以離開碼 1 結束,其後各站不執行', async () => {
        const r = await runInline([HEAD, `await run('漏掉之站', async () => { bad() })`, `await run('其後', async () => {})`].join('\n'))
        assert.equal(r.code, 1)
        assert.match(r.err, /查表失敗/)
        assert.deepEqual(r.out.trim().split('\n').map((x) => JSON.parse(x)), [['漏掉之站', '未拋錯']])
    })
})
