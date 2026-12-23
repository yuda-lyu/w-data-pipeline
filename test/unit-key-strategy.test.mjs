// unit-key-strategy.test.mjs — 主鍵策略之解析只認自有鍵(resolveKeyOf)+ 4 種策略之輸出不變證明
// 對應規格:查表只認自有鍵(原型鏈上之名稱不得被當成策略,否則 keyOf:'toString' 令每個項目算出同一個主鍵而靜默全數去重);
//   未知策略沿用既有 ContractError,訊息列可用策略名、不回顯傳入值(V20)。
// 執行:npx mocha --no-parallel test/unit-key-strategy.test.mjs --timeout 180000

import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { keyStrategies, resolveKeyOf } from '../src/dedup/keyOf.mjs'
import { createIdentity } from '../src/dedup/identity.mjs'
import { ContractError } from '../src/core/errors.mjs'
import WDataPipeline from '../src/WDataPipeline.mjs'

// 可用策略名之固定訊息(含「主鍵策略」字樣:下游套件之組裝測試以 /主鍵策略/ 比對此訊息,不可改掉)
const MSG = '未知的主鍵策略（可用：raw、asis、normalized、unwrapped，或傳入自訂函數）'

// 取自 Object.prototype 之全部自有屬性名(含 __proto__、constructor、toString、valueOf、hasOwnProperty 等)
const PROTO_NAMES = Object.getOwnPropertyNames(Object.prototype)

// 取自函數原型之名稱(策略值本身是函數,其原型鏈上另有這些名稱)
const FN_PROTO_NAMES = ['call', 'apply', 'bind', 'length', 'name', 'prototype']

describe('unit-key-strategy', function() {

    describe('P1:策略名只認自有鍵(不走原型鏈)', function() {

        it('[P1-red] Object.prototype 上之全部名稱皆為未知策略(ContractError,訊息為固定文字、不回顯名稱)', () => {
            assert.ok(PROTO_NAMES.includes('toString') && PROTO_NAMES.includes('__proto__') && PROTO_NAMES.includes('constructor'), '盤點壞掉:名稱集缺少典型成員')
            for (const name of PROTO_NAMES) {
                assert.throws(() => resolveKeyOf(name), (e) => e instanceof ContractError && e.message === MSG, name)
            }
        })

        it('[P1-red] keyOf:\'toString\' 不得被當成策略而令所有項目算出同一個主鍵:建 identity 時即拋 ContractError', () => {
            assert.throws(() => createIdentity({ keyOf: 'toString' }), ContractError)
            assert.throws(() => createIdentity({ keyOf: 'valueOf' }), ContractError)
            assert.throws(() => createIdentity({ keyOf: 'constructor' }), ContractError)
            assert.throws(() => createIdentity({ keyOf: '__proto__' }), ContractError)
        })

        it('[P1-pin] 函數原型之名稱(call/apply/bind 等)亦為未知策略(修前即拋,守住不退化)', () => {
            for (const name of FN_PROTO_NAMES) {
                assert.throws(() => resolveKeyOf(name), ContractError, name)
            }
        })

        it('[P1-red] 策略名須為字串:非字串(陣列、包裝物件、有 toString 之物件、無原型物件、Symbol)一律為未知策略,不再經 String() 轉型、不拋內部 TypeError', () => {
            // 包裝物件為本案要驗之輸入(故意),不是慣用寫法
            const wrapped = Object('raw') // 等同 new String('raw')
            const odd = [['raw'], wrapped, { toString: () => 'raw' }, Object.create(null), Symbol('raw'), 1, true, {}]
            for (const v of odd) {
                assert.throws(() => resolveKeyOf(v), (e) => e instanceof ContractError && e.message === MSG, typeof v)
            }
        })

        it('[P1-pin] 4 種內建策略名回傳 keyStrategies 之同一函數;自訂函數原樣回傳', () => {
            for (const name of ['raw', 'asis', 'normalized', 'unwrapped']) {
                assert.equal(resolveKeyOf(name), keyStrategies[name], name)
            }
            const f = (k) => `k:${k}`
            assert.equal(resolveKeyOf(f), f)
        })

        it('[P1-pin] 未指定、空字串、未列名稱皆為 ContractError(keyOf 無預設值);可用策略名之順序固定', () => {
            for (const v of [undefined, null, '', 0, false, 'md5', 'RAW', ' raw']) {
                assert.throws(() => resolveKeyOf(v), ContractError, String(v))
            }
            assert.deepEqual(Object.keys(keyStrategies), ['raw', 'asis', 'normalized', 'unwrapped'])
        })

        it('[P1-pin] 訊息不回顯傳入之名稱(V20),且保留「主鍵策略」字樣供下游比對', () => {
            assert.throws(() => resolveKeyOf('ZZ-secret-name-ZZ'), (e) => e instanceof ContractError && !e.message.includes('ZZ-secret-name-ZZ') && /主鍵策略/.test(e.message))
        })
    })

    describe('P1 掃描:以外部名稱當物件鍵之另一站點(withCollections 之對外名稱)', function() {

        // WOrm 以替身代之:只需 close(openCollection 開啟時不呼叫其他方法)
        const WOrm = () => ({ close: async () => {} })

        it('[P1-red] 對外名稱為 \'__proto__\' 時不得被當成改原型之賦值而遺失:cols 須含此自有鍵,且各集合皆被關閉', async () => {
            const closed = []
            const W = ({ cl }) => ({
                close: async () => {
                    closed.push(cl)
                }
            })
            const cls = JSON.parse('{"__proto__":"clA","b":"clB","toString":"clC"}') // JSON.parse 產生自有之 __proto__ 鍵
            let seen = null
            await WDataPipeline.withCollections({ WOrm: W, path: './test/_tmp/unit-key-strategy-wc', db: 'd', cls }, async (cols) => {
                seen = { own: Object.keys(cols), proto: Object.getPrototypeOf(cols) === Object.prototype, hasA: Object.getOwnPropertyDescriptor(cols, '__proto__')?.value?.cl === 'clA' }
            })
            assert.deepEqual(seen.own, ['__proto__', 'b', 'toString'])
            assert.equal(seen.proto, true, '原型不得被換成集合物件')
            assert.equal(seen.hasA, true)
            assert.deepEqual(closed.sort(), ['clA', 'clB', 'clC'])
        })

        it('[P1-pin] 一般名稱照舊:cols 依 cls 之鍵順序建立,內容為各集合物件', async () => {
            let keys = null
            await WDataPipeline.withCollections({ WOrm, path: './test/_tmp/unit-key-strategy-wc', db: 'd', cls: { docs: 'cd', notes: 'cn' } }, async (cols) => {
                keys = Object.keys(cols).map((k) => `${k}=${cols[k].cl}`)
            })
            assert.deepEqual(keys, ['docs=cd', 'notes=cn'])
        })
    })

    describe('主鍵不變證明:4 種策略對代表性輸入之輸出逐位元組相同(金標取自修前 src 實算,raw 另以 node crypto 獨立核對)', function() {

        const inputs = [
            'https://example.com/a',
            'https://example.com/a/', // 結尾斜線
            'HTTPS://Example.COM/Path/To?Q=A&b=C', // 大小寫混用 + 查詢字串
            'https://example.com/a?utm_source=x&id=7', // 查詢字串(含追蹤參數)
            'https://example.com/a?id=7&utm_source=x#frag', // 查詢字串次序不同 + 片段
            'https://例子.測試/新聞/今日?q=中文&b=2#frag', // 中文網域與路徑
            'https://example.com/%E4%B8%AD%E6%96%87?x=1', // 百分比編碼
            'https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fa&sa=D', // 轉址包裝
            'https://example.com/redirect?url=https%3A%2F%2Fexample.com%2Fa%2F',
            'arxiv:2401.12345', // 非網址自然鍵
            '  padded-key  ', // 前後空白
            '中文自然鍵',
            '',
            null,
            undefined,
        ]
        const golden = {
            raw: [
                'c4ed1c218d14a0f15bba7044693ec4b0d68e0a63',
                '215950a8a24fd8d02c1afa43379400f574308fe6',
                'd7cfc6da98e6db79ca880cce2c93aad99156406f',
                '56236f040059e11b611ea35df9635bb9dcf552ed',
                '277026899e5b3c3df14ab501372e3a8db03c6491',
                '780f65a7c15183dd58f0e73c7f0cd248b2beead7',
                '233c4887cb0e47b2a424de2471690a5aa6e458c9',
                'f9893a7f7a18817f34fff8e184664cd8572b976c',
                '6d783af50294fbfcd4c036cee8765aa81932614f',
                '6a79bb2aa817a3a9f68cea43d8732f5072407b78',
                'f47bff2b1dba378614d93a37db89f36a6ae5d918',
                '44f7bc8ea3c3c63a3742255a58a98c4e4a75f61a',
                '',
                '',
                '',
            ],
            asis: [
                'https://example.com/a',
                'https://example.com/a/',
                'HTTPS://Example.COM/Path/To?Q=A&b=C',
                'https://example.com/a?utm_source=x&id=7',
                'https://example.com/a?id=7&utm_source=x#frag',
                'https://例子.測試/新聞/今日?q=中文&b=2#frag',
                'https://example.com/%E4%B8%AD%E6%96%87?x=1',
                'https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fa&sa=D',
                'https://example.com/redirect?url=https%3A%2F%2Fexample.com%2Fa%2F',
                'arxiv:2401.12345',
                'padded-key',
                '中文自然鍵',
                '',
                '',
                '',
            ],
            normalized: [
                'c4ed1c218d14a0f15bba7044693ec4b0d68e0a63',
                'c4ed1c218d14a0f15bba7044693ec4b0d68e0a63',
                '4fdfd8562ee14a4500090ef7706bed9f83a1c5fe',
                '3e03fffafa520a5eef01266aa9e95cac31e99304',
                '3e03fffafa520a5eef01266aa9e95cac31e99304',
                '33662c9b9260aec4447722d3835459e1c15278d2',
                '233c4887cb0e47b2a424de2471690a5aa6e458c9',
                'f9893a7f7a18817f34fff8e184664cd8572b976c',
                '6d783af50294fbfcd4c036cee8765aa81932614f',
                '6a79bb2aa817a3a9f68cea43d8732f5072407b78',
                'f47bff2b1dba378614d93a37db89f36a6ae5d918',
                '44f7bc8ea3c3c63a3742255a58a98c4e4a75f61a',
                '',
                '',
                '',
            ],
            unwrapped: [
                'c4ed1c218d14a0f15bba7044693ec4b0d68e0a63',
                'c4ed1c218d14a0f15bba7044693ec4b0d68e0a63',
                '4fdfd8562ee14a4500090ef7706bed9f83a1c5fe',
                '3e03fffafa520a5eef01266aa9e95cac31e99304',
                '3e03fffafa520a5eef01266aa9e95cac31e99304',
                '33662c9b9260aec4447722d3835459e1c15278d2',
                '233c4887cb0e47b2a424de2471690a5aa6e458c9',
                'f9893a7f7a18817f34fff8e184664cd8572b976c',
                '6d783af50294fbfcd4c036cee8765aa81932614f',
                '6a79bb2aa817a3a9f68cea43d8732f5072407b78',
                'f47bff2b1dba378614d93a37db89f36a6ae5d918',
                '44f7bc8ea3c3c63a3742255a58a98c4e4a75f61a',
                '',
                '',
                '',
            ],
        }

        for (const name of ['raw', 'asis', 'normalized', 'unwrapped']) {
            it(`[key-unchanged:${name}] 經 resolveKeyOf('${name}') 對 ${inputs.length} 筆代表性輸入(中文、大小寫混用、結尾斜線、查詢字串、百分比編碼、轉址包裝、空值)之輸出與金標逐字相同`, () => {
                const f = resolveKeyOf(name)
                inputs.forEach((input, i) => {
                    assert.equal(f(input), golden[name][i], `${name} #${i} ${JSON.stringify(input)}`)
                })
            })
        }

        it('[key-unchanged:raw-ref] raw 之金標等於 node crypto 之 sha1(trim 後)——獨立參考;空值依設計回空字串(fail-safe,不共用同一個雜湊)', () => {
            inputs.forEach((input, i) => {
                const text = String(input ?? '').trim()
                const ref = text === '' ? '' : crypto.createHash('sha1').update(text).digest('hex')
                assert.equal(golden.raw[i], ref, `#${i}`)
            })
        })

        // 經 createIdentity().of(輸入) 之金標(實際入庫所用路徑:先取自然鍵並正規化轉址,再套策略;取自修前 src 實算)
        const idGolden = {
            raw: [
                'c4ed1c218d14a0f15bba7044693ec4b0d68e0a63',
                'c4ed1c218d14a0f15bba7044693ec4b0d68e0a63',
                '4fdfd8562ee14a4500090ef7706bed9f83a1c5fe',
                '3e03fffafa520a5eef01266aa9e95cac31e99304',
                '3e03fffafa520a5eef01266aa9e95cac31e99304',
                '33662c9b9260aec4447722d3835459e1c15278d2',
                '233c4887cb0e47b2a424de2471690a5aa6e458c9',
                'f9893a7f7a18817f34fff8e184664cd8572b976c',
                '6d783af50294fbfcd4c036cee8765aa81932614f',
                '6a79bb2aa817a3a9f68cea43d8732f5072407b78',
                'f47bff2b1dba378614d93a37db89f36a6ae5d918',
                '44f7bc8ea3c3c63a3742255a58a98c4e4a75f61a',
                '',
                '',
                '',
            ],
            asis: [
                'https://example.com/a',
                'https://example.com/a',
                'https://example.com/Path/To?Q=A&b=C',
                'https://example.com/a?id=7',
                'https://example.com/a?id=7',
                'https://xn--fsqu00a.xn--g6w251d/%E6%96%B0%E8%81%9E/%E4%BB%8A%E6%97%A5?q=%E4%B8%AD%E6%96%87&b=2',
                'https://example.com/%E4%B8%AD%E6%96%87?x=1',
                'https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fa&sa=D',
                'https://example.com/redirect?url=https%3A%2F%2Fexample.com%2Fa%2F',
                'arxiv:2401.12345',
                'padded-key',
                '中文自然鍵',
                '',
                '',
                '',
            ],
        }
        idGolden.normalized = idGolden.raw
        idGolden.unwrapped = idGolden.raw

        for (const name of ['raw', 'asis', 'normalized', 'unwrapped']) {
            it(`[key-unchanged:identity:${name}] 經 createIdentity({ keyOf: '${name}' }).of() 對同批輸入得到之主鍵與金標逐字相同(含網域轉 punycode、去追蹤參數、結尾斜線)`, () => {
                const idt = createIdentity({ keyOf: name })
                inputs.forEach((input, i) => {
                    assert.equal(idt.of(input), idGolden[name][i], `${name} #${i} ${JSON.stringify(input)}`)
                })
            })
        }
    })
})
